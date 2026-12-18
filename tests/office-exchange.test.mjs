import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createExchange, exchangePair } from '../web/office-exchange.js';
import { OfficeNav, TURN_MS } from '../web/office-nav.js';
import { KOMOREBI_SEATS } from '../web/komorebi-layout.js';
import { addHimejiCeiling, underCeiling } from '../web/office-ceiling.js';

const read = file => JSON.parse(readFileSync(new URL('../web/' + file, import.meta.url)));
const himeji = read('office-seats.json');
const k = (himeji.seats[0].z - himeji.seats[0].floor) / .45;
const nav = new OfficeNav(read('office-layout.json'), himeji, { unitsPerMeter: k });
const models = seats => new Map(seats.map(s => [s.id, s]));
const start = 30000000 * TURN_MS;
const member = id => ({ id, since: start - 1, state: 'taken' });

function rooms(data) {
  const h = createExchange('himeji', nav, models(himeji.seats), k);
  const tree = createExchange('komorebi', null, models(KOMOREBI_SEATS), 1);
  h.setRoster(data);
  tree.setRoster(data);
  return { h, tree };
}

const blockMs = 4 * TURN_MS;
const schedule = (data, t = start) => [0, 1, 2, 3].map(i => exchangePair(data, t + i * TURN_MS));
const visit = (data, office) => schedule(data).find(pair => pair?.office === office);

test('両室に出勤者がいるときだけ訪問する。満席でも訪問でき、途中参加は次の交流から', () => {
  const seats = [member(1), ...KOMOREBI_SEATS.map(s => member(s.id))];
  const t = visit({ seats }, 'komorebi').start;
  assert.equal(exchangePair({ seats: [member(1), { ...member(101), state: 'free' }] }, t), null);
  assert.equal(exchangePair({ seats: [member(25), member(101)] }, t), null);
  assert.equal(exchangePair({ seats: [{ ...member(1), crowned: true }, member(101)] }, t), null);
  assert.equal(exchangePair({ seats, kaiju: t - 10000 }, t), null);
  const newcomer = { seats: [member(1), { ...member(108), since: t + 1 }] };
  assert.equal(exchangePair(newcomer, t + 25000), null);
  assert.ok(schedule(newcomer, start + blockMs).some(Boolean));
});

test('交流の分と行き先はランダムで、両室・別端末では同じ。休みの分は訪問しない', () => {
  const data = { seats: [member(5), member(20), member(101), member(124)] };
  const reversed = { seats: [...data.seats].reverse() };
  const { h, tree } = rooms(data);
  const patterns = new Set();
  for (let i = 0; i < 48; i++) {
    const t = start + blockMs * i;
    const plan = schedule(data, t);
    const destinations = plan.map(pair => pair?.office ?? '-');
    patterns.add(destinations.join(','));
    assert.deepEqual(destinations.sort(), ['-', '-', 'himeji', 'komorebi']);
    for (const [j, pair] of plan.entries()) {
      const now = t + j * TURN_MS;
      assert.deepEqual(exchangePair(reversed, now + TURN_MS - 1), pair);
      if (!pair) {
        assert.equal(h.frame(now + 25000), null);
        assert.equal(tree.frame(now + 25000), null);
      }
    }
  }
  assert.ok(patterns.size > 6);
});

test('人数が違う両室でも、各方向で全員と一巡してから組み合わせの順を引き直す', () => {
  for (const [a, b] of [[1, 24], [3, 4], [6, 6], [24, 7]]) {
    const seats = [...Array.from({ length: a }, (_, i) => member(1 + i)),
      ...Array.from({ length: b }, (_, i) => member(101 + i))];
    const span = a * b * blockMs;
    const first = Math.ceil(start / span) * span;
    const orders = [first, first + span].map(t => {
      const pairs = [];
      for (let i = 0; i < a * b; i++) pairs.push(...schedule({ seats }, t + i * blockMs).filter(Boolean));
      const key = pair => pair.guest.id + '>' + pair.host.id;
      assert.equal(new Set(pairs.map(key)).size, a * b * 2);
      return pairs.filter(pair => pair.office === 'komorebi').map(key);
    });
    assert.notDeepEqual(orders[0], orders[1]);
  }
});

