import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const credits = await import('../src/lib/voice/credits.ts');

describe('「このアプリについて」の文面', () => {
  test('つくよみちゃんのクレジットは、公式テンプレート 1 の文と「Piper Plus:つくよみちゃん」を含む', () => {
    assert.equal(
      credits.TSUKUYOMI_CREDIT_LEAD,
      '本ソフトウェアの音声合成には、フリー素材キャラクター「つくよみちゃん」（© Rei Yumesaki）が無料公開している音声データを使用しています。',
    );
    assert.ok(credits.CREDIT_LINES.includes('Piper Plus:つくよみちゃん'));
    assert.ok(credits.CREDIT_LINES.includes('Esuna:つくよみちゃん'));
  });

  test('禁止事項: 批判・攻撃、政治・宗教、素材配布・派生ソフト作成、モデルの抽出・再利用・流用', () => {
    const text = [...credits.TSUKUYOMI_PROHIBITIONS, ...credits.APP_PROHIBITIONS].join('\n');
    assert.match(text, /批判・攻撃/);
    assert.match(text, /政治的立場・宗教/);
    assert.match(text, /素材として配布・販売する/);
    assert.match(text, /新たな音声合成ソフト類を作り/);
    assert.match(text, /抽出し、再利用/);
    assert.match(text, /他のソフトウェアに流用/);
  });

  test('第三者ライセンス: piper-plus・ONNX Runtime・Open JTalk・MeCab・NAIST 辞書の著作権表示がある', () => {
    const byId = Object.fromEntries(credits.THIRD_PARTY_LICENSES.map((item) => [item.id, item]));
    assert.deepEqual(byId['piper-plus'].copyright, [
      'Copyright (c) 2022 Michael Hansen',
      'Copyright (c) 2025 ayutaz',
    ]);
    assert.equal(byId['piper-plus'].license, 'MIT License');
    assert.match(byId['onnxruntime-web'].license, /MIT/);
    assert.match(byId['open-jtalk'].copyright[0], /2008-2016 Nagoya Institute of Technology/);
    assert.match(byId['mecab'].copyright[0], /2009, Nara Institute of Science and Technology/);
    assert.match(byId['naist-jdic'].copyright[0], /2011-2017, The UniDic Consortium/);
    for (const item of credits.THIRD_PARTY_LICENSES) {
      assert.ok(item.text.includes('THE SOFTWARE IS PROVIDED') || item.text.includes('THIS SOFTWARE IS PROVIDED'));
    }
  });
});
