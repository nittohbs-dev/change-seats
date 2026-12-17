// node --test tools/test-photo-places.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OfficeNav } from '../web/office-nav.js';
import { PHOTO_PLACES, photoPlan } from '../web/office-photo-places.js';

const read = file => JSON.parse(readFileSync(new URL('../web/' + file, import.meta.url), 'utf8'));
const data = read('office-seats.json');
const chair = data.seats.find(s => s.type === 'chair');
const k = (chair.z - chair.floor) / 0.45;
const nav = new OfficeNav(read('office-layout.json'), data, { unitsPerMeter: k });

test('1人のときは日本時間の9時から17時、正午だけの運用でも9回で全ての場所を巡る', () => {
  const start = Date.parse('2026-12-17T09:00:00+09:00');
  for (const [from, interval] of [[0, 1], [3, 24]]) {
    const places = new Set();
    for (let i = 0; i < 9; i++) {
      const now = start + (from + i * interval) * 3600000;
      const plan = photoPlan(now, 1);
      assert.equal(plan.style, 'place');
      assert.deepEqual(photoPlan(now + 13 * 60000, 1), plan);
      places.add(plan.place.id);
    }
    assert.equal(places.size, 9);
  }
});

test('複数出勤時の撮影はグループ・別室・出来事・広い構図を日替わりで織り交ぜる', () => {
  const start = Date.parse('2026-12-17T09:00:00+09:00');
  for (let d = 0; d < 7; d++) {
    const styles = Array.from({ length: 9 }, (_, i) => photoPlan(start + (24 * d + i) * 3600000, 5).style);
    assert.deepEqual(new Set(styles), new Set(['visit', 'place', 'group', 'fight']));
    assert.ok(styles.filter(s => s === 'place').length <= 2);
    assert.ok(styles.filter(s => s === 'fight').length <= 2);
  }
});

test('オフィスの各所を別の立ち位置から撮影する', () => {
  const ids = new Set(PHOTO_PLACES.map(p => p.id));
  assert.equal(ids.size, PHOTO_PLACES.length);
  for (const id of ['city', 'cubes', 'meeting', 'nap', 'aisle', 'entry', 'lounge', 'arch', 'window']) assert.ok(ids.has(id));
  assert.equal(new Set(PHOTO_PLACES.map(p => p.position.join(','))).size, PHOTO_PLACES.length);
});

for (const { id, position, target, fov } of PHOTO_PLACES) {
  test(id + ' は分身の通れる床から立ち姿の目線で撮影できる', () => {
    assert.equal(position.length, 3);
    assert.equal(target.length, 3);
    assert.ok([...position, ...target, fov].every(Number.isFinite));
    const [x, height, z] = position;
    const [i, j] = nav.cellOf(x, -z);
    assert.ok(nav.clear(x, -z) && nav.reach[j * nav.nx + i]);
    assert.ok(data.seats.every(s => Math.hypot(s.x - x, s.y + z) > 0.6 * k));
    assert.ok(height / k >= 1.4 && height / k <= 1.7);
    assert.ok(Math.hypot(target[0] - x, target[2] - z) >= k);
    assert.ok(fov > 0 && fov < 90);
  });
}
