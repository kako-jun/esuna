// Esuna ダウンロードした声の読み上げ 実機検証ページ（Issue #78）。Esuna 本体には組み込まない独立ページ。
// 構成は #79 の結論: jsep なし ORT 1.22.0 / 日本語専用 config / pinyin・cmudict を取らない。

const BASE = window.__ASSETS; // index.html が決めた資産の置き場所
const MODEL_URL = `${BASE}/model/tsukuyomi-chan-6lang-fp16.onnx`;
const SYNTH = { language: "ja", lengthScale: 1.2473, noiseScale: 0.2, noiseW: 0.3 };
const PLAYBACK_RATE = 0.8909;
const CACHE_NAME = "tts-check-assets-v1";
const LS_LOADS = "ttsCheck.loads";
const LS_INFLIGHT = "ttsCheck.inflight";
const LS_COUNT = "ttsCheck.loadCount"; // 読み込みの通し番号（履歴は直近10件しか残さないため別に数える）
const LS_RUNS = "ttsCheck.runs"; // 合成・連続の記録（再読み込みやページ落ち後も残す）

const SHORT_TEXT = "設定を開きます。";
const LONG_SENTENCES = [
  "ここは記事の一覧画面です。",
  "画面を九つに分けた、左上のマスをタップすると、一番新しい記事を読み上げます。",
  "右下のマスをタップすると、読み上げを止めて、ひとつ前の画面に戻ります。",
  "操作がわからなくなったら、いつでも画面の中央を長押ししてください。",
];
const LONG_TEXT = LONG_SENTENCES.join("");
// 連続: 短文＋長文の4文 を2周（計10文）。文ごとに合成し、再生中に次を合成する
const SEQ_SENTENCES = [SHORT_TEXT, ...LONG_SENTENCES, SHORT_TEXT, ...LONG_SENTENCES];

const $ = (id) => document.getElementById(id);
const els = {
  status: $("status"),
  warn: $("warn"),
  report: $("report"),
  load: $("btn-load"),
  short: $("btn-short"),
  long: $("btn-long"),
  seq: $("btn-seq"),
  copy: $("btn-copy"),
  clear: $("btn-clear"),
};

const state = {
  tts: null,
  ctx: null,
  loadedThisPage: 0,
  synthSinceLoad: 0,
  busy: false,
  synths: [], // 短文・長文
  seqs: [], // 連続
  env: {},
  lastLoad: null,
  crash: null,
  fetchStats: { cacheHit: 0, cacheMiss: 0, networkBytesByContentLength: 0, noCacheApi: false },
};

// ---------- 小道具 ----------
const ms = (v) => (v == null ? "-" : `${Math.round(v)}ms`);
const sec = (v) => (v == null ? "-" : `${(v / 1000).toFixed(2)}秒`);
const mb = (b) => (b == null ? "-" : `${(b / 1048576).toFixed(1)}MB`);
const safe = (fn, fallback = null) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

function setStatus(text) {
  els.status.textContent = text;
}
function mark(step) {
  // 落ちた時に「どの段階で落ちたか」を次回起動時に出すための印
  try {
    localStorage.setItem(LS_INFLIGHT, JSON.stringify({ step, at: new Date().toISOString() }));
  } catch {}
}
function unmark() {
  try {
    localStorage.removeItem(LS_INFLIGHT);
  } catch {}
}
function heap() {
  const m = performance.memory;
  return m ? { used: m.usedJSHeapSize, total: m.totalJSHeapSize, limit: m.jsHeapSizeLimit } : null;
}
function heapText(h) {
  return h ? `使用${mb(h.used)} / 確保${mb(h.total)} / 上限${mb(h.limit)}` : "取得不可（performance.memory なし）";
}
function saveRuns() {
  try {
    localStorage.setItem(LS_RUNS, JSON.stringify({ synths: state.synths.slice(-20), seqs: state.seqs.slice(-10) }));
  } catch {}
}
function restoreRuns() {
  try {
    const r = JSON.parse(localStorage.getItem(LS_RUNS) || "{}");
    state.synths = r.synths || [];
    state.seqs = r.seqs || [];
  } catch {}
}
function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(LS_LOADS) || "[]");
  } catch {
    return [];
  }
}

