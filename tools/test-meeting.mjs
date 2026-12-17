// node --test tools/test-meeting.mjs （サーバー・Three.js 不要）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { OfficeNav, TELECUBES, telecubePose } from '../web/office-nav.js';
import { createMeeting } from '../web/office-meeting.js';

const read = name => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const layout = read('office-layout.json'), seats = read('office-seats.json');
const chair = seats.seats.find(s => s.type === 'chair');
const k = (chair.z - chair.floor) / 0.45;
const nav = new OfficeNav(layout, seats, { unitsPerMeter: k });

// 同じ席から同じ入口までの A* 探索を組み合わせの数だけ繰り返さない。
const routes = new Map(), route = nav.route.bind(nav);
nav.route = (start, end) => {
  const key = JSON.stringify([start, end]);
  if (!routes.has(key)) routes.set(key, route(start, end));
  return routes.get(key);
};

function position(p) {
  if (p.activity === 'telecube') return telecubePose(p);
  if (p.activity !== 'meeting') return p;
  // visitPose の椅子への移動も含めて、会議の間に2人が重ならないことを調べる。
  const a = Math.min(1, Math.max(0, (Math.min(p.t, p.duration - p.t) - 0.25) / 0.85));
  const sit = a * a * (3 - 2 * a);
  return { x: p.x + (p.seat[0] - p.x) * sit, y: p.y + (p.seat[1] - p.y) * sit };
}

for (const room of [0, 1, 2]) {
  const name = room ? 'テレキューブ' + room : '会議室';
  test(name + 'に全席のどの2人も移動・対面して相談・退室・帰席できる', () => {
    for (const a of nav.seats.keys()) for (const b of nav.seats.keys()) {
      if (a === b) continue;
      const m = createMeeting(nav, a, b, k, room);
      assert.ok(m && m.duration >= 20 && m.duration <= 32 && m.leave - m.arrive >= 8);
      const middle = (m.arrive + m.leave) / 2;
      const p = m.pose(a, middle), q = m.pose(b, middle);
      assert.equal(p.state, 'visit');
      assert.equal(p.activity, room ? 'telecube' : 'meeting');
      assert.equal(q.activity, p.activity);
      assert.equal(p.yaw, 0);
      assert.equal(q.yaw, Math.PI);
      assert.equal(p.seat[0], m.center.x);
      assert.equal(q.seat[0], m.center.x);
      assert.ok(p.seat[1] > m.center.y && q.seat[1] < m.center.y);
      assert.ok(m.center.height > p.seat[2]);
      for (const id of [a, b]) {
        assert.equal(m.pose(id, 0).state, 'sit');
        assert.deepEqual(m.pose(id, m.duration), m.pose(id, 0));
        assert.deepEqual(m.pose(id, 60), m.pose(id, 0));
      }
      for (let t = 0; t < m.duration; t += 0.1) {
        const x = position(m.pose(a, t)), y = position(m.pose(b, t));
        const d = (x.x - y.x) ** 2 + (x.y - y.y) ** 2;
        assert.ok(d > 2.6 ** 2, '2人の位置が重複 ' + a + ',' + b + ' @' + t);
      }
      assert.deepEqual(m.pose(a, middle), p); // 再生位置を戻しても同じ姿になる
    }
  });

  test(name + 'への往復は自席を離れる部分以外、壁・家具を通過しない', () => {
    for (const [id, seat] of nav.seats) {
      const [x, y] = nav.stands.get(id);
      const edge = Math.hypot(seat.x - x, seat.y - y);
      const other = id === 1 ? 2 : 1;
      for (const pair of [[id, other], [other, id]]) {
        const m = createMeeting(nav, ...pair, k, room);
        for (let t = 0; t < m.duration; t += 0.05) {
          const p = m.pose(id, t);
          if (p.state !== 'walk') continue;
          if (Math.hypot(seat.x - p.x, seat.y - p.y) + Math.hypot(x - p.x, y - p.y) <= edge + 0.01) continue;
          assert.ok(nav.clear(p.x, p.y, 0.8));
        }
      }
    }
  });
}

