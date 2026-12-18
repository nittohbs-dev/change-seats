import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createExchangePaths } from '../web/office-exchange-paths.js';
import { OfficeNav } from '../web/office-nav.js';
import { DESK_X, DESK_Z, KOMOREBI_SEATS, TREE_ANGLES, TREE_Z } from '../web/komorebi-layout.js';

const read = name => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const data = read('office-seats.json');
const scale = (data.seats[0].z - data.seats[0].floor) / .45;
const nav = new OfficeNav(read('office-layout.json'), data, { unitsPerMeter: scale });
const remoteSeats = new Map(KOMOREBI_SEATS.map(s => [s.id, s]));
const himeji = createExchangePaths('himeji', nav, nav.seats);
const komorebi = createExchangePaths('komorebi', null, remoteSeats);

// 曲がり角の間も1cm間隔で調べる。往路を逆にたどる帰路もこれで検査できる。
function* samples(path, unit) {
  yield path[0];
  for (let i = 1; i < path.length; i++) {
    const [x, y] = path[i - 1], dx = path[i][0] - x, dy = path[i][1] - y;
    const n = Math.ceil(Math.hypot(dx, dy) / (.01 * unit));
    assert.ok(n > 0 && Number.isFinite(n), '長さゼロまたは不正な区間');
    for (let j = 1; j <= n; j++) yield [x + dx * j/n, y + dy * j/n];
  }
}

for (const [name, routes, seats, unit] of [['姫路', himeji, nav.seats, scale], ['こもれび', komorebi, remoteSeats, 1]]) {
  test(name + 'のどの席からも同じ入口と会話場所へ行き、カメラは2人の中央を向く', () => {
    const { exit, welcome, enter, focus } = routes;
    const guest = enter.at(-1), host = welcome(seats.keys().next().value).at(-1);
    const gap = Math.hypot(host[0] - guest[0], host[1] - guest[1]) / unit;
    assert.ok(Math.abs(gap - 1.3) < .03);
    assert.equal(focus.target[0], (host[0] + guest[0]) / 2);
    assert.equal(focus.target[2], -(host[1] + guest[1]) / 2);
    for (const [id, s] of seats) {
      for (const fn of [exit, welcome]) {
        const path = fn(id);
        assert.equal(fn(id), path);
        assert.deepEqual(path[0], [s.x, s.y]);
        assert.deepEqual(path.at(-1), fn === exit ? enter[0] : host);
      }
    }
    assert.equal(exit(-1), null);
    assert.equal(welcome(-1), null);
  });
}

test('姫路は東ロビーの外出地点まで、自席を除く全家具と壁を避ける', () => {
  assert.deepEqual(himeji.enter[0], nav.routes.find(r => r.activity === 'outside').points.at(-1));
  function check(path, seat) {
    const items = nav.items.filter(r => !seat || seat.x < r.x0 || seat.x > r.x1 || seat.y < r.y0 || seat.y > r.y1);
    for (const [x, y] of samples(path, scale)) {
      const hit = items.find(r => {
        const dx = Math.max(r.x0 - x, x - r.x1, 0), dy = Math.max(r.y0 - y, y - r.y1, 0);
        return dx*dx + dy*dy < .99 ** 2;
      });
      if (hit) assert.fail([seat?.id, x, y, hit.kind].join(' '));
    }
  }
  check(himeji.enter);
  for (const [id, s] of nav.seats) {
    check(himeji.exit(id), s);
    check(himeji.welcome(id), s);
  }
});

test('こもれびは天板の隙間を通り、丸椅子・机・窓際の仕切り・ブースを避ける', () => {
  const radius = .16;  // 姫路の歩行判定半径1単位は約16cm
  function check(path, id) {
    for (const [x, y] of samples(path, 1)) {
      const z = -y, ax = Math.abs(x);
      function box(u, v, w, d) {
        const distance = Math.hypot(Math.max(Math.abs(u) - w/2, 0), Math.max(Math.abs(v) - d/2, 0));
        if (distance < radius) assert.fail([id, x, z, w, d].join(' '));
      }
      // komorebi-tree.js の各テーブル・来客椅子のローカル座標に戻す。
      for (const a of TREE_ANGLES) {
        const u = x * Math.cos(a) - (z - TREE_Z) * Math.sin(a);
        const v = x * Math.sin(a) + (z - TREE_Z) * Math.cos(a);
        box(u, v - .917, .766, .16);
        box(u, v - 1.987, .921, .838);
        assert.ok(Math.hypot(u, v - 2.707) > .296 + radius);
      }
      for (const s of remoteSeats.values()) {
        if (s.id !== id && s.group !== 'tree') assert.ok(Math.hypot(x - s.x, y - s.y) > .38 + radius);
      }
      box(ax - DESK_X, z - DESK_Z, 1.5, 4.59);
      box(ax - 5.355, z + 5.45, 3.36, .67);
      for (const split of [3.685, 5.355, 7.025]) box(ax - split, z + 5.36, .085, 1.196);
      box(x + 8.25, z + .45, .68, 5.367);
      box(ax - 5.77, z - 4.65, 4.76, 2.53);
    }
  }
  check(komorebi.enter);
  for (const id of remoteSeats.keys()) {
    check(komorebi.exit(id), id);
    check(komorebi.welcome(id), id);
  }
});
