import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

/**
 * ルート `GET /api/radio/stream-url/:service/:stationId` のステータス
 * マッピングのテスト（DT-7）。
 *
 * 本来は backend/src/index.ts を import して app.request() で検証したいが、
 * index.ts は `cloudflare:sockets` を import しており、Node のテスト
 * ランナーでは読み込めない（"Only URLs with a scheme in: file, data, and
 * node are supported... Received protocol 'cloudflare:'"）。
 * そのため Q-1 の判断に従い、到達可能な範囲としてルートハンドラの
 * ソース突合でマッピングを固定する。ハンドラ本体の挙動
 * （RadikoAreaError の発生条件・文面、未知局エラー等）は
 * radio-radiko-auth.test.mjs 側で getStreamUrl レベルで検証済み。
 */

const indexSource = fs.readFileSync(
  new URL('../src/index.ts', import.meta.url),
  'utf8'
);

/** stream-url ルートのハンドラ部分だけを切り出す */
const routeStart = indexSource.indexOf('app.get("/api/radio/stream-url/:service/:stationId"');
const routeEnd = indexSource.indexOf('app.get("/api/radio/now-playing', routeStart);
assert.ok(routeStart >= 0 && routeEnd > routeStart, 'stream-url ルートが見つからない');
const route = indexSource.slice(routeStart, routeEnd);

describe('ルート /api/radio/stream-url: ステータスマッピング（ソース突合）', () => {
  test('R-E6: 成功時は getStreamUrl の結果（headers 含む）をそのまま 200 で返す', () => {
    // #8: 中継設定は env の RADIKO_RELAY_URL / RADIKO_RELAY_SECRET が
    // それぞれ url / secret に対応する形で getStreamUrl に渡される
    assert.match(
      route,
      /const streamData = await getStreamUrl\(service, stationId, \{\s*radikoRelay: \{\s*url: c\.env\.RADIKO_RELAY_URL,\s*secret: c\.env\.RADIKO_RELAY_SECRET,?\s*\},\s*\}\);/
    );
    // streamData を丸ごと c.json に渡すため、headers も欠けずに返る
    assert.match(route, /return c\.json\(streamData\);/);
  });

  test('R-E3: RadikoAreaError は理由文そのままで 403 になる', () => {
    assert.match(route, /if \(e instanceof RadikoAreaError\) \{\s*return c\.json\(\{ error: e\.message \}, 403\);/);
  });

  test('R-E4: Unknown を含むエラーは 400 になる', () => {
    assert.match(route, /message\.includes\("Unknown"\)/);
    assert.match(route, /return c\.json\(\{ error: message \}, 400\);/);
  });

  test('R-E5: その他のエラーは 500 になり、console.error で記録される', () => {
    assert.match(route, /console\.error\("Error in get_radio_stream_url:", e\);/);
    assert.match(route, /return c\.json\(\{ error: message \}, 500\);/);
  });

  test('R-E8: 理由文の message は Error なら e.message から作り、String(e) の接頭辞を混ぜない', () => {
    assert.match(route, /const message = e instanceof Error \? e\.message : String\(e\);/);
    assert.ok(!route.includes('const message = String(e);'), 'String(e) で message を作っている');
  });

  test('R-E7: 403 経路（RadikoAreaError 分岐から次の処理までの範囲）は console.error より前に return し、ログを呼ばない', () => {
    const areaBranch = route.indexOf('e instanceof RadikoAreaError');
    const errorLog = route.indexOf('console.error');
    assert.ok(areaBranch >= 0 && errorLog > areaBranch, '分岐順序が想定と違う');
    // 403 分岐の範囲は、最初の '}' で止めず、次の処理（message の算出）の
    // 開始位置までを構造的なアンカーとして切り取る。分岐全体（return と
    // 閉じ括弧を含む範囲）に console.error が無いことを検証する
    const nextStep = route.indexOf('const message', areaBranch);
    assert.ok(nextStep > areaBranch, '403 分岐の次の処理が見つからない');
    const branchText = route.slice(areaBranch, nextStep);
    assert.match(branchText, /return c\.json\(\{ error: e\.message \}, 403\);/);
    assert.ok(!branchText.includes('console.error'), '403 分岐の範囲内で console.error が呼ばれている');
  });
});
