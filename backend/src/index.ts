/**
 * Esuna Backend API
 * 視覚障害者向けアクセシブルWebアプリケーションのバックエンド
 *
 * Hono on Cloudflare Workers
 */
import { connect } from "cloudflare:sockets";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Env } from "./types";
import { isUrlAllowed } from "./middleware/ssrf";
import { fetchFollowingRedirects, RedirectNotAllowedError } from "./lib/proxy-fetch";
import { socketGet } from "./lib/socket-http";
import { fetchHatenaHot, fetchHatenaLatest, fetchHatenaComments } from "./scrapers/hatena";
import { fetch5chBoards, fetch5chThreads, fetch5chPosts } from "./scrapers/fivech";
import { fetchMastodonPosts, fetchBlueskyPosts } from "./scrapers/sns";
import { fetchNovelContent } from "./scrapers/aozora";
import { fetchPodcastEpisodes } from "./scrapers/podcast";
import { fetchOpenWeather } from "./scrapers/weather";
import { getStreamUrl, getNowPlaying, RadikoAreaError } from "./scrapers/radio";

const app = new Hono<{ Bindings: Env }>();

// CORS設定
app.use("*", async (c, next) => {
  const originsStr = c.env.CORS_ORIGINS || "http://localhost:5173";
  const origins = originsStr.split(",").map((o: string) => o.trim());

  const corsMiddleware = cors({
    origin: origins,
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  });

  return corsMiddleware(c, next);
});

// ヘルスチェック
app.get("/", (c) => {
  return c.json({
    service: "Esuna API",
    version: "0.6.0",
    status: "running",
  });
});

app.get("/health", (c) => {
  return c.json({ status: "healthy" });
});

// エラーログ収集
app.post("/api/log", async (c) => {
  try {
    const body = await c.req.json();
    const message = typeof body.message === "string" ? body.message.slice(0, 1000) : "";
    const url = typeof body.url === "string" ? body.url.slice(0, 500) : "";
    const userAgent = typeof body.user_agent === "string" ? body.user_agent.slice(0, 500) : "";
    console.log(`Frontend Error: ${message} | URL: ${url} | UA: ${userAgent}`);
    return c.json({ status: "logged" });
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }
});

// =============================================================
// はてなブックマーク API
// =============================================================

app.get("/api/hatena/hot", async (c) => {
  try {
    const entries = await fetchHatenaHot();
    return c.json(entries);
  } catch (e) {
    console.error("Error in get_hatena_hot:", e);
    return c.json({ error: String(e) }, 500);
  }
});

app.get("/api/hatena/latest", async (c) => {
  try {
    const entries = await fetchHatenaLatest();
    return c.json(entries);
  } catch (e) {
    console.error("Error in get_hatena_latest:", e);
    return c.json({ error: String(e) }, 500);
  }
});

app.get("/api/hatena/comments", async (c) => {
  const url = c.req.query("url");
  if (!url) {
    return c.json({ error: "url parameter is required" }, 400);
  }
  if (!isUrlAllowed(url)) {
    return c.json({ error: "許可されていないURLです" }, 400);
  }
  try {
    const comments = await fetchHatenaComments(url);
    return c.json(comments);
  } catch (e) {
    console.error("Error in get_hatena_comments:", e);
    return c.json({ error: String(e) }, 500);
  }
});

// =============================================================
// 5ch API
// =============================================================

app.get("/api/5ch/boards", async (c) => {
  try {
    const boards = await fetch5chBoards();
    return c.json(boards);
  } catch (e) {
    console.error("Error in get_5ch_boards:", e);
    return c.json({ error: String(e) }, 500);
  }
});

app.get("/api/5ch/threads", async (c) => {
  const boardUrl = c.req.query("board_url");
  if (!boardUrl) {
    return c.json({ error: "board_url parameter is required" }, 400);
  }
  if (!isUrlAllowed(boardUrl)) {
    return c.json({ error: "許可されていないURLです" }, 400);
  }
  const limit = Math.min(
    Math.max(parseInt(c.req.query("limit") || "50", 10) || 50, 1),
    100
  );
  try {
    const threads = await fetch5chThreads(boardUrl, limit);
    return c.json(threads);
  } catch (e) {
    console.error("Error in get_5ch_threads:", e);
    return c.json({ error: String(e) }, 500);
  }
});

