// node --test tests/office-work-counts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { applyWorkCounts, drinkCount, watchWorkCounts } from '../web/office-work-counts.js';

const day = '2026-12-17';
const noon = Date.parse(day + 'T12:00:00+09:00');
const member = () => ({ character: 'nukumo', since: 100 });
const count = (completed, extra) => ({ seatId: 1, avatar: 'nukumo', since: 100, completed, ...extra });

test('完了3件ごとにエナドリが1本増える', () => {
  assert.deepEqual([0, 1, 2, 3, 5, 6, 9, 30].map(drinkCount), [0, 0, 0, 1, 1, 2, 3, 10]);
  for (const n of [-3, 3.1, '6', undefined, Infinity]) assert.equal(drinkCount(n), 0);
});

test('同じキャラでも席番号と着席時刻が一致した本人だけに今日の件数を反映する', () => {
  const figures = new Map([1, 2, 3, 4, 5].map(id => [id, { ...member(), completedToday: 9 }]));
  const totals = () => [...figures.values()].map(f => f.completedToday);
  assert.ok(applyWorkCounts(figures, { day, counts: [
    count(6), count(3, { seatId: 2, since: 99 }), count(3, { seatId: 3, avatar: 'ren' }),
    count(-1, { seatId: 4 }),
  ] }, noon));
  assert.deepEqual(totals(), [6, 0, 0, 0, 0]);
  assert.equal(applyWorkCounts(figures, { day: '2026-12-16', counts: [] }, noon), false);
  assert.equal(totals()[0], 6);
});

function office(t, fetch, now = noon) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  globalThis.document = { hidden: false };
  t.after(() => { delete globalThis.document; });
  const figures = new Map([[1, member()]]);
  let requests = 0;
  const read = signal => fetch(++requests, signal);
  const drawn = [];
  const watcher = watchWorkCounts(figures, read, () => Date.now(), () => drawn.push(figures.get(1)?.completedToday));
  watcher.sync();
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await setImmediate(); // 通信完了後の描画まで待つ
  }
  return { ...watcher, figures, tick, drawn, calls: () => requests };
}

test('工程の完了とリールの引き継ぎで集計を更新し、公開写真の共有や再送で水増ししない', async t => {
  const { tick, notify, calls, drawn } = office(t, () => ({ day, counts: [count(3)] }));
  await tick(200);
  for (const kind of ['CAPTURING', 'PHOTO_USED', 'WRITING', 'DRAFT_USED', 'REEL_SCRIPT', 'ANALYZING',
    'FAILED', 'UNKNOWN', 'REEL_STOPPED', 'REEL_FAILED', 'LIKES', 'FOLLOWERS']) notify({ kind });
  await tick(500);
  assert.equal(calls(), 1);
  for (const kind of ['PHOTO', 'CODEX_DONE', 'PUBLISHED', 'MEASURED', 'REEL_CREATING', 'REEL_EDITING',
    'REEL_PUBLISHING', 'REEL_PUBLISHED', 'REEL_ANALYZED']) {
    const before = calls();
    notify({ kind });
    await tick(100);
    notify({ kind });
    await tick(100);
    assert.equal(calls(), before);
    await tick(100);
    assert.equal(calls(), before + 1);
    assert.equal(drawn.at(-1), 3);
  }
});

test('日本時間0時に前日の分を片付け、座席更新を待たずに当日分を取得する', async t => {
  const midnight = Date.parse('2026-12-18T00:00:00+09:00');
  const { tick, drawn, calls } = office(t, () => Date.now() < midnight
    ? { day, counts: [count(6)] } : { day: '2026-12-18', counts: [] }, midnight - 1000);
  await tick(999);
  assert.equal(drawn.at(-1), 6);
  await tick(1);
  assert.equal(drawn.at(-1), undefined);
  await tick(200);
  assert.equal(drawn.at(-1), 0);
  assert.equal(calls(), 2);
});

test('席の入れ替わりで再取得し、後から届いた古い通信結果は使わない', async t => {
  const pending = Promise.withResolvers();
  const { figures, tick, sync } = office(t, n => n === 1
    ? pending.promise : { day, counts: [count(3, { seatId: 2, since: 200 })] });
  await tick(200);
  figures.delete(1);
  figures.set(2, { ...member(), since: 200 });
  sync();
  await tick(200);
  assert.equal(figures.get(2).completedToday, 3);
  pending.resolve({ day, counts: [count(9)] });
  await tick(0);
  assert.equal(figures.get(2).completedToday, 3);
});

test('通信失敗時は当日分を保持し、次の座席同期で再試行する', async t => {
  const { sync, notify, tick, calls, drawn } = office(t, n => {
    if (n === 2) throw new Error('offline');
    return { day, counts: [count(n === 1 ? 3 : 6)] };
  });
  await tick(200);
  sync();
  await tick(200);
  assert.equal(calls(), 1);
  notify({ kind: 'MEASURED' });
  await tick(200);
  assert.equal(drawn.at(-1), 3);
  sync();
  await tick(200);
  assert.equal(drawn.at(-1), 6);
  assert.equal(calls(), 3);
});

test('非表示中に届いた完了通知は復帰後に拾い、通知を取りこぼしても5分後に再確認する', async t => {
  const { tick, sync, notify, calls, drawn } = office(t, n => ({ day, counts: [count(n * 3)] }));
  await tick(200);
  document.hidden = true;
  notify({ kind: 'PUBLISHED' });
  await tick(200);
  assert.equal(calls(), 1);
  document.hidden = false;
  sync();
  await tick(200);
  assert.equal(drawn.at(-1), 6);
  await tick(300000);
  sync();
  await tick(200);
  assert.equal(drawn.at(-1), 9);
});