// ---------- fetch ラッパ（資産を Cache API に保持し、2回目以降はそこから返す） ----------
const nativeFetch = window.fetch.bind(window);
let cachePromise = null;
function openCache() {
  if (!window.caches) {
    state.fetchStats.noCacheApi = true;
    return null;
  }
  cachePromise ??= caches.open(CACHE_NAME).catch(() => null);
  return cachePromise;
}
window.fetch = async function (input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = (init && init.method) || (input instanceof Request ? input.method : "GET");
  if (!url.startsWith(BASE) || method !== "GET") return nativeFetch(input, init);
  const cache = await openCache();
  if (cache) {
    const hit = await cache.match(url);
    if (hit) {
      state.fetchStats.cacheHit++;
      return hit;
    }
  }
  const res = await nativeFetch(url, init);
  state.fetchStats.cacheMiss++;
  const len = Number(res.headers.get("content-length"));
  if (len) state.fetchStats.networkBytesByContentLength += len;
  if (cache && res.ok) {
    try {
      await cache.put(url, res.clone());
    } catch (e) {
      state.fetchStats.putError = String(e && e.message ? e.message : e);
    }
  }
  return res;
};

// ---------- 環境情報 ----------
async function collectEnv() {
  const e = state.env;
  e.ua = navigator.userAgent;
  e.deviceMemory = navigator.deviceMemory ?? null;
  e.cores = navigator.hardwareConcurrency ?? null;
  e.secure = window.isSecureContext;
  e.cacheApi = !!window.caches;
  e.perfMemory = !!performance.memory;
  e.connection = safe(() => {
    const c = navigator.connection;
    return c ? `${c.effectiveType ?? "?"} / downlink ${c.downlink ?? "?"}Mbps / saveData ${c.saveData}` : null;
  });
  e.viewport = `${innerWidth}x${innerHeight} @${devicePixelRatio}x`;
  if (navigator.storage?.persisted) e.persistedBefore = await navigator.storage.persisted().catch(() => null);
}

async function collectStorage(requestPersist) {
  const out = {};
  if (navigator.storage?.estimate) {
    const est = await navigator.storage.estimate().catch(() => null);
    if (est) {
      out.usage = est.usage;
      out.quota = est.quota;
    }
  }
  if (requestPersist && navigator.storage?.persist) {
    out.persistResult = await navigator.storage.persist().catch((e) => `error: ${e.message}`);
  }
  if (navigator.storage?.persisted) out.persisted = await navigator.storage.persisted().catch(() => null);
  const cache = await openCache();
  if (cache) {
    const keys = await cache.keys();
    out.cacheEntries = keys.length;
    out.cacheHasModel = keys.some((k) => k.url === MODEL_URL);
    out.cacheHasG2pWasm = keys.some((k) => k.url.endsWith("piper_plus_wasm_bg.wasm"));
    out.cacheHasOrtWasm = keys.some((k) => k.url.endsWith("ort-wasm-simd-threaded.wasm"));
  }
  return out;
}

function resourceTiming(sinceTime) {
  const list = performance
    .getEntriesByType("resource")
    .filter((r) => r.name.startsWith(BASE) && r.startTime >= sinceTime);
  let transfer = 0;
  let encoded = 0;
  let decoded = 0;
  for (const r of list) {
    transfer += r.transferSize || 0;
    encoded += r.encodedBodySize || 0;
    decoded += r.decodedBodySize || 0;
  }
  return { count: list.length, transfer, encoded, decoded };
}

