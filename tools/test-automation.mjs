// node tools/test-automation.mjs （Playwright と Edge が必要）。サーバー・アカウント・認証情報は不要。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const source = await readFile(new URL('../web/office-automation.js', import.meta.url));
let browser;
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }); });
after(async () => { await browser?.close(); });

async function open(t, enabled = true) {
  const page = await browser.newPage({ locale: 'ja-JP', timezoneId: 'Pacific/Honolulu', offline: true, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => {
    errors.push('外部通信 ' + route.request().url().split(':')[0]);
    return route.abort();
  });
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });

  await page.setContent(`<section class="ig-job"><div class="ig-card" hidden>
    <button class="ig-auto-tab" hidden></button><div class="ig-auto" hidden></div>
    </div></section>`);
  await page.evaluate(async ({ src, enabled }) => {
    const { setupAutomation } = await import(src);
    // 定期タイマーの実時間経過を待たず、テストごとに状態と次の実行を制御する。
    const timers = new Map();
    window.setTimeout = (fn, ms) => { timers.set(fn, ms); return fn; };
    window.clearTimeout = fn => timers.delete(fn);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 320;
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'));
    const box = document.querySelector('.ig-job');
    const state = { enabled: true, avatar: null, seatId: null, nextAt: null, status: '待機',
      limit: 7, count: 0, running: false, awaitingPhoto: false };
    const figures = new Map(), photos = [], captures = [];
    const target = { enabled, username: 'test', imageUrl: 'https://example.invalid/api/instagram/photo/{photo}.jpg' };
    const mock = window.mock = {
      state, target, figures, photos, captures, timers, statusReads: 0, historyReads: 0, ready: true,
      add(id, character, props = {}) {
        figures.set(id, { id, character, root: { visible: true }, taskLine: '', ...props });
      },
      data: { posts: [], metrics: {} },
      showPanel() { box.querySelector('.ig-card').hidden = box.querySelector('.ig-auto').hidden = false; },
      value: name => box.querySelector('[data-' + name + ']').textContent,
      when: ms => 'time-' + ms,
    };
    const account = {
      preview: async () => ({ ...target }),
      automation: async () => { mock.statusReads++; return { ...state }; },
      posts: async () => { mock.historyReads++; return mock.data; },
      verify: async () => ({ username: target.username }),
      async photo(info, image) {
        photos.push({ info, jpeg: image === jpeg && image.type === 'image/jpeg' && image.size > 0 });
        Object.assign(state, { avatar: info.avatar, seatId: info.seatId, awaitingPhoto: false });
      },
    };
    mock.client = setupAutomation({
      box, account, figures,
      capture: async member => { captures.push(member.id); mock.duringCapture?.(); return jpeg; },
      available: () => mock.ready, actorOf: id => ({ id, name: id }),
      when: ms => mock.when(ms), number: n => n == null ? '—' : String(n),
      showPost: (post, history) => { mock.selected = post.mediaId; mock.total = history.length; },
    });
  }, { src: 'data:text/javascript;base64,' + source.toString('base64'), enabled });
  await page.waitForFunction(() => !document.querySelector('[data-refresh]').disabled);
  return page;
}

test('未接続時はタブを隠し、撮影・履歴取得・定期確認を開始しない', async t => {
  const page = await open(t, false);
  assert.equal(await page.locator('.ig-auto-tab').evaluate(tab => tab.hidden), true);
  assert.deepEqual(await page.evaluate(() => [mock.statusReads, mock.historyReads, mock.captures.length, mock.timers.size]),
    [0, 0, 0, 0]);
});