test('どちらへの往復でも分身を二重表示せず、自席データを変えない', () => {
  const data = { seats: [member(5), member(124)] };
  const original = structuredClone(data);
  const { h, tree } = rooms(data);
  for (const [office, from, to] of [['komorebi', h, tree], ['himeji', tree, h]]) {
    const t = visit(data, office).start;
    assert.equal(from.frame(t).pose, null);
    assert.equal(to.frame(t).pose, null);
    let walked = 0;
    for (let dt = 0; dt < TURN_MS; dt += 100) {
      const a = from.frame(t + dt), b = to.frame(t + dt);
      assert.equal(!!a.pose?.hidden, !!b.visitor);
      assert.equal(a.localId, b.guest.id);
      assert.equal(a.visitor, null);
      assert.notEqual(a.localId, b.localId);
      for (const p of [a.pose, b.pose, b.visitor]) {
        if (p && !p.hidden) assert.ok([p.x, p.y, p.yaw, p.phase].every(Number.isFinite));
        if (p?.state === 'walk') walked++;
      }
    }
    assert.ok(walked > 15);
    assert.equal(from.frame(t + TURN_MS - 1).pose, null);
    assert.equal(to.frame(t + TURN_MS - 1).pose, null);
  }
  assert.deepEqual(data, original);
});

test('向かい合った2人が交互に会話し、別端末でも同じ発言になる。途中退席で会話を終了する', () => {
  const data = { seats: [member(20), member(108)] };
  for (const [office, name] of [['komorebi', 'tree'], ['himeji', 'h']]) {
    const view = rooms(data)[name];
    const remote = rooms({ seats: data.seats.map(s => ({ ...s, state: 'mine' })) })[name];
    const t = visit(data, office).start;
    for (const [i, sec] of [22, 27, 31, 36].entries()) {
      const now = t + sec * 1000;
      const { visitor, pose } = view.frame(now);
      assert.equal(visitor.line, remote.frame(now).visitor.line);
      assert.equal(pose.line, remote.frame(now).pose.line);
      assert.equal(!!visitor.line, i % 2 === 0);
      assert.equal(!!pose.line, i % 2 !== 0);
      assert.ok(Math.cos(visitor.yaw - pose.yaw) < -.99);
      assert.ok(Math.sin(visitor.yaw) * (pose.x - visitor.x) > 0);
    }
    view.setRoster({ seats: [member(108)] });
    assert.equal(view.frame(t + 37000), null);
  }
});

test('姫路もこもれびと同じ高さ3.4mまで天井を表示し、上や壁の外からは見通せる', () => {
  assert.equal(underCeiling({ x: 0, y: 9.2, z: 0 }, k), true);
  assert.equal(underCeiling({ x: 8, y: 9.2, z: -29 }, k), true);
  assert.equal(underCeiling({ x: 8, y: 9.2, z: -41 }, k), true);
  assert.equal(underCeiling({ x: 8, y: 9.2, z: -42 }, k), false);
  assert.equal(underCeiling({ x: 0, y: 15, z: 0 }, k), true);
  assert.equal(underCeiling({ x: 0, y: 3.39 * k, z: 0 }, k), true);
  assert.equal(underCeiling({ x: 0, y: 3.4 * k, z: 0 }, k), false);
  assert.equal(underCeiling({ x: 0, y: 4, z: 51 }, k), false);
  assert.equal(underCeiling({ x: -62, y: 9, z: 1 }, k), false);
});

const dir = process.env.SEAT_IG_THREE_DIR || join(import.meta.dirname, '../tools/node_modules/three');
const three = join(dir, existsSync(join(dir, 'three.module.js')) ? 'three.module.js' : 'build/three.module.js');
test('姫路の壁は天井に接する部分だけが伸び、俯瞰で元に戻る', {
  skip: !process.env.SEAT_IG_THREE_DIR && !existsSync(three),
}, async () => {
  const THREE = await import(pathToFileURL(three));
  const scene = new THREE.Scene(), model = new THREE.Group();
  const original = new THREE.BufferGeometry();
  // 実際のGLBと同様に、床・開口部・天端を正規化した整数と模型の変換で表す。
  original.setAttribute('position', new THREE.Int16BufferAttribute([
    0, -32767, 0, 0, 22000, 0, 0, 32767, 0,
  ], 3, true));
  const wall = new THREE.Mesh(original);
  wall.name = 'mat_wall_34';
  wall.scale.y = 7.175;
  wall.position.y = wall.scale.y - 3;
  model.position.y = 3;
  model.add(wall);
  scene.add(model);
  scene.updateMatrixWorld(true);
  const cutaway = addHimejiCeiling(THREE, scene, model, [], k);
  const ceiling = scene.getObjectByName('himeji-ceiling');
  const view = y => cutaway({ position: { x: 0, y, z: 0 } });
  const height = i => new THREE.Vector3().fromBufferAttribute(wall.geometry.attributes.position, i)
    .applyMatrix4(wall.matrixWorld).y;
  const opening = height(1);
  view(3 * k);
  assert.ok(ceiling.visible);
  assert.ok(Math.abs(height(2) - 3.4 * k) < 1e-5);
  assert.ok(Math.abs(height(1) - opening) < 1e-5);
  assert.ok(Math.abs(height(0)) < 1e-5);
  view(4 * k);
  assert.equal(ceiling.visible, false);
  assert.equal(wall.geometry, original);
  assert.ok(Math.abs(height(2) - 14.35) < 1e-5);
});