// ---------- 読み込み ----------
async function doLoad() {
  setBusy(true);
  const t0 = performance.now();
  const startedAt = new Date().toISOString();
  const nth = (Number(safe(() => localStorage.getItem(LS_COUNT)) || 0) || 0) + 1;
  safe(() => localStorage.setItem(LS_COUNT, String(nth)));
  state.fetchStats.cacheHit = 0;
  state.fetchStats.cacheMiss = 0;
  state.fetchStats.networkBytesByContentLength = 0;
  state.synthSinceLoad = 0;
  const rec = { nth, pageLoadNo: ++state.loadedThisPage, startedAt };
  try {
    if (state.tts) {
      safe(() => state.tts.dispose());
      state.tts = null;
    }
    const heapBefore = heap();
    mark("load: JS 読み込み");
    setStatus("読み込み中… JS");
    const [piper, ortMod] = await Promise.all([import(`${BASE}/piper-plus/src/index.js`), import(`${BASE}/ort/ort.wasm.min.mjs`)]);
    const ort = ortMod.default ?? ortMod;
    ort.env.wasm.wasmPaths = `${BASE}/ort/`;
    ort.env.wasm.numThreads = 1; // 通常の http(s) ページは cross-origin isolated でないため単スレッド
    ort.env.wasm.proxy = false;
    rec.jsMs = performance.now() - t0;

    mark("load: PiperPlus.initialize（モデル・WASM 取得と ORT セッション作成）");
    setStatus("読み込み中… モデル・辞書（初回は数十秒かかることがあります）");
    const t1 = performance.now();
    // pinyin を取らない: setChineseDictionary を見せない（#79）
    const wasmLoader = async () => {
      const mod = await import(`${BASE}/piper-plus/dist/rust-wasm/piper_plus_wasm.js`);
      await mod.default({ module_or_path: `${BASE}/piper-plus/dist/rust-wasm/piper_plus_wasm_bg.wasm` });
      class JaOnlyPhonemizer extends mod.WasmPhonemizer {}
      Object.defineProperty(JaOnlyPhonemizer.prototype, "setChineseDictionary", { value: undefined });
      return { ...mod, WasmPhonemizer: JaOnlyPhonemizer };
    };
    state.tts = await piper.PiperPlus.initialize({
      model: MODEL_URL,
      ort,
      wasmLoader,
      showModelNotice: false,
      onProgress: (p) => setStatus(`読み込み中… ${p.message ?? p.stage}`),
    });
    rec.initializeMs = performance.now() - t1;
    rec.totalMs = performance.now() - t0;
    rec.heapBefore = heapBefore;
    rec.heapAfter = heap();
    rec.timing = resourceTiming(t0);
    rec.cacheHit = state.fetchStats.cacheHit;
    rec.cacheMiss = state.fetchStats.cacheMiss;
    rec.networkBytesByContentLength = state.fetchStats.networkBytesByContentLength;
    rec.storage = await collectStorage(true);
    rec.ok = true;
    state.lastLoad = rec;
    persistLoad(rec);
    setStatus(`読み込み完了 ${sec(rec.totalMs)}（${rec.cacheHit > 0 ? "Cache API から" : "ネットワークから"}）`);
    unmark();
    for (const b of [els.short, els.long, els.seq]) b.disabled = false;
  } catch (err) {
    rec.ok = false;
    rec.error = String(err && err.stack ? err.stack : err).slice(0, 600);
    rec.totalMs = performance.now() - t0;
    state.lastLoad = rec;
    persistLoad(rec);
    setStatus(`読み込み失敗: ${err && err.message ? err.message : err}`);
    unmark();
  } finally {
    setBusy(false);
    render();
  }
}

function persistLoad(rec) {
  const slim = { ...rec, timing: rec.timing, error: rec.error };
  try {
    const list = loadHistory();
    list.push(slim);
    localStorage.setItem(LS_LOADS, JSON.stringify(list.slice(-10)));
  } catch {}
}

// ---------- 合成・再生 ----------
function ensureAudio() {
  // タップの同期区間で作る・再開する（モバイルの自動再生制限対策）
  if (!state.ctx) state.ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (state.ctx.state !== "running") state.ctx.resume().catch(() => {});
  return state.ctx;
}