test('初日9時から17時の各枠でJPEGと受付開始時刻を一度ずつ送り、翌日は正午の受付に切り替える', async t => {
  const page = await open(t);
  const first = Date.parse('2026-12-17T09:00:00+09:00');
  const result = await page.evaluate(async first => {
    const { add, client, state, value } = mock;
    mock.when = ms => new Date(ms).toLocaleString('ja-JP', {
      timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    add(7, 'nukumo');
    const hour = 3600000, minute = 60000;
    Object.assign(state, { firstDayHours: '9-17', plannedCount: 15 });
    const slots = [];
    for (let i = 0; i < 9; i++) {
      const nextAt = first + i * hour;
      Date.now = () => nextAt - 7 * minute;
      Object.assign(state, { nextAt, count: i, photoOpenAt: nextAt - 5 * minute, photoCloseAt: nextAt + 14 * minute });
      await client.refresh();
      slots.push({ guide: value('photo'), next: value('next'), progress: value('progress'),
        delay: [...mock.timers.values()][0], sent: mock.photos.length });
      Date.now = () => state.photoOpenAt;
      // 撮影の途中で次の受付時刻に変わっても、送るのは撮影開始時に渡された枠。
      mock.duringCapture = () => { state.photoOpenAt += hour; };
      Object.assign(state, { awaitingPhoto: true, avatar: null, seatId: null });
      await client.refresh();
      await client.refresh();
    }
    const noon = first + 27 * hour;
    Object.assign(state, { nextAt: noon, count: 9, photoOpenAt: noon - 5 * minute, photoCloseAt: noon + 14 * minute });
    await client.refresh();
    return { slots, photos: mock.photos, schedule: value('schedule'), next: value('next'),
      guide: value('photo'), progress: value('progress') };
  }, first);
  assert.match(result.schedule, /初日.*9:00〜17:00.*毎時.*9回.*2日目以降.*正午.*日本時間/);
  assert.equal(result.photos.length, 9);
  for (const [i, slot] of result.slots.entries()) {
    const stamp = hour => String(hour).padStart(2, '0');
    assert.equal(slot.sent, i);
    assert.equal(slot.delay, 120000);
    assert.ok(slot.guide.includes('12/17 ' + stamp(8 + i) + ':55開始、' + stamp(9 + i) + ':14締切（日本時間）'));
    assert.ok(slot.next.includes('12/17 ' + stamp(9 + i) + ':00'));
    assert.ok(slot.progress.includes('公開済み ' + i + '件 / 全15件'));
    assert.deepEqual(result.photos[i], {
      info: { username: 'test', avatar: 'nukumo', seatId: 7, photoOpenAt: first + i * 3600000 - 300000 },
      jpeg: true,
    });
  }
  assert.match(result.next, /12\/18 12:00/);
  assert.match(result.guide, /12\/18 11:55開始、12:14締切/);
  assert.match(result.progress, /公開済み 9件 \/ 全15件/);
});

test('初日だけの9件と通常の正午投稿を区別し、停止中や受付枠がないときは撮影を案内しない', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    const { state, client, value } = mock;
    Object.assign(state, { firstDayHours: '9-17', limit: 1, plannedCount: 9, photoOpenAt: null, photoCloseAt: null });
    await client.refresh();
    const hourly = [value('schedule'), value('progress'), value('photo')];
    Object.assign(state, { firstDayHours: '', limit: 7, plannedCount: 7 });
    await client.refresh();
    const regular = value('schedule');
    Object.assign(state, { enabled: false, awaitingPhoto: true });
    mock.add(7, 'nukumo');
    await client.refresh();
    return { hourly, regular, disabled: [value('schedule'), value('photo'), mock.captures.length, mock.timers.size] };
  });
  assert.match(result.hourly[0], /初日.*9回/);
  assert.doesNotMatch(result.hourly[0], /2日目/);
  assert.match(result.hourly[1], /全9件/);
  assert.equal(result.hourly[2], '');
  assert.match(result.regular, /毎日.*正午/);
  assert.deepEqual(result.disabled, ['', '', 0, 0]);
});

test('継続運用は当日の件数と次回時刻を表示し、運用日数や総件数を表示しない', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    const { state, client, value } = mock;
    Object.assign(state, { firstDayHours: '9-17', limit: -1, plannedCount: 0, count: 9, nextAt: 1000 });
    await client.refresh();
    const first = [value('schedule'), value('progress'), value('next')];
    Object.assign(state, { firstDayHours: '', count: 0 });
    await client.refresh();
    return { first, next: [value('schedule'), value('progress')] };
  });
  assert.match(result.first[0], /初日.*9回.*2日目以降は正午/);
  assert.equal(result.first[1], '本日の公開済み 9件　運用期限なし');
  assert.match(result.first[2], /time-1000/);
  assert.match(result.next[0], /毎日.*正午/);
  assert.equal(result.next[1], '本日の公開済み 0件　運用期限なし');
});

test('受付中だけ、対応できる分身からランダムに選ぶ。カードを閉じていてもJPEGと席番号は一度だけ送る', async t => {
  const page = await open(t);
  assert.equal(await page.locator('.ig-auto-tab').evaluate(tab => tab.hidden), false);
  const result = await page.evaluate(async () => {
    const { add, client, state, photos, captures } = mock;
    state.awaitingPhoto = true;
    await client.refresh();
    const waiting = mock.value('status');
    add(1, 'ren', { root: { visible: false } });
    add(3, 'nukumo', { battling: true });
    add(4, 'momone', { taskLine: '撮影テスト中' });
    add(5, 'ren', { tourLine: '案内中' });
    add(7, 'ren', { lids: { visible: true } });
    add(8, 'nukumo', { anger: { visible: true } });
    add(25, 'nukumo', { crowned: true });
    await client.refresh();
    add(2, 'komugi');
    add(6, 'shizuku');
    Math.random = () => 0.99;
    await Promise.all([client.refresh(), client.refresh()]);
    await client.refresh();
    Object.assign(state, { awaitingPhoto: true, seatId: null, avatar: null });
    Math.random = () => 0;
    await client.refresh();
    return { waiting, photos, captures, historyReads: mock.historyReads };
  });
  assert.match(result.waiting, /待機/);
  assert.deepEqual(result.captures, [6, 2]);
  assert.deepEqual(result.photos, [
    { info: { username: 'test', avatar: 'shizuku', seatId: 6 }, jpeg: true },
    { info: { username: 'test', avatar: 'komugi', seatId: 2 }, jpeg: true },
  ]);
  assert.equal(result.historyReads, 0);
});