test('一般席全24席の担当者が単独・ペアでL字デスクの前に立ち、重ならずに報告して自席に戻る', () => {
  const desk = seats.seats.find(s => s.reserved);
  const ids = seats.seats.filter(s => !s.reserved).map(s => s.id);
  for (const a of ids) for (const b of [undefined, ...ids]) {
    if (a === b) continue;
    const m = createMeeting(nav, a, b, k, 0, null, false, desk);
    for (const id of b ? [a, b] : [a]) {
      const p = m.pose(id, m.arrive + 1);
      assert.equal(p.activity, 'report');
      assert.ok(!p.seat && nav.clear(p.x, p.y, 1));
      assert.equal(p.yaw, Math.atan2(desk.x - p.x, p.y - desk.y));
      assert.ok(p.x > layout.anchors.desk1[2] && p.x < -37 && Math.abs(p.y - desk.y) < 4);
      assert.deepEqual(m.pose(id, m.duration), m.pose(id, 0));
    }
    if (b) for (let t = 0; t < m.duration; t += 0.05) {
      const p = m.pose(a, t), q = m.pose(b, t);
      assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 2.6, a + ',' + b + ' @' + t);
    }
  }
});

test('既存の散歩・別室訪問から通路に合流して帰りは自席へ。通常訪問者は隣の席へ', () => {
  const walk = { x: -2, y: 2, yaw: 0, state: 'walk', t: 0, phase: 0 };
  const cube = TELECUBES[0];
  const visit = { x: cube.entry[0], y: cube.entry[1], yaw: 0, state: 'visit', activity: 'telecube',
    t: 5, duration: 12, seat: [34.8, 16.8, 3.01], phase: 0 };
  const initial = new Map([[1, walk], [4, visit]]);
  const m = createMeeting(nav, 1, 4, k, 0, initial);
  assert.equal(m.pose(1, 0), walk);
  assert.equal(m.pose(4, 0), visit);
  const next = m.pose(1, 0.01);
  assert.ok(Math.hypot(next.x - walk.x, next.y - walk.y) < 0.2);
  assert.deepEqual(position(m.pose(4, 0.01)).x.toFixed(2), '34.80');
  assert.equal(m.pose(4, m.duration).x, nav.seats.get(4).x);
  const usual = nav.routes.find(r => r.activity === 'meeting' && r.seat);
  assert.notEqual(m.pose(2, m.arrive, usual).seat[0], usual.seat[0]);
  assert.equal(m.pose(2, m.arrive, walk), walk);
});

test('出勤者不足・存在しない席と部屋・通路の閉鎖時は通常動作を継続できる', () => {
  assert.equal(createMeeting(nav, 1, 1, k), null);
  assert.equal(createMeeting(nav, 1, 999, k), null);
  assert.equal(createMeeting(nav, 1, 2, k, 999), null);
  const blocked = Object.create(nav);
  blocked.route = () => null;
  assert.equal(createMeeting(blocked, 1, 2, k), null);
});

test('テレビ前の2席へ全席から往復。机を横切らず両側の通路を歩く。単独でも着席できる', () => {
  for (const a of nav.seats.keys()) for (const b of [undefined, ...nav.seats.keys()]) {
    if (a === b) continue;
    const m = createMeeting(nav, a, b, k, 0, null, true);
    assert.ok(m.arrive <= 16.1 && m.duration < 58);
    assert.ok(Math.abs(m.leave - m.arrive - 24) < 0.01);
    for (const id of b ? [a, b] : [a]) {
      const p = m.pose(id, m.arrive + 2);
      assert.equal(p.activity, 'meeting');
      assert.deepEqual(p.seat, id === a ? [-5.8, 36.9, 2.58] : [-5.8, 21.2, 2.58]);
      assert.equal(p.tvSide, id === a ? -1 : 1);
      assert.equal(p.tvSolo, !b);
      assert.equal(p.aisle, 0);
      assert.deepEqual(m.pose(id, m.duration), m.pose(id, 0));
    }
    let out = false, back = false;
    for (let t = 0; t < m.duration; t += 0.1) {
      const p = m.pose(a, t), q = b && m.pose(b, t);
      if (q) {
        const x = position(p), y = position(q);
        assert.ok(Math.hypot(x.x - y.x, x.y - y.y) > 2.6);
      }
      for (const move of q ? [p, q] : [p]) {
        if (move.state !== 'walk' || move.x < -9.5 || move.x > 14.8 || move.y <= 18 || move.y >= 41) continue;
        assert.equal(move.aisle, 1);
        assert.ok(move.y < 22 || move.y > 36);
        assert.equal(move.tvSide, move.y < 22 ? 1 : -1);
        if (t < m.arrive) out = true;
        if (t > m.leave) back = true;
      }
    }
    assert.ok(out && back);
  }
  assert.equal(createMeeting(nav, 1, 2, k, 1, null, true), null);
});
