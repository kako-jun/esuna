/**
 * 青空文庫スクレイパー
 * https://www.aozora.gr.jp/
 */
import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";
import type { NovelContent, NovelSection } from "../types";

/**
 * ルビ（ふりがな）や注釈を削除
 * 例: 漢字《かんじ》 -> 漢字
 * （HTML の <ruby> は parseAozoraHtml 側で <rt>/<rp> を取り除いて処理する。
 *   ここはテキスト形式の注記用）
 */
function cleanRuby(text: string): string {
  // 《》で囲まれたルビを削除
  text = text.replace(/《[^》]+》/g, "");
  // ［］で囲まれた注釈を削除
  text = text.replace(/［[^］]+］/g, "");
  // ｜（縦棒）を削除
  text = text.replace(/｜/g, "");
  return text;
}

/** 読み上げ用に 1 区切りへ入れる本文の目安（これを超えたら段落の境目で区切る） */
const SECTION_MAX_LENGTH = 1000;

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

/**
 * 青空文庫の HTML を作品データへ変換する。
 *
 * 本文（div.main_text）の実構造は「直下のテキストノードが <br> で区切られたもの」で、
 * <p> は存在しない。見出しは div.jisage_* の中の h3.o-midashi / h4.naka-midashi、
 * 奥付は div.chitsuki_* に入る。以前は find("p, div") で <p>/<div> の中身だけを
 * 集めていたため、見出しと奥付しか拾えず本文が 1 字も入らなかった（#131）。
 * ここでは main_text の子ノードを文書順にたどり、テキストの流れを段落として
 * 積み上げ、見出し div が来たら新しい区切りを始める。
 */
export function parseAozoraHtml(html: string): NovelContent {
  const $ = cheerio.load(html);

  // タイトルと著者を取得
  const title = $("h1.title").text().trim() || "不明";
  const author = $("h2.author").text().trim() || "不明";

  const mainTextElem = $("div.main_text");

  if (mainTextElem.length === 0) {
    console.warn("No main text found");
    return { title, author, content: "", sections: [] };
  }

  // HTML ルビの読み仮名（<rt>）と括弧（<rp>）を取り除く。
  // .text() は <rt> の中身も含むため、このままでは読み仮名が本文へ漏れる
  mainTextElem.find("rt, rp").remove();

  const sections: NovelSection[] = [];
  let currentSection: NovelSection = { title: "", content: "" };
  let paragraph = "";

  const flushParagraph = () => {
    const text = cleanRuby(paragraph).trim();
    paragraph = "";
    if (!text) return;
    currentSection.content = currentSection.content
      ? `${currentSection.content}\n${text}`
      : text;
    // 一定の長さごとに区切る（読み上げ用）。段落の境目でのみ切る
    if (currentSection.content.length > SECTION_MAX_LENGTH) {
      sections.push({ ...currentSection });
      currentSection = { title: "", content: "" };
    }
  };

  const startSection = (heading: string) => {
    flushParagraph();
    if (currentSection.content) {
      sections.push({ ...currentSection });
      currentSection = { title: heading, content: "" };
    } else if (currentSection.title) {
      // 本文がまだ無い所へ見出しが続いたら（部の見出しの直後の章見出しなど）、
      // 先の見出しを捨てずに重ねる
      currentSection.title = `${currentSection.title} ${heading}`;
    } else {
      currentSection.title = heading;
    }
  };

  // node のツリーが target を含むか（見出しを含む子ツリーを本文の走査から外すため）
  const containsNode = (node: AnyNode, target: AnyNode): boolean => {
    if (node === target) return true;
    const children = (node as Element).children as AnyNode[] | undefined;
    return Array.isArray(children) && children.some((c) => containsNode(c, target));
  };

  const walk = (nodes: ArrayLike<AnyNode>) => {
    for (const node of Array.from(nodes)) {
      if (node.type === "text") {
        paragraph += node.data;
        continue;
      }
      if (node.type !== "tag") continue;
      const el = node as Element;
      if (el.name === "br") {
        flushParagraph();
        continue;
      }
      const $el = $(el);
      // 奥付（div.chitsuki_*）は本文ではないので丸ごと飛ばす
      const classAttr = el.attribs?.class ?? "";
      if (/(^|\s)chitsuki/.test(classAttr)) continue;
      // 見出し: h* そのもの、または h* を含む div（div.jisage_* の見出し）
      const headingEl = HEADING_TAGS.has(el.name)
        ? $el
        : $el.find("h1, h2, h3, h4, h5, h6").first();
      if (headingEl.length > 0) {
        const heading = cleanRuby(headingEl.text()).replace(/\s+/g, " ").trim();
        if (heading) startSection(heading);
        if (!HEADING_TAGS.has(el.name)) {
          // 見出しを含む div は、見出し以外の子に本文が混ざることがあるので、
          // 見出しを含む子ツリーだけを除いて残りを本文としてたどる。
          // 実際の青空文庫の見出し div (div.jisage_*) の中身は見出しだけなので、
          // この場合の残りは空になり、従来どおり見出しだけが区切りの題になる
          walk(
            (el.children as AnyNode[]).filter(
              (child) => !containsNode(child, headingEl[0] as AnyNode),
            ),
          );
        }
        continue;
      }
      // それ以外の要素（字下げ div・ruby・装飾など）は中身を文書順にたどる
      walk(el.children as AnyNode[]);
    }
  };

  walk(mainTextElem[0].children as AnyNode[]);
  flushParagraph();

  // 最後のセクションを追加。末尾の見出しだけ（本文が空）の区切りは出さない:
  // 最後の見出しのあとに奥付しか無いと、見出しだけを読む区切りができてしまう。
  // 途中の見出しの重なり（部→章）は startSection が題へ重ねるので、ここでは扱わない
  if (currentSection.content) {
    sections.push(currentSection);
  }

  // セクションがない場合は全文を1つのセクションに
  if (sections.length === 0) {
    const fullText = cleanRuby(mainTextElem.text().trim());
    if (fullText) {
      sections.push({ title: "本文", content: fullText });
    }
  }

  const content = sections.map((s) => s.content).join(" ");

  return { title, author, content, sections };
}

/**
 * 青空文庫の小説本文を取得
 */
export async function fetchNovelContent(
  authorId: string,
  fileId: string
): Promise<NovelContent> {
  const url = `https://www.aozora.gr.jp/cards/${authorId}/files/${fileId}.html`;

  // 青空文庫は Cloudflare Worker のデフォルト UA だと 522 (origin 接続失敗) になりやすい。
  // ブラウザ UA を渡すと数百ms で 200 が返る。同じ事象でレート制限/CDN ルーティングが
  // 切り替わっていると思われる。
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }

  // 青空文庫はShift_JIS
  const buffer = await response.arrayBuffer();
  const decoder = new TextDecoder("shift_jis");
  const html = decoder.decode(buffer);

  return parseAozoraHtml(html);
}
