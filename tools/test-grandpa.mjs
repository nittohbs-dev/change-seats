// node --test tools/test-grandpa.mjs （実際の間取りを使う。Three.js・サーバー不要）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { OfficeNav } from '../web/office-nav.js';
import {
  createGrandpaVisit, grandpaPose, grandpaReactions, grandpaRoute, grandpaStart, MURMUR_S, yieldToGrandpa,
} from '../web/office-grandpa.js';

const read = name => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const seats = read('office-seats.json'), chair = seats.seats.find(s => s.type === 'chair');
const nav = new OfficeNav(read('office-layout.json'), seats, { unitsPerMeter: (chair.z - chair.floor) / 0.45 });
const route = grandpaRoute(nav);
const slot = 30 * 60 * 1000, start = grandpaStart(Date.UTC(2026, 11, 17)), next = grandpaStart(start + slot);
const figures = n => new Map(seats.seats.slice(0, n).map(({ id, rot }) => [id, {
  since: start - 1, yaw: rot, pelvis: { rotation: { y: 0 } }, torso: { rotation: { x: 0 } },
}]));
const poses = nav.sitting(seats.seats);
const visitAt = t => ({ start, t, entry: route.entry });

test('30分枠ごとに異なる時刻を抽選し、全端末で同じ開始時刻を使う', () => {
  const offsets = new Set();
  for (let i = 0; i < 48; i++) {
    const edge = Math.floor(start / slot) * slot + i * slot;
    const at = grandpaStart(edge);
    assert.equal(at, grandpaStart(edge + slot - 1));
    assert.ok(at >= edge + slot / 4 && at < edge + 3 * slot / 4);
    offsets.add(at - edge);
  }
  assert.ok(offsets.size > 24);
});

test('東ロビーから入って机とラウンジを巡り、同じ開口部から出る。家具と壁に触れない', () => {
  assert.deepEqual(route.entry, nav.routes.find(r => r.activity === 'outside').points.at(-1));
  assert.equal(grandpaRoute({ routes: [] }), null);
  assert.equal(grandpaRoute({ routes: nav.routes, lineClear: () => false }), null);
  const pose = t => grandpaPose(nav, route, t);
  assert.equal(pose(-0.01), null);
  assert.equal(pose(2).speed, nav.upm * 0.43);
  let p = pose(0);
  assert.deepEqual([p.x, p.y], route.entry);
  assert.equal(p.opacity, 0);
  const stops = [], crossings = [];
  const dt = 0.05;
  for (let i = 1; i * dt < route.duration; i++) {
    const q = pose(i * dt);
    assert.ok(nav.clear(q.x, q.y, 1.5));
    assert.ok(q.speed >= 0 && q.speed <= nav.upm * 0.43);
    assert.ok(q.distance >= p.distance && q.distance - p.distance <= route.speed * dt + 1e-8);
    assert.ok(Math.hypot(q.x - p.x, q.y - p.y) <= route.speed * dt + 1e-8);
    if ((p.y < 19) !== (q.y < 19)) {
      assert.ok(q.x > 21.5 && q.x < 26);
      crossings.push(q.y < 19 ? 'in' : 'out');
    }
    if (p.speed > 0 && q.speed === 0) stops.push([q.x, q.y]);
    p = q;
  }
  assert.deepEqual(crossings, ['in', 'out']);
  assert.deepEqual(stops, [[10.25, -0.75], [-29.25, -0.75], [9.25, 3.25]]);
  assert.ok(Math.hypot(p.x - route.entry[0], p.y - route.entry[1]) < 0.01 && p.opacity < 0.02);
  assert.equal(pose(route.duration), null);
  assert.deepEqual(pose(15), grandpaPose(nav, grandpaRoute(nav), 15));
});