app.get("/api/5ch/posts", async (c) => {
  const threadUrl = c.req.query("thread_url");
  if (!threadUrl) {
    return c.json({ error: "thread_url parameter is required" }, 400);
  }
  if (!isUrlAllowed(threadUrl)) {
    return c.json({ error: "許可されていないURLです" }, 400);
  }
  const start = Math.max(parseInt(c.req.query("start") || "1", 10) || 1, 1);
  const end = Math.min(
    Math.max(parseInt(c.req.query("end") || "100", 10) || 100, 1),
    1000
  );
  try {
    const posts = await fetch5chPosts(threadUrl, start, end);
    return c.json(posts);
  } catch (e) {
    console.error("Error in get_5ch_posts:", e);
    return c.json({ error: String(e) }, 500);
  }
});

// =============================================================
// SNS API
// =============================================================

app.get("/api/sns/posts", async (c) => {
  const platform = c.req.query("platform") || "mastodon";
  const username = c.req.query("username") || null;
  const limit = Math.min(
    Math.max(parseInt(c.req.query("limit") || "10", 10) || 10, 1),
    50
  );

  try {
    if (platform === "twitter") {
      return c.json({ error: "Twitter/X API は未対応です" }, 400);
    } else if (platform === "mastodon") {
      const instance = username || "mastodon.social";
      // SSRF防止: Mastodonインスタンスのドメインを検証
      if (!isUrlAllowed(`https://${instance}/`)) {
        return c.json({ error: "許可されていないMastodonインスタンスです" }, 400);
      }
      const posts = await fetchMastodonPosts(instance, limit);
      return c.json(posts);
    } else if (platform === "bluesky") {
      const posts = await fetchBlueskyPosts(username, limit);
      return c.json(posts);
    } else {
      return c.json({ error: `Unknown platform: ${platform}` }, 400);
    }
  } catch (e) {
    console.error("Error in get_sns_posts:", e);
    return c.json({ error: String(e) }, 500);
  }
});

// =============================================================
// 小説 API
// =============================================================

app.get("/api/novels/content", async (c) => {
  const authorId = c.req.query("author_id");
  const fileId = c.req.query("file_id");
  if (!authorId || !fileId) {
    return c.json(
      { error: "author_id and file_id parameters are required" },
      400
    );
  }
  try {
    const content = await fetchNovelContent(authorId, fileId);
    return c.json(content);
  } catch (e) {
    console.error("Error in get_novel_content:", e);
    return c.json({ error: String(e) }, 500);
  }
});

// =============================================================
// Podcast API
// =============================================================

app.get("/api/podcasts/episodes", async (c) => {
  const feedUrl = c.req.query("feed_url");
  if (!feedUrl) {
    return c.json({ error: "feed_url parameter is required" }, 400);
  }
  if (!isUrlAllowed(feedUrl)) {
    return c.json(
      { error: "許可されていないURLです。許可されたPodcastホストを使用してください" },
      400
    );
  }
  const limit = Math.min(
    Math.max(parseInt(c.req.query("limit") || "10", 10) || 10, 1),
    50
  );
  try {
    const episodes = await fetchPodcastEpisodes(feedUrl, limit);
    return c.json(episodes);
  } catch (e) {
    console.error("Error in get_podcast_episodes:", e);
    return c.json({ error: String(e) }, 500);
  }
});

// =============================================================
// ラジオ API
// =============================================================

app.get("/api/radio/stream-url/:service/:stationId", async (c) => {
  const service = c.req.param("service");
  const stationId = c.req.param("stationId");

  try {
    const streamData = await getStreamUrl(service, stationId, {
      radikoRelay: {
        url: c.env.RADIKO_RELAY_URL,
        secret: c.env.RADIKO_RELAY_SECRET,
      },
    });
    return c.json(streamData);
  } catch (e) {
    // radiko のエリア外は、理由の文をそのまま 403 で返す（フロントが読み上げる）
    if (e instanceof RadikoAreaError) {
      return c.json({ error: e.message }, 403);
    }
    // Error の場合は message だけを使う（String(e) の "Error: " 接頭辞が
    // フロントで読み上げられる理由文に混ざらないようにするため）
    const message = e instanceof Error ? e.message : String(e);
    if (message.includes("not yet implemented")) {
      return c.json({ error: message }, 501);
    }
    if (
      message.includes("Unknown") ||
      message.includes("should not call")
    ) {
      return c.json({ error: message }, 400);
    }
    console.error("Error in get_radio_stream_url:", e);
    return c.json({ error: message }, 500);
  }
});

