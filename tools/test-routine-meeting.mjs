// node --test tools/test-routine-meeting.mjs （描画部分だけ代役にし、実際の座席・経路を使う）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, after } from 'node:test';
import { OfficeNav, TURN_MS } from '../web/office-nav.js';
import { createDiscussion } from '../web/office-discussion.js';

const read = name => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const seats = read('office-seats.json');
const k = (seats.seats[0].z - seats.seats[0].floor) / 0.45;
const nav = new OfficeNav(read('office-layout.json'), seats, { unitsPerMeter: k });
const now = 1_800_000_000_000;
const list = [1, 4, 5].map(id => ({ id, since: now - TURN_MS }));

const saved = globalThis.document;
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) };
after(() => { if (saved) globalThis.document = saved; else delete globalThis.document; });
class MockObject {
  position = { set() {} };
  rotation = {};
  add() {}
}
const THREE = Object.fromEntries(['Group', 'Mesh', 'BoxGeometry', 'MeshStandardMaterial', 'CanvasTexture'].map(n => [n, MockObject]));

function setup() {
  const figures = new Map(list.map(({ id }) => [id, { character: 'nukumo', root: { visible: true } }]));
  const cameras = [], reports = [];
  const d = createDiscussion({ THREE, k, nav, figures, scene: { add: report => reports.push(report) },
    posesAt: () => nav.sitting(list), camera: phase => cameras.push(phase) });
  function frame(t) {
    const poses = nav.sitting(d.participants(list, t, false));
    d.apply(poses, t);
    return poses;
  }
  const lines = () => [...figures.values()].map(m => m.meetingLine).filter(Boolean);
  return { d, figures, cameras, reports, frame, lines };
}

test('通常の相談では机に資料を置き、撮影や文章の話だけを交わす。カメラを動かさない', () => {
  for (const room of [0, 1, 2]) {
    const { d, figures, cameras, reports, frame, lines } = setup();
    assert.ok(d.startRoutine([1, 4], room, now));
    assert.ok(d.routine() && d.active() && !d.testing());
    assert.equal(d.startRoutine([1, 5], 1, now), false);
    const seen = new Set();
    for (let t = now; t < now + 34000; t += 250) {
      const poses = frame(t);
      assert.ok(lines().length <= 1);
      for (const line of lines()) {
        assert.doesNotMatch(line, /見本|いいね|フォロワー|投稿中|リーチ|反応|分析|[0-9]/);
        seen.add(line);
      }
      if (t === now + 14000) {
        assert.ok(reports[0].visible);
        for (const id of [1, 4]) {
          assert.ok(figures.get(id).consulting);
          assert.equal(poses.get(id).activity, room ? 'telecube' : 'meeting');
        }
      }
    }
    assert.equal(seen.size, 7);
    assert.deepEqual(cameras, []);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].visible, false);
    assert.ok(!d.routine() && !d.active() && !figures.get(1).consulting);
    assert.deepEqual(lines(), []);
    assert.equal(d.participants(list, now + TURN_MS, false), list);
  }
});

test('明示したデモは相談を中断し、同じ人は現在地点を引き継ぎ、残りの人は歩いて帰る', () => {
  const { d, frame, cameras, figures } = setup();
  let ended = 0;
  d.startRoutine([1, 4], 0, now);
  const t = now + 4200;
  const before = frame(t);
  assert.ok(d.startDemo([1, 5], 2, t, () => ended++));
  assert.ok(d.testing() && !d.routine());
  const after = frame(t);
  for (const id of [1, 4]) {
    assert.equal(after.get(id).x, before.get(id).x);
    assert.equal(after.get(id).y, before.get(id).y);
  }
  assert.equal(frame(t + 4300).get(4).state, 'sit');
  assert.equal(figures.get(4).consulting, false);
  assert.equal(d.startRoutine([1, 4], 0, t), false);
  assert.equal(frame(t + 34000).get(4).state, 'sit');
  assert.deepEqual(cameras, ['out', 'restore']);
  assert.equal(ended, 1);
});

test('実通知は優先し、通常相談とは独立に集計結果を表示する', () => {
  const { d, frame, cameras, lines } = setup();
  d.startRoutine([1, 4], 1, now);
  const t = now + 13000;
  frame(t);
  const event = { seatId: 1, partnerSeatId: 4, avatar: 'nukumo', partnerAvatar: 'nukumo', analysisStartedAt: t };
  d.receive({ ...event, kind: 'ANALYZING' }, t);
  d.receive({ ...event, kind: 'LIKES', delta: 22 }, t);
  assert.ok(!d.routine() && d.active() && !d.testing());
  const seen = new Set();
  for (let dt = 0; dt < 34000; dt += 250) {
    frame(t + dt);
    lines().forEach(l => seen.add(l));
  }
  assert.ok([...seen].some(l => l.includes('22件')));
  assert.deepEqual(cameras, []);
});

test('単独の撮影、手動の中断、離席や怪獣戦でも話と資料が片付く', () => {
  for (const kind of ['photo', 'finish', 'leave', 'battle', 'tour']) {
    const { d, frame, figures, reports, lines } = setup();
    d.startRoutine([1, 4], 0, now);
    const t = now + 14000;
    frame(t);
    if (kind === 'photo') d.receive({ seatId: 1, avatar: 'nukumo', kind: 'PHOTO' }, t);
    if (kind === 'finish') d.finish();
    if (kind === 'leave') figures.delete(1);
    if (kind === 'tour') figures.get(1).tourLine = '見本';
    if (kind === 'battle') assert.equal(d.participants(list, t, true), list);
    frame(t);
    assert.equal(d.active(), false);
    assert.deepEqual(lines(), []);
    assert.equal(reports[0].visible, false);
    assert.equal(frame(t + 20000).get(4).state, 'sit');
  }
});

test('自動の相談は撮影、通知、喧嘩、他の依頼中の人を選ばない', () => {
  for (const state of [{ shotTime: 0 }, { print: {} }, { notice: {} }, { anger: { visible: true } },
      { battling: true }, { root: { visible: false } }, { tourLine: '見本' }, { taskLine: '作業' }]) {
    const { d, figures } = setup();
    Object.assign(figures.get(1), state);
    assert.equal(d.startRoutine([1, 4], 0, now), false);
    assert.equal(d.active(), false);
  }
});