async function synthesize(text) {
  const t = performance.now();
  const audio = await state.tts.synthesize(text, SYNTH);
  const synthMs = performance.now() - t;
  const dur = audio.samples.length / audio.sampleRate;
  return { audio, synthMs, durSec: dur, rtf: synthMs / 1000 / dur };
}

function startPlayback(audio) {
  const ctx = state.ctx;
  const buf = ctx.createBuffer(1, audio.samples.length, audio.sampleRate);
  buf.copyToChannel(audio.samples, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = PLAYBACK_RATE;
  src.connect(ctx.destination);
  const playSec = buf.duration / PLAYBACK_RATE;
  // onended が来ない場合（AudioContext が止まった等）に備え、再生長+3秒で打ち切る
  const ended = new Promise((res) => {
    src.onended = res;
    setTimeout(res, playSec * 1000 + 3000);
  });
  src.start();
  return { ended, playSec };
}

async function runOne(label, text, ev) {
  setBusy(true);
  const tapTs = ev.timeStamp; // タップ（click）の時刻。performance.now() と同じ時間軸
  ensureAudio();
  try {
    mark(`${label}: 合成`);
    setStatus(`${label}: 合成中…`);
    const first = state.synthSinceLoad === 0;
    const heapBefore = heap();
    const s = await synthesize(text);
    state.synthSinceLoad++;
    const playStart = performance.now();
    const tapToStart = playStart - tapTs;
    mark(`${label}: 再生`);
    setStatus(`${label}: 再生中…`);
    const p = startPlayback(s.audio);
    const rec = {
      label,
      chars: text.length,
      first,
      synthMs: s.synthMs,
      durSec: s.durSec,
      playSec: p.playSec,
      rtf: s.rtf,
      tapToStartMs: tapToStart,
      outputLatencyMs: safe(() => (state.ctx.outputLatency ?? 0) * 1000),
      baseLatencyMs: safe(() => (state.ctx.baseLatency ?? 0) * 1000),
      heapBefore,
      heapAfter: heap(),
    };
    state.synths.push(rec);
    saveRuns();
    render();
    await p.ended;
    setStatus(`${label}: 完了（合成${sec(rec.synthMs)} / RTF ${rec.rtf.toFixed(2)} / タップ→再生開始 ${sec(rec.tapToStartMs)}）`);
    unmark();
  } catch (err) {
    state.synths.push({ label, error: String(err && err.message ? err.message : err) });
    saveRuns();
    setStatus(`${label}: 失敗 ${err && err.message ? err.message : err}`);
    unmark();
  } finally {
    setBusy(false);
    render();
  }
}

async function runSequence(ev) {
  setBusy(true);
  const tapTs = ev.timeStamp;
  ensureAudio();
  const rec = { first: state.synthSinceLoad === 0, sentences: SEQ_SENTENCES.length, items: [], heapBefore: heap(), gapsMs: [] };
  try {
    mark("連続: 開始");
    const tStart = performance.now();
    let next = synthesize(SEQ_SENTENCES[0]);
    for (let i = 0; i < SEQ_SENTENCES.length; i++) {
      setStatus(`連続: ${i + 1}/${SEQ_SENTENCES.length} 文目`);
      mark(`連続: ${i + 1}/${SEQ_SENTENCES.length} 文目`);
      const tWait = performance.now();
      const s = await next;
      if (i === 0) rec.tapToStartMs = performance.now() - tapTs;
      else rec.gapsMs.push(performance.now() - tWait); // 前の文の再生終了後に合成待ちした時間＝途切れ
      const p = startPlayback(s.audio);
      rec.items.push({ chars: SEQ_SENTENCES[i].length, synthMs: s.synthMs, durSec: s.durSec, rtf: s.rtf });
      if (i + 1 < SEQ_SENTENCES.length) next = synthesize(SEQ_SENTENCES[i + 1]);
      await p.ended;
      state.synthSinceLoad++;
      rec.heapNow = heap();
    }
    rec.totalMs = performance.now() - tStart;
    rec.heapAfter = heap();
    rec.ok = true;
    setStatus(`連続: 完了 ${SEQ_SENTENCES.length}文 / 途切れ最大 ${ms(Math.max(0, ...rec.gapsMs))}`);
  } catch (err) {
    rec.ok = false;
    rec.error = String(err && err.message ? err.message : err);
    setStatus(`連続: 失敗 ${rec.error}`);
  } finally {
    unmark();
    state.seqs.push(rec);
    saveRuns();
    setBusy(false);
    render();
  }
}

// ---------- 表示 ----------
function setBusy(b) {
  state.busy = b;
  const loaded = !!state.tts;
  els.load.disabled = b;
  for (const x of [els.short, els.long, els.seq]) x.disabled = b || !loaded;
}

function buildReport() {
  const e = state.env;
  const L = [];
  const date = new Date().toISOString();
  L.push(`## Esuna ダウンロードした声の読み上げ 実機検証 (${date})`);
  L.push(`UA: ${e.ua}`);
  L.push(`deviceMemory: ${e.deviceMemory ?? "取得不可"}GB / コア数: ${e.cores ?? "?"} / 画面: ${e.viewport}`);
  L.push(`通信: ${e.connection ?? "取得不可"}`);
  L.push(`secure context: ${e.secure} / Cache API: ${e.cacheApi} / performance.memory: ${e.perfMemory}`);
  L.push(`資産の取得元: ${BASE}`);
  L.push(`合成: lengthScale=${SYNTH.lengthScale} noiseScale=${SYNTH.noiseScale} noiseW=${SYNTH.noiseW} / 再生 playbackRate=${PLAYBACK_RATE}`);
  if (state.crash) L.push(`!! 前回はページが途中で終了した: 「${state.crash.step}」(${state.crash.at}) メモリ不足で OS/ブラウザに落とされた可能性`);

  const hist = loadHistory();
  L.push("");
  L.push(`### 読み込み（この端末の累計 ${hist.length ? hist[hist.length - 1].nth : 0}回、直近${hist.length}件を表示。再訪の比較用）`);
  if (!hist.length) L.push("まだ読み込んでいない");
  hist.forEach((r) => {
    if (!r.ok) {
      L.push(`#${r.nth} 失敗 ${sec(r.totalMs)}: ${r.error ?? ""}`);
      return;
    }
    const t = r.timing || {};
    const s = r.storage || {};
    L.push(
      `#${r.nth} (${r.startedAt}) 合計${sec(r.totalMs)} [JS ${sec(r.jsMs)} / 初期化 ${sec(r.initializeMs)}]`,
    );
    L.push(
      `  通信量 Resource Timing: transferSize合計${mb(t.transfer)} / 本体(圧縮後)${mb(t.encoded)} / 展開後${mb(t.decoded)} / ${t.count}件`,
    );
    L.push(
      `  Cache API: ヒット${r.cacheHit} ミス${r.cacheMiss}（ミス分の Content-Length 合計 ${mb(r.networkBytesByContentLength)}）`,
    );
    L.push(`  JSヒープ: 前 ${heapText(r.heapBefore)} / 後 ${heapText(r.heapAfter)}`);
    L.push(
      `  ストレージ: usage ${mb(s.usage)} / quota ${mb(s.quota)} / persist()=${s.persistResult} / persisted=${s.persisted}`,
    );
    L.push(
      `  Cache API 保持: エントリ${s.cacheEntries ?? "-"}件 モデル=${s.cacheHasModel} G2P=${s.cacheHasG2pWasm} ORT=${s.cacheHasOrtWasm}`,
    );
  });
  if (e.persistedBefore != null) L.push(`（このページを開いた時点の persisted: ${e.persistedBefore}）`);

  L.push("");
  L.push("### 合成・再生（短文・長文）");
  if (!state.synths.length) L.push("まだ実行していない");
  state.synths.forEach((r, i) => {
    if (r.error) {
      L.push(`${i + 1}. ${r.label} 失敗: ${r.error}`);
      return;
    }
    L.push(
      `${i + 1}. ${r.label}${r.first ? "【読み込み後の初回】" : ""} ${r.chars}字: 合成${sec(r.synthMs)} / 音声${r.durSec.toFixed(2)}秒 / RTF ${r.rtf.toFixed(2)} / 再生長${r.playSec.toFixed(2)}秒`,
    );
    L.push(
      `   タップ→再生開始 ${sec(r.tapToStartMs)}（合成込み。outputLatency ${ms(r.outputLatencyMs)} / baseLatency ${ms(r.baseLatencyMs)}）`,
    );
    L.push(`   JSヒープ: 前 ${heapText(r.heapBefore)} → 後 ${heapText(r.heapAfter)}`);
  });

  L.push("");
  L.push("### 連続");
  if (!state.seqs.length) L.push("まだ実行していない");
  state.seqs.forEach((r, i) => {
    if (!r.ok) {
      L.push(`${i + 1}. 失敗: ${r.error}`);
      return;
    }
    const rtfs = r.items.map((x) => x.rtf);
    const avg = rtfs.reduce((a, b) => a + b, 0) / rtfs.length;
    L.push(
      `${i + 1}. ${r.first ? "【読み込み後の初回】" : ""}${r.sentences}文 合計${sec(r.totalMs)} / タップ→最初の再生 ${sec(r.tapToStartMs)} / RTF 平均${avg.toFixed(2)} 最大${Math.max(...rtfs).toFixed(2)}`,
    );
    L.push(`   文間の合成待ち(途切れ): ${r.gapsMs.map((g) => Math.round(g)).join(", ")}ms`);
    L.push(`   JSヒープ: 前 ${heapText(r.heapBefore)} → 後 ${heapText(r.heapAfter)}`);
  });
  L.push("");
  L.push("※ ブラウザ全体のメモリ（WASM 分）は JS ヒープに出ない。必要なら別途 OS 側で確認する。");
  return L.join("\n");
}

function render() {
  els.report.textContent = buildReport();
}

// ---------- ボタン ----------
async function copyReport() {
  const text = buildReport();
  try {
    await navigator.clipboard.writeText(text);
    setStatus("コピーしました");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    setStatus(ok ? "コピーしました" : "コピー失敗。下の表示を長押しで選択してください");
  }
}

async function clearAll() {
  if (state.tts) {
    safe(() => state.tts.dispose());
    state.tts = null;
  }
  if (window.caches) await window.caches.delete(CACHE_NAME).catch(() => {});
  cachePromise = null;
  localStorage.removeItem(LS_LOADS);
  localStorage.removeItem(LS_COUNT);
  localStorage.removeItem(LS_RUNS);
  unmark();
  state.synths = [];
  state.seqs = [];
  state.lastLoad = null;
  for (const b of [els.short, els.long, els.seq]) b.disabled = true;
  setStatus("キャッシュと記録を消しました（初回の状態に戻りました）");
  render();
}

els.load.addEventListener("click", doLoad);
els.short.addEventListener("click", (ev) => runOne("短文", SHORT_TEXT, ev));
els.long.addEventListener("click", (ev) => runOne("長文", LONG_TEXT, ev));
els.seq.addEventListener("click", runSequence);
els.copy.addEventListener("click", copyReport);
els.clear.addEventListener("click", clearAll);

// ---------- 起動 ----------
(async function init() {
  try {
    const raw = localStorage.getItem(LS_INFLIGHT);
    if (raw) {
      state.crash = JSON.parse(raw);
      els.warn.textContent = `前回は「${state.crash.step}」の途中でページが終了しました（メモリ不足の可能性）。この記録は結果にも入ります。`;
      els.warn.classList.add("show");
      unmark();
    }
  } catch {}
  restoreRuns();
  await collectEnv();
  if (!window.isSecureContext) {
    els.warn.textContent +=
      (els.warn.textContent ? "\n" : "") +
      "http の LAN アドレスは安全な接続ではないため、Cache API とストレージ永続化が使えません。README の「https で開く」を参照してください。";
    els.warn.classList.add("show");
  }
  render();
})();