test('受付済みの担当は同じキャラの別席に移らない。処理終了時に吹き出しを消す', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    const { add, figures, client, state } = mock;
    add(1, 'komugi');
    add(9, 'komugi');
    Object.assign(state, { avatar: 'komugi', seatId: 9, running: true, status: '公開中' });
    await client.refresh();
    const lines = () => [...figures.values()].map(f => f.taskLine);
    const during = lines();
    state.running = false;
    await client.refresh();
    const done = lines();
    state.running = true;
    figures.delete(9);
    await client.refresh();
    const absent = lines();
    add(9, 'ren');
    await client.refresh();
    return { during, done, absent, changed: lines(), photos: mock.photos };
  });
  assert.deepEqual(result, { during: ['', '公開中'], done: ['', ''], absent: [''], changed: ['', ''], photos: [] });
});

test('撮影中の退席・テスト開始、固定画像、受付時間外で写真を送らない', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    const { add, figures, client, state, target } = mock;
    add(4, 'ren');
    await client.refresh();
    state.awaitingPhoto = true;
    mock.duringCapture = () => add(4, 'ren');
    await client.refresh();
    mock.duringCapture = () => { mock.ready = false; figures.get(4).taskLine = '撮影テスト中'; };
    await client.refresh();
    const demo = figures.get(4).taskLine;
    mock.ready = true;
    add(4, 'ren');
    target.imageUrl = 'https://example.invalid/static.jpg';
    await client.refresh();
    return { demo, photos: mock.photos, captures: mock.captures };
  });
  assert.deepEqual(result, { demo: '撮影テスト中', photos: [], captures: [4, 4] });
});

test('最新投稿のいいねと全体フォロワーは独立した計測時刻で表示し、投稿切替・欠測・実測0を区別する', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    const { client, data, value } = mock;
    const read = async () => {
      await client.refreshMetrics();
      return ['likes', 'likes-time', 'followers', 'followers-time'].map(value);
    };
    mock.showPanel();
    data.metrics = { mediaId: 'a', likes: 42, likesMeasuredAt: 100, followers: 70, followersMeasuredAt: 200 };
    const before = await read();
    data.posts = [{ mediaId: 'b', avatar: 'ren', publishedAt: 210 }, { mediaId: 'a', avatar: 'ren', publishedAt: 50 }];
    const switched = await read();
    Object.assign(data.metrics, { mediaId: 'b', likes: 0, likesMeasuredAt: 300 });
    const measured = await read();
    Object.assign(data.metrics, { likes: null, followersMeasuredAt: null });
    const missing = await read();
    document.querySelector('[data-history] button').click();
    document.querySelector('.ig-card').hidden = true;
    await client.refreshMetrics();
    return { before, switched, measured, missing, selected: mock.selected, total: mock.total, reads: mock.historyReads };
  });
  assert.deepEqual(result.before, ['—', '投稿なし', '70', 'time-200 時点']);
  assert.deepEqual(result.switched, ['—', '未計測', '70', 'time-200 時点']);
  assert.deepEqual(result.measured, ['0', 'time-300 時点', '70', 'time-200 時点']);
  assert.deepEqual(result.missing, ['—', '未計測', '—', '未計測']);
  assert.deepEqual([result.selected, result.total, result.reads], ['b', 2, 4]);
  assert.match(await page.locator('.ig-auto').textContent(), /9:00.*12:00.*17:50/);
});

test('前の照会結果が遅れて届いても最新の計測値を上書きしない', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    mock.showPanel();
    let release;
    mock.data = new Promise(resolve => { release = resolve; });
    const first = mock.client.refreshMetrics();
    mock.data = { posts: [], metrics: { followers: 88, followersMeasuredAt: 200 } };
    await mock.client.refreshMetrics();
    release({ posts: [], metrics: { followers: 77, followersMeasuredAt: 100 } });
    await first;
    return [mock.value('followers'), mock.value('followers-time')];
  });
  assert.deepEqual(result, ['88', 'time-200 時点']);
});
