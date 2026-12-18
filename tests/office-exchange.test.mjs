import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createExchange, exchangePair } from '../web/office-exchange.js';
import { OfficeNav, TURN_MS } from '../web/office-nav.js';
import { KOMOREBI_SEATS } from '../web/komorebi-layout.js';
import { underCeiling } from '../web/office-ceiling.js';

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

test('両方のオフィスに出勤者が揃った次の分から訪問を始める。訪問先の空席は不要', () => {
  const seats = [member(1), ...KOMOREBI_SEATS.map(s => member(s.id))];
  assert.equal(exchangePair({ seats: [member(1), { ...member(101), state: 'free' }] }, start), null);
  assert.equal(exchangePair({ seats: [member(25), member(101)] }, start), null);
  assert.equal(exchangePair({ seats, kaiju: start - 10000 }, start), null);
  const newcomer = { seats: [member(1), { ...member(108), since: start + 1 }] };
  assert.equal(exchangePair(newcomer, start + 25000), null);
  assert.ok(exchangePair(newcomer, start + TURN_MS));
  const hosts = new Set();
  for (let i = 0; i < 24; i++) {
    const now = start + TURN_MS * (2 * i + 1);
    const pair = exchangePair({ seats }, now);
    assert.equal(pair.host.id, 1);
    assert.deepEqual(exchangePair({ seats: [...seats].reverse() }, now), pair);
    hosts.add(pair.guest.id);
  }
  assert.equal(hosts.size, 24);
});

test('両室の人数が違う場合も、訪問者ごとに全員と交流する', () => {
  for (const [a, b] of [[1, 2], [3, 4], [6, 6], [24, 7]]) {
    const seats = [...Array.from({ length: a }, (_, i) => member(1 + i)),
      ...Array.from({ length: b }, (_, i) => member(101 + i))];
    const pairs = new Set();
    for (let i = 0; i < a * b * 2; i++) {
      const { guest, host } = exchangePair({ seats }, start + TURN_MS * i);
      pairs.add(guest.id + '>' + host.id);
    }
    assert.equal(pairs.size, a * b * 2);
  }
});

test('往復で分身を二重表示しない。自席データを変えず、1分ごとに逆のオフィスへ向かう', () => {
  const data = { seats: [member(5), member(124)] };
  const original = structuredClone(data);
  const { h, tree } = rooms(data);
  for (const [i, from, to] of [[0, h, tree], [1, tree, h]]) {
    const t = start + i * TURN_MS;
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
  for (const [index, name] of ['tree', 'h'].entries()) {
    const view = rooms(data)[name];
    const remote = rooms({ seats: data.seats.map(s => ({ ...s, state: 'mine' })) })[name];
    const t = start + TURN_MS * index;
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

test('姫路の天井はフロア内の目線だけに表示し、上や壁の外からは見通せる', () => {
  assert.equal(underCeiling({ x: 0, y: 9.2, z: 0 }), true);
  assert.equal(underCeiling({ x: 8, y: 9.2, z: -29 }), true);
  assert.equal(underCeiling({ x: 0, y: 15, z: 0 }), false);
  assert.equal(underCeiling({ x: 0, y: 4, z: 51 }), false);
  assert.equal(underCeiling({ x: -62, y: 9, z: 1 }), false);
});
