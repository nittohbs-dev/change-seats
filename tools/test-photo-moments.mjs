// node --test tools/test-photo-moments.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIGHT_PHASES, OfficeNav, TURN_MS } from '../web/office-nav.js';
import { createRoutine } from '../web/office-routine.js';
import { photoMoments } from '../web/office-photo-moments.js';
import { photoPlan } from '../web/office-photo-places.js';

test('重複時は同じ投稿枠でも撮影場所を変え、一人でも別の場所から撮り直せる', () => {
  for (const count of [1, 8]) {
    for (let hour = 9; hour <= 17; hour++) {
      const now = Date.UTC(2026, 11, 17, hour - 9);
      const plans = [0, 1, 2, 3].map(n => photoPlan(now, count, n));
      assert.deepEqual(plans[0], photoPlan(now, count));
      assert.equal(new Set(plans.map(p => p.place.id)).size, 4);
      if (count === 1) assert.ok(plans.every(p => p.style === 'place'));
      else assert.notEqual(plans[0].style, plans[1].style);
    }
  }
});

const read = name => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const seats = read('office-seats.json');
const chair = seats.seats.find(s => s.type === 'chair');
const nav = new OfficeNav(read('office-layout.json'), seats, { unitsPerMeter: (chair.z - chair.floor) / 0.45 });
const roster = n => seats.seats.slice(0, n).map(({ id }) => ({ id, since: 0 }));
const nowMs = Date.parse('2026-12-16T23:55:00Z');
const options = { seatId: 1, fromMs: nowMs - 3600000, nowMs };

test('同じ席と時刻の通常画面で再現できる動きだけを採用し、古い時刻や相談のターンを除く', () => {
  const list = roster(24);
  const all = photoMoments(nav, list, { ...options, fromMs: 0 });
  assert.ok(all.length <= 12);
  assert.equal(all[0].kind, 'fight');
  assert.ok(all.some(m => m.kind === 'group'));
  assert.ok(all.some(m => m.kind === 'visit'));
  assert.equal(all.at(-1).kind, 'desk');
  assert.deepEqual(all.at(-1).poses, nav.sitting(list));
  const routine = createRoutine(new Map(list.map(p => [p.id, {}])), null);
  const times = new Set();
  for (const { at, kind, poses, pair } of all.slice(0, -1)) {
    assert.ok(at >= options.fromMs && at <= nowMs);
    assert.ok(!times.has(at));
    times.add(at);
    assert.notEqual(Math.floor(at / TURN_MS) % 4, 0);
    const team = routine.prepare(list, at, false, false);
    assert.deepEqual(poses, nav.poses(at, team));
    assert.notEqual(poses.get(1).state, 'fight');
    assert.ok(!poses.get(1).hidden);
    if (kind === 'fight') {
      const [a, b] = pair;
      assert.ok(!pair.includes(1));
      assert.equal(poses.get(a).partner, b);
      assert.equal(poses.get(b).partner, a);
      assert.equal(poses.get(a).role, 'win');
      assert.equal(poses.get(b).role, 'lose');
    } else assert.deepEqual(pair, []);
  }
});

test('3人の時も実際の押し合いと転倒直前を優先。席の並び順や呼び出し回数では変わらない', () => {
  const list = roster(3);
  const all = photoMoments(nav, list, options);
  assert.deepEqual(photoMoments(nav, list.toReversed(), options), all);
  const frames = all.filter(m => m.kind === 'fight').map(m => m.poses.get(2).t);
  assert.ok(frames.some(t => t >= FIGHT_PHASES.grip && t < FIGHT_PHASES.throw));
  assert.ok(frames.some(t => t > FIGHT_PHASES.throw && t < FIGHT_PHASES.down));
  const next = photoMoments(nav, list, { ...options, nowMs: nowMs + TURN_MS });
  assert.notDeepEqual(next.filter(m => m.kind !== 'desk').map(m => m.at), all.slice(0, -1).map(m => m.at));
});

test('2人でも別室での遊びや昼寝を拾い、撮影者本人を喧嘩の相手にはしない', () => {
  const all = photoMoments(nav, roster(2), options);
  assert.ok(all.every(m => m.kind === 'visit' || m.kind === 'desk'));
  const activities = all.slice(0, -1).map(m => m.poses.get(2).activity);
  assert.ok(activities.includes('play') && activities.includes('nap'));
  assert.ok(!activities.includes('outside'));
});

test('観測開始前の割り当て、相談や途中出勤を無理に再現しない。無人なら撮らない', () => {
  const list = roster(8);
  const desk = [{ at: nowMs, poses: nav.sitting(list), kind: 'desk', pair: [] }];
  assert.deepEqual(photoMoments(nav, list, { ...options, fromMs: nowMs }), desk);
  assert.deepEqual(photoMoments(nav, list, { ...options, fromMs: nowMs - 18000 }), desk);
  list[3].since = nowMs - 18000;
  assert.deepEqual(photoMoments(nav, list, options), desk);
  const meeting = Math.floor(nowMs / (4 * TURN_MS)) * 4 * TURN_MS;
  assert.deepEqual(photoMoments(nav, roster(8), { seatId: 1, fromMs: meeting, nowMs: meeting + TURN_MS - 1 })
    .map(m => m.kind), ['desk']);
  assert.deepEqual(photoMoments(nav, [], options), []);
  assert.deepEqual(photoMoments(nav, roster(1), options).map(m => m.kind), ['desk']);
});
