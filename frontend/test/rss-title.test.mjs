import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// node には DOMParser がないため、この記事の書式だけ読める最小の代用品を使う
function parseXml(xml) {
  const root = { children: [], localName: '#doc', namespaceURI: null, textContent: '' };
  const nsMap = { dc: 'http://purl.org/dc/elements/1.1/', content: 'http://purl.org/rss/1.0/modules/content/' };
  const defaultNs = /xmlns="([^"]+)"/.exec(xml)?.[1] ?? null;
  const stack = [root];
  const all = [];
  const re = /<(\/?)([\w:]+)[^>]*?(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) { top.textContent += m[4]; continue; }
    if (m[2].startsWith('?')) continue;
    if (m[1]) { stack.pop(); continue; }
    const [prefix, local] = m[2].includes(':') ? m[2].split(':') : [null, m[2]];
    const el = { localName: local, namespaceURI: prefix ? nsMap[prefix] ?? null : defaultNs, children: [], textContent: '' };
    top.children.push(el); all.push(el);
    if (!m[3]) stack.push(el);
  }
  const doc = {
    documentElement: root.children[0],
    querySelectorAll: (name) => all.filter((e) => e.localName === name),
    getElementsByTagName: () => [],
  };
  return doc;
}
globalThis.DOMParser = class {
  parseFromString(text, type) {
    if (type === 'text/html') {
      return { querySelectorAll: () => [], body: { textContent: text.replace(/<[^>]*>/g, '') } };
    }
    return parseXml(text);
  }
};

const { RSSReader } = await import('../src/lib/rss.ts');
const parse = (xml) => new RSSReader().parseRSS(xml);

describe('RSS の題名なしは空文字（「No Title」を入れない）', () => {
  test('title 要素なし・空白のみは空文字', () => {
    const feed = parse(`<?xml version="1.0"?><rss version="2.0"><channel><title>F</title>
<item><description>概要のみ</description></item>
<item><title>   </title><description>空白題名</description></item>
<item><title>題名あり</title></item></channel></rss>`);
    assert.deepEqual(feed.items.map((i) => i.title), ['', '', '題名あり']);
  });
  test('RDF (RSS 1.0) の dc:title は題名として使い、無ければ空文字', () => {
    const feed = parse(`<?xml version="1.0"?><rdf:RDF xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>F</title></channel>
<item><dc:title>DC題名</dc:title></item>
<item><description>題名なし</description></item></rdf:RDF>`);
    assert.deepEqual(feed.items.map((i) => i.title), ['DC題名', '']);
  });
});
