// node --test tests/office-strategy.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDiscussion } from '../web/office-discussion.js';
import { OfficeNav } from '../web/office-nav.js';
import { drawTv } from '../web/office-tv-screen.js';
import { reelStats, strategySummary, weeklyLines } from '../web/office-strategy.js';

const friday = Date.UTC(2026, 11, 18, 8, 50);
const week = { measuredAt: friday, reels: 12, measured: 7, reason: 'FOLLOWS', favorite: 'help', action: 'KEEP',
  series: [{ id: 'idea', count: 0, samples: 0, score: null }, { id: 'lab', count: 3, samples: 2, score: 0 },
    { id: 'help', count: 6, samples: 4, score: 51 }] };
const reel = { kind: 'REEL', series: 'lab', title: '椅子の電車', publishedAt: friday - 100_000,
  avgWatchMs: 12400, durationMs: 10000, skipRateBps: 1312 };

test('平均視聴と動画尺は別集計。再視聴比は100%で切らず、未計測と0を区別する', () => {
  assert.deepEqual(reelStats(reel), { name: 'ぬくもの大実験', average: '12.4秒', length: '10.0秒',
    ratio: '124.0%', skip: '13.12%' });
  assert.equal(reelStats({ ...reel, avgWatchMs: 0 }).ratio, '0.0%');
  assert.equal(reelStats({ ...reel, skipRateBps: 0 }).skip, '0.00%');
  assert.equal(reelStats({ ...reel, durationMs: 0 }).ratio, '—');
  assert.equal(reelStats({ ...reel, avgWatchMs: null }).ratio, '—');
  assert.equal(reelStats({ ...reel, skipRateBps: 10001 }).skip, null);
});

test('比較の単位を混ぜず、選ばれたシリーズと採る方針だけを6発言で紹介する', () => {
  for (const reason of ['FOLLOWS', 'SAVES', 'SHARES', 'WATCH']) {
    const summary = strategySummary({ ...week, reason });
    const unit = reason === 'WATCH' ? '%' : '件';
    assert.equal(summary.favorite.name, 'おせっかい係');
    assert.deepEqual(summary.rows.map(r => r.value), ['0.0' + unit, '5.1' + unit, '—']);
    const lines = weeklyLines({ ...week, reason });
    assert.equal(lines.length, 6);
    assert.ok(lines[3].includes('5.1' + unit));
    assert.match(lines[4], /仲間/);
  }
  const baseline = weeklyLines({ ...week, favorite: null, reason: 'BASELINE', action: 'COMPARE' });
  assert.doesNotMatch(baseline.join(''), /5\.1|おせっかい係/);
  assert.match(baseline.at(-1), /時間をそろえ/);
});

const original = globalThis.document;
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) };
after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
function labels(board, post) {
  const texts = [];
  const gradient = () => ({ addColorStop() {} });
  const context = new Proxy({
    fillText: s => texts.push(s), createLinearGradient: gradient, createRadialGradient: gradient,
    measureText: s => ({ width: s.length * 16 }),
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  globalThis.Path2D = class {};
  try {
    drawTv({ width: 1440, height: 810, getContext: () => context }, board, post);
    return texts.join(' ');
  } finally {
    delete globalThis.Path2D;
  }
}

test('最新の週間戦略と前回の会議記録を混ぜない。待機中や古い投稿に架空の数値を補わない', () => {
  const strategy = { ...week, measuredAt: friday + 86400000, reason: 'WATCH', action: 'PACE' };
  const board = { history: [], strategy, meeting: week };
  assert.match(labels(board, { kind: 'MEETING' }), /12\/18  17:50.*フォロー.*5\.1件.*別の題材/);
  assert.match(labels(board, { kind: 'STRATEGY' }), /12\/19  17:50.*5\.1%.*仲間の反応/);
  assert.match(labels({}, { kind: 'STRATEGY' }), /集計待ち.*金曜/);
  assert.match(labels(board, reel), /ぬくもの大実験.*124\.0%.*スキップ率（推定） 13\.12%/);
  const prior = { kind: 'REEL', title: '旧作', publishedAt: friday };
  assert.doesNotMatch(labels(board, prior), /スキップ率|NaN|undefined|0\.0秒/);
  assert.doesNotMatch(labels(board, { ...prior, kind: 'PHOTO' }), /平均視聴|スキップ率/);
});

// 経路と椅子は本番のオフィスのもの。資料と人物の描画だけ代替する。
const read = name => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const seats = read('office-seats.json');
const k = (seats.seats[0].z - seats.seats[0].floor) / 0.45;
const nav = new OfficeNav(read('office-layout.json'), seats, { unitsPerMeter: k });
class StandIn { position = { set() {} }; rotation = {}; add() {} }
const THREE = new Proxy({}, { get: () => StandIn });

function session(start, meeting, president = false) {
  const log = [], visible = [];
  const list = (president ? [1, 4, 25] : [1, 4]).map(id => ({ id, since: start - 1000, fixed: id === 25 }));
  const figures = new Map(list.map(({ id, since }) => [id, { since, character: 'nukumo', crowned: id === 25 }]));
  const d = createDiscussion({ THREE, k, nav, figures, scene: { add() {} }, posesAt: () => nav.sitting(list),
    camera: () => assert.fail('実際の会議でカメラを動かさない'), tvResults: () => ({ meeting }),
    showMeeting: show => visible.push(show) });
  const event = { kind: 'ANALYZING', seatId: 1, avatar: 'nukumo', partnerSeatId: 4,
    partnerAvatar: 'nukumo', analysisStartedAt: start, at: start };
  function frame(ms) {
    const t = start + ms;
    d.apply(nav.sitting(d.participants(list, t, false)), t);
    for (const m of figures.values()) if (m.meetingLine && m.meetingLine !== log.at(-1)) log.push(m.meetingLine);
  }
  return { d, event, log, visible, frame };
}

test('金曜17時50分と次の出勤枠での繰り延べに対応。同じ分析では一度だけ話し、古い記録は再演しない', () => {
  for (const at of [friday, friday + 55_800_000]) {
    const record = { ...week, measuredAt: at + 2000 };
    const { d, event, frame, log, visible } = session(at, at === friday ? null : record);
    d.receive(event, at);
    for (let t = 0; t < 90000; t += 250) {
      if (t === 3000 || t === 25000) d.receiveMeeting(record, at + t);
      frame(t);
    }
    assert.deepEqual(visible, [true, false]);
    assert.deepEqual(log.filter(s => weeklyLines(record).includes(s)), weeklyLines(record));
    assert.ok(!d.active());
  }
  const now = friday + 86400000;
  const old = session(now, week);
  old.d.receive(old.event, now);
  for (let t = 0; t < 60000; t += 250) old.frame(t);
  assert.deepEqual(old.visible, []);
  assert.doesNotMatch(old.log.join(''), /おせっかい係/);
});

test('遅れて届いた会議記録を、進行中の社長報告を中断せずに共有する', () => {
  const { d, event, frame, log, visible } = session(friday, null, true);
  d.receive(event, friday);
  d.receive({ ...event, kind: 'MEASURED' }, friday + 500);
  for (let t = 0; t < 180000; t += 250) {
    if (t === 65000) d.receiveMeeting({ ...week, measuredAt: friday + t }, friday + t);
    frame(t);
  }
  assert.deepEqual(visible, [true, false]);
  assert.match(log.join(' '), /報告ありがとう！.*おせっかい係.*別の題材/);
  assert.ok(!d.active());
});