app.get("/api/radio/now-playing/:service/:stationId", async (c) => {
  const service = c.req.param("service");
  const stationId = c.req.param("stationId");

  try {
    const nowPlaying = await getNowPlaying(service, stationId);
    if (nowPlaying === null) {
      return c.json(
        { error: "Now playing information not available" },
        404
      );
    }
    return c.json(nowPlaying);
  } catch (e) {
    console.error("Error in get_radio_now_playing:", e);
    return c.json({ error: String(e) }, 500);
  }
});

// =============================================================
// 天気 API（OpenWeather プロキシ）
// =============================================================

// API キーは Worker のシークレット（OPENWEATHER_API_KEY）だけが持つ。
// フロントエンドにキーを渡さないためのプロキシ（#188）。
// 未設定のときは 503 を返し、フロントは天気なし（挨拶と時刻だけ）になる。
app.get("/api/weather", async (c) => {
  const city = c.req.query("q");
  if (!city) {
    return c.json({ error: "q parameter is required" }, 400);
  }
  const apiKey = c.env.OPENWEATHER_API_KEY;
  if (!apiKey) {
    return c.json({ error: "Weather API key is not configured" }, 503);
  }
  const langParam = c.req.query("lang") || "ja";
  const lang = /^[a-z]{2}$/.test(langParam) ? langParam : "ja";
  try {
    const data = await fetchOpenWeather(city, lang, apiKey);
    // OpenWeather の現在天気は頻繁には変わらないので、短時間の
    // キャッシュを許可してキー側の呼び出し回数を抑える
    c.header("Cache-Control", "public, max-age=600");
    return c.json(data as Record<string, unknown>);
  } catch (e) {
    console.error("Error in get_weather:", e);
    return c.json({ error: "Weather fetch failed" }, 500);
  }
});

// =============================================================
// 汎用プロキシ API（CORS 回避・SSRF 防止付き）
// =============================================================

app.get("/api/proxy", async (c) => {
  const url = c.req.query("url");
  if (!url) {
    return c.json({ error: "url parameter is required" }, 400);
  }
  if (!isUrlAllowed(url)) {
    return c.json({ error: "許可されていない URL です" }, 400);
  }
  try {
    const MAX_BYTES = 5 * 1024 * 1024; // 5MB
    // 転送を含む取得全体の制限時間
    const signal = AbortSignal.timeout(30_000);
    const response = await fetchFollowingRedirects(url, {
      fetch: (target) =>
        fetch(target, {
          headers: { "User-Agent": "esuna/1.0" },
          redirect: "manual",
          signal,
        }),
      // 同じ URL へ転送され続ける場合は、TLS ソケットで取り直す
      onSelfRedirect: (target) =>
        socketGet(target, { connect, maxBytes: MAX_BYTES, signal }),
      isUrlAllowed,
    });
    const contentLength = response.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > MAX_BYTES) {
      return c.json({ error: "Response too large" }, 502);
    }
    const contentType = response.headers.get("content-type") || "text/plain";
    const body = await response.arrayBuffer();
    if (body.byteLength > MAX_BYTES) {
      return c.json({ error: "Response too large" }, 502);
    }
    return new Response(body, {
      status: response.status,
      headers: { "content-type": contentType },
    });
  } catch (e) {
    if (e instanceof RedirectNotAllowedError) {
      return c.json({ error: "リダイレクト先が許可されていません" }, 502);
    }
    console.error("Error in proxy:", e);
    return c.json({ error: String(e) }, 500);
  }
});

// グローバルエラーハンドラー
app.onError((err, c) => {
  console.error("Unhandled exception:", err);
  return c.json(
    {
      error: "Internal server error",
      message: String(err),
    },
    500
  );
});

export default app;
