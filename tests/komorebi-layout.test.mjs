import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DESK_X, KOMOREBI_SEATS as seats, TREE_Z } from '../web/komorebi-layout.js';

test('こもれびの作業席は姫路の席と重複せず、隣の分身と十分な間隔を取る', () => {
  const himeji = JSON.parse(readFileSync(new URL('../web/office-seats.json', import.meta.url), 'utf8'));
  const ids = new Set(himeji.seats.map(s => s.id));
  assert.equal(seats.length, 24);
  for (const [i, seat] of seats.entries()) {
    assert.ok(!ids.has(seat.id), '重複した席番号 ' + seat.id);
    ids.add(seat.id);
    assert.equal(seat.z - seat.floor, .45);
    for (const prev of seats.slice(0, i)) {
      assert.ok(Math.hypot(prev.x - seat.x, prev.y - seat.y) > .85, prev.id + ' と ' + seat.id);
    }
  }
});

test('柱を背にした8席、向かい合う12席、窓向き4席の正面にそれぞれの天板がある', () => {
  const count = { tree: 0, desk: 0, window: 0 };
  for (const { x, y, rot, group } of seats) {
    // 分身の正面50cmにノートPCの中心が来る。既存の席データではYが北を向く。
    const px = x + .5 * Math.sin(rot), pz = -y + .5 * Math.cos(rot);
    if (group === 'tree') {
      const r = Math.hypot(px, pz - TREE_Z);
      assert.ok(r > 1.57 && r < 2.40);
    } else if (group === 'desk') {
      assert.ok(Math.abs(Math.abs(px) - DESK_X) < .75 && pz > -2.85 && pz < 1.73);
    } else {
      assert.ok(pz > -5.78 && pz < -5.11 && Math.abs(px) > 3.68 && Math.abs(px) < 7.03);
    }
    count[group]++;
  }
  assert.deepEqual(count, { tree: 8, desk: 12, window: 4 });
});
