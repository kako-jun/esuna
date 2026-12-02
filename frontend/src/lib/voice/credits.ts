// 「クレジット」タブに出すクレジット・禁止事項・第三者ライセンスの文面。
// 正本は #77 の記録。つくよみちゃんのクレジットは、公式のテンプレート 1(クレジット表記必須版)の逐語
// (https://tyc.rei-yumesaki.net/wp-content/uploads/tsukuyomi-chan_credit_template1.html)。
// テンプレートの注記に従い、つくよみちゃん以外の声(ブラウザ標準の声など)も選べるので、禁止事項には
// 「つくよみちゃんの声質を使用する場合は」の条件を付ける。
// 使っていない素材の行(UTAU 音源・イラスト・寄せ集め)と、キャラクターデザインを使わない場合に省略できる
// 公式サイトの行は載せない。README の「クレジット」節にも同じ文面を置く。
// 声を足すときは、その声の規約を確認し、ここにクレジットと禁止事項を足す。

export const TSUKUYOMI_CREDIT_LEAD =
  '本ソフトウェアの音声合成には、フリー素材キャラクター「つくよみちゃん」（© Rei Yumesaki）が無料公開している音声データを使用しています。'

export const TSUKUYOMI_CORPUS = {
  label: 'つくよみちゃんコーパス（CV.夢前黎）',
  url: 'https://tyc.rei-yumesaki.net/material/corpus/',
} as const

/** 出力した音声の使い方の禁止事項(テンプレート 1 の逐語。ソフト名の行だけ Esuna に合わせる) */
/** Esuna はブラウザ標準の声も選べるので、公式の注記どおり「つくよみちゃんの声質を使用する場合は」の条件を付ける */
export const TSUKUYOMI_PROHIBITIONS_LEAD =
  'つくよみちゃんの声質を使用する場合は、出力した音声を次の目的で使用することを禁止します。'

export const TSUKUYOMI_PROHIBITIONS = [
  '人を批判・攻撃すること。（「批判・攻撃」の定義は、つくよみちゃんキャラクターライセンス https://tyc.rei-yumesaki.net/about/terms/#condition3 に準じます）',
  '特定の政治的立場・宗教・思想への賛同または反対を呼びかけること。',
  '刺激の強い表現をゾーニングなしで公開すること。',
  '他者に対して二次利用を許可する形で公開すること。（出力した音声を素材として配布・販売する、出力した音声を用いて新たな音声合成ソフト類を作り他者に使用させるなど、つくよみちゃん（CV.夢前黎）の声質を他者が利用できるようにする行為全般を含みます）',
  'Esuna 本体の利用規約（下の「Esuna の禁止事項」）に違反すること。',
] as const

/** Esuna 側の禁止事項(モデルを抽出・再利用させない。#77 の判断)。Esuna に独立した利用規約はないので、この一覧が Esuna 本体の利用規約にあたる */
export const APP_PROHIBITIONS_TITLE = 'Esuna の禁止事項'
export const APP_PROHIBITIONS_LEAD = 'Esuna では、次のことを禁止します。'

export const APP_PROHIBITIONS = [
  '内蔵の声のモデル本体や音声データを、端末内のデータやダウンロード元から抽出し、再利用すること。',
  '内蔵の声のモデル本体や音声データを、他のソフトウェアに流用すること。',
] as const

/** 【クレジット表記について】(テンプレート 1 の逐語の導入文) */
export const CREDIT_NOTATION_TITLE = 'クレジット表記について'
export const CREDIT_NOTATION_LEAD = 'ご利用の際には、次のようにクレジット表記をお願いいたします。'

/** クレジット表記(テンプレート 1 の指定)。モデルを作った Piper Plus 側の表記も併記する */
export const CREDIT_LINES = ['Esuna:つくよみちゃん', 'Piper Plus:つくよみちゃん'] as const

export const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

/** BSD-3-Clause の本文(条文の部分。団体名だけ差し替える) */
const bsdBody = (holderName: string): string => `Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

- Redistributions of source code must retain the above copyright
  notice, this list of conditions and the following disclaimer.
- Redistributions in binary form must reproduce the above copyright
  notice, this list of conditions and the following disclaimer in the
  documentation and/or other materials provided with the distribution.
- Neither the name of ${holderName} nor the names of its
  contributors may be used to endorse or promote products derived
  from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`

export interface ThirdPartyLicense {
  id: string
  name: string
  /** 何のために使っているか */
  role: string
  /** 著作権表示(原文) */
  copyright: string[]
  /** 許諾の名前 */
  license: string
  /** ライセンス全文(著作権表示を除く本文)。同じ条件のものは 1 つにまとめて参照させる */
  text: string
  url: string
}

/** 第三者ライセンス。Open JTalk・MeCab・NAIST 辞書の著作権表示は、辞書 open_jtalk_dic_utf_8-1.11 の COPYING の原文 */
export const THIRD_PARTY_LICENSES: ThirdPartyLicense[] = [
  {
    id: 'piper-plus',
    name: 'piper-plus',
    role: '音声合成エンジン',
    copyright: ['Copyright (c) 2022 Michael Hansen', 'Copyright (c) 2025 ayutaz'],
    license: 'MIT License',
    text: MIT_TEXT,
    url: 'https://github.com/ayutaz/piper-plus',
  },
  {
    id: 'onnxruntime-web',
    name: 'ONNX Runtime Web (onnxruntime-web)',
    role: 'モデルの実行',
    copyright: ['Copyright (c) Microsoft Corporation'],
    license: 'MIT License',
    text: MIT_TEXT,
    url: 'https://github.com/microsoft/onnxruntime',
  },
  {
    id: 'open-jtalk',
    name: 'Open JTalk（HTS Engine API を含む）',
    role: '日本語の読みの生成',
    copyright: ['Copyright (c) 2008-2016 Nagoya Institute of Technology, Department of Computer Science'],
    license: 'Modified BSD license（BSD-3-Clause）',
    text: bsdBody('the HTS working group'),
    url: 'http://open-jtalk.sourceforge.net/',
  },
  {
    id: 'mecab',
    name: 'MeCab',
    role: '日本語の形態素解析',
    copyright: ['Copyright (c) 2009, Nara Institute of Science and Technology, Japan.', 'All rights reserved.'],
    license: 'BSD-3-Clause',
    text: bsdBody('the Nara Institute of Science and Technology\n  (NAIST)'),
    url: 'https://taku910.github.io/mecab/',
  },
  {
    id: 'naist-jdic',
    name: 'NAIST Japanese Dictionary（Open JTalk 辞書 1.11 の元の辞書）',
    role: '読みとアクセントの辞書',
    copyright: ['Copyright (c) 2011-2017, The UniDic Consortium', 'All rights reserved.'],
    license: 'BSD-3-Clause',
    text: bsdBody('the UniDic Consortium'),
    url: 'https://sourceforge.net/projects/open-jtalk/files/Dictionary/open_jtalk_dic-1.11/',
  },
]
