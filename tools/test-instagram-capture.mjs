// node --test tools/test-instagram-capture.mjs
// WindowsでSEAT_IG_THREE_DIRを設定するとEdgeによる実際のオフライン撮影も行う。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KOMOREBI_SEATS } from '../web/komorebi-layout.js';
import { composeOfficePhoto } from '../web/komorebi-photo.js';

const subject = { seatId: 1, avatar: 'nukumo', costume: 'none' };
const config = { seatId: 1, avatar: 'nukumo', workers: [subject] };
const render = request => spawnSync(process.execPath, [join(import.meta.dirname, 'instagram-capture.mjs')], {
  input: JSON.stringify(request), windowsHide: true, timeout: 65000, maxBuffer: 3 * 1024 * 1024,
});

test('無人・担当不一致・座席重複・未登録のキャラや服・大きすぎる入力では画像を作らない', () => {
  for (const change of [
    { workers: [] }, { seatId: 2 }, { avatar: 'ren' }, { workers: [subject, subject] },
    { workers: [{ ...subject, avatar: 'invalid' }] }, { workers: [{ ...subject, costume: 'invalid' }] },
    { workers: [{ ...subject, seatId: 25 }], seatId: 25 }, { name: 'a'.repeat(8200) },
    { workers: [subject, { ...subject, seatId: 100 }] },
    { workers: [subject, { ...subject, seatId: 125 }] },
    { workers: [subject, { ...subject, seatId: 101 }, { ...subject, seatId: 101 }] },
    { nowMs: 1 }, { fromMs: 100 }, { fromMs: 2, nowMs: 1 },
    { fromMs: 1, nowMs: 3600002 }, { fromMs: '0', nowMs: 10 },
    { retake: -1 }, { retake: 4 }, { retake: 1.5 }, { retake: '1' },
  ]) {
    const result = render({ ...config, ...change });
    assert.equal(result.status, 1);
    assert.equal(result.stdout.length, 0);
    assert.equal(result.stderr.toString().trim(), 'Office photo failed: input');
  }
});

const THREE = { Vector3: class { constructor(x, y, z) { Object.assign(this, { x, y, z }); } } };
test('こもれびで1人出勤のときは毎時でも毎日同じ時刻でも9回で9か所を巡る', () => {
  const start = Date.parse('2026-12-18T09:00:00+09:00');
  for (const step of [1, 24]) {
    const shots = new Set();
    for (let i = 0; i < 9; i++) {
      const photo = { seatId: 101, seats: [{ id: 101 }], nowMs: start + i * step * 3600000 };
      shots.add(JSON.stringify(composeOfficePhoto({ THREE, photo }).position));
    }
    assert.equal(shots.size, 9);
  }
});

test('こもれびは全席で同じ枠の撮り直し4候補を変え、撮影者自身は狙わない', () => {
  const nowMs = Date.parse('2026-12-18T09:00:00+09:00');
  for (const subject of KOMOREBI_SEATS) {
    const owner = KOMOREBI_SEATS.find(s => s.id !== subject.id);
    for (const seats of [[owner], [owner, subject], KOMOREBI_SEATS]) {
      const photo = { seatId: owner.id, seats, nowMs };
      const frames = new Set();
      for (let retake = 0; retake < 4; retake++) {
        const shot = composeOfficePhoto({ THREE, photo: { ...photo, retake } });
        frames.add(JSON.stringify(shot));
        const { position: p, target: t, fov } = shot;
        assert.ok(Math.abs(p.x) < 8.6 && Math.abs(p.z) < 6 && p.y > 1.4 && p.y < 1.9);
        assert.ok(Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z) > 1 && fov > 0 && fov < 90);
        if (!retake && seats.length === 2) assert.ok(Math.hypot(t.x - subject.x, t.z + subject.y) < .2);
      }
      assert.equal(frames.size, 4);
    }
  }
});

const enabled = process.platform === 'win32' && (process.env.SEAT_IG_THREE_DIR || existsSync(join(import.meta.dirname, 'node_modules/three')));
test('座席だけで担当の視点を撮影し、1080pxのJPEGを返して専用プロファイルを消す', { skip: !enabled }, () => {
  const profiles = () => readdirSync(tmpdir()).filter(file => file.startsWith('seat-photo-'));
  const before = profiles();
  const workers = [subject, { seatId: 4, avatar: 'komugi', costume: 'chef' }, { seatId: 3, avatar: 'ren', costume: 'suit' },
    { ...subject, seatId: 101 }];
  const photos = [subject, workers[2]].map(({ seatId, avatar }) => {
    const nowMs = Date.parse('2026-12-17T12:00:10+09:00');
    const result = render({ seatId, avatar, workers, fromMs: nowMs - 3400000, nowMs });
    assert.equal(result.status, 0, result.stderr.toString());
    const jpeg = result.stdout;
    assert.equal(jpeg.readUInt16BE(0), 0xffd8);
    assert.equal(jpeg.readUInt16BE(jpeg.length - 2), 0xffd9);
    const frame = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
    assert.ok(frame > 0);
    assert.equal(jpeg.readUInt16BE(frame + 5), 1080);
    assert.equal(jpeg.readUInt16BE(frame + 7), 1080);
    assert.deepEqual(profiles().filter(file => !before.includes(file)), []);
    return jpeg;
  });
  assert.ok(!photos[0].equals(photos[1]));
});

test('両オフィス48席からこもれびの担当者と同じオフィスの人だけを撮影できる', { skip: !enabled }, () => {
  const workers = Array.from({ length: 24 }, (_, i) => ({ ...subject, seatId: i + 1 }));
  for (const { id } of KOMOREBI_SEATS) workers.push({ ...subject, seatId: id });
  const result = render({ seatId: 124, avatar: subject.avatar, workers });
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(result.stdout.readUInt16BE(0), 0xffd8);
  const frame = result.stdout.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(frame > 0);
  assert.equal(result.stdout.readUInt16BE(frame + 5), 1080);
  assert.equal(result.stdout.readUInt16BE(frame + 7), 1080);
});

test('1人出勤でも別の時刻や同じ時刻の撮り直しで違う構図になる', { skip: !enabled }, () => {
  const photos = [[9, 0], [10, 0], [9, 1]].map(([hour, retake]) => {
    const nowMs = Date.UTC(2026, 11, 17, hour - 9);
    const result = render({ ...config, fromMs: nowMs, nowMs, retake });
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(result.stdout.readUInt16BE(0), 0xffd8);
    return result.stdout;
  });
  assert.ok(!photos[0].equals(photos[1]));
  assert.ok(!photos[0].equals(photos[2]));
});