for (const count of [1, 24]) test(count + '人でも予告は順に重なり、同時に最大2人。動きの軽減時は声だけ', () => {
  const speakers = new Set(), lines = new Set();
  for (let i = 0; i < MURMUR_S * 10; i++) {
    const visit = visitAt(i / 10), members = figures(count);
    const voices = grandpaReactions(visit, members, poses, false);
    const reduced = figures(count);
    assert.deepEqual(grandpaReactions(visit, new Map([...reduced].reverse()), poses, true), voices);
    assert.deepEqual(reduced, figures(count));
    const heard = [...voices].filter(([, text]) => text);
    assert.ok(heard.length >= 1 && heard.length <= 2);
    if (i === 0) assert.equal(heard[0][1], 'あれ、鈴の音…');
    for (const [id, line] of heard) { speakers.add(id); lines.add(line); }
    if (i === 50) assert.ok([...members.values()].every(f => f.pelvis.rotation.y !== 0 && f.torso.rotation.x < 0));
  }
  assert.equal(speakers.size, Math.min(count, 4));
  assert.equal(lines.size, 4);
  assert.equal(grandpaReactions(visitAt(MURMUR_S), figures(count), poses, false), null);
});

test('外出中・会議中・撮影中・喧嘩中の分身には予告で割り込まない', () => {
  const members = figures(7), busy = new Map(poses);
  busy.set(1, { state: 'visit', activity: 'outside', hidden: true });
  busy.set(2, { state: 'walk', outing: 'return' });
  busy.set(3, { state: 'fight' });
  members.get(4).consulting = true;
  members.get(5).remoteShot = {};
  members.get(6).shotTime = 0;
  const voices = grandpaReactions(visitAt(4), members, busy, false);
  assert.deepEqual([...voices.keys()], [7]);
  assert.equal(voices.get(7).length > 0, true);
  for (let id = 1; id <= 6; id++) assert.equal(members.get(id).torso.rotation.x, 0);
});

test('正面からすれ違う分身が横に寄って戻る。壁や机に入らず通常の経路は変えない', () => {
  const f = { root: { position: {} } };
  const guest = { x: 0, y: 0, yaw: Math.PI / 2, speed: route.speed };
  for (let i = -40; i <= 40; i++) {
    const p = Object.freeze({ state: 'walk', x: -i / 4, y: 0, yaw: -Math.PI / 2 });
    f.root.position = { x: p.x, z: 0 };
    yieldToGrandpa(f, p, guest, nav, 1 / 30);
    const { x, z } = f.root.position;
    assert.ok(nav.clear(x, -z));
    assert.ok(Math.hypot(x, z) > 2.9);
    if (i === 40) assert.ok(Math.abs(z) < 0.1);
  }
  f.root.position = { x: 0, z: 0 };
  const blocked = { speed: nav.speed, upm: nav.upm, lineClear: () => false };
  yieldToGrandpa(f, { state: 'walk', x: 0, y: 0, yaw: -Math.PI / 2 }, guest, blocked, 1 / 30);
  assert.deepEqual(f.root.position, { x: 0, z: 0 });
});

const model = () => ({ root: { visible: false, position: { set() {} }, rotation: {} }, pose() {} });

test('無人時は読まず、予告後に姿を見せ、退場時に隠す。次回も同じモデルを使う', async () => {
  let loads = 0;
  const guest = model(), members = figures(1), enter = start + MURMUR_S * 1000;
  const visit = createGrandpaVisit(nav, async () => { loads++; return guest; });
  assert.equal(visit(start, new Map()), null);
  assert.equal(visit(start - 60000, members), null);
  assert.equal(loads, 0);
  visit(start - 10000, members);
  visit(start - 9000, members);
  await setImmediate();
  assert.equal(visit(start, members).pose, null);
  assert.equal(guest.root.visible, false);
  assert.deepEqual(visit(enter + 15000, members).pose, grandpaPose(nav, route, 15));
  assert.equal(guest.root.visible, true);
  assert.equal(visit(enter + Math.ceil(route.duration * 1000), members), null);
  assert.equal(guest.root.visible, false);
  assert.equal(visit(next, members).t, 0);
  assert.equal(loads, 1);
  assert.equal(visit(next + 10000, members, next + 9000), null);
  assert.equal(guest.root.visible, false);
});

test('読み込み失敗時は予告も見送り、次の来訪で再試行する', async t => {
  t.mock.method(console, 'warn', () => {});
  let loads = 0;
  const visit = createGrandpaVisit(nav, async () => {
    if (++loads === 1) throw Error('offline');
    return model();
  });
  const members = figures(1);
  visit(start - 10000, members);
  await setImmediate();
  assert.equal(visit(start, members), null);
  assert.equal(loads, 1);
  visit(next - 10000, members);
  await setImmediate();
  assert.equal(visit(next, members).start, next);
  assert.equal(loads, 2);
});
