// node --test tools/test-shutter.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { beginShot, receiveShot, updateShot } from '../web/office-shutter.js';

const actor = () => ({ root: { visible: true }, lids: { visible: false }, anger: { visible: false } });

test('開始通知でカメラを構え、成功通知が届くまではシャッターを切らない', () => {
  const f = actor();
  receiveShot(f, 'CAPTURING', 0, 0);
  for (const t of [0, 1200, 2400, 10000, 29500]) {
    updateShot(f, t);
    assert.equal(f.shotTime, t / 1000);
    assert.match(f.remoteShot.line, /撮影中/);
    assert.equal(f.remoteShot.flash, undefined);
  }
  updateShot(f, 30000);
  assert.equal(f.remoteShot, null);
  assert.equal(f.shotTime, null);
});

test('構えてから成功した時は一度だけ光らせ、兼任の次の仕事の通知も読める', () => {
  const f = actor();
  receiveShot(f, 'CAPTURING', 0, 0);
  updateShot(f, 0);
  receiveShot(f, 'PHOTO', 0, 5200);
  updateShot(f, 5200);
  assert.equal(f.remoteShot.flash, 6.4);
  f.notice = { kind: 'WRITING', tone: 'work', text: '投稿文を作成中' };
  receiveShot(f, 'WRITING', 0, 6000);
  updateShot(f, 6300);
  assert.match(f.remoteShot.line, /チーズ/);
  updateShot(f, 6400);
  assert.match(f.remoteShot.line, /カシャ/);
  receiveShot(f, 'PHOTO', 0, 7000);
  updateShot(f, 9000);
  assert.equal(f.remoteShot.flash, 6.4);
  assert.equal(f.remoteShot.line, f.notice.text);
  updateShot(f, 14500);
  assert.equal(f.shotTime, null);
  assert.equal(f.remoteShot, null);
});

test('完了だけを受けても構える・光る・見る、の12秒間を再現する', () => {
  const f = actor();
  receiveShot(f, 'PHOTO', 0, 0);
  for (const [time, label] of [[0, /撮影中/], [3000, /チーズ/], [4000, /カシャ/], [11000, /確認中/]]) {
    updateShot(f, time);
    assert.match(f.remoteShot.line, label);
    assert.equal(f.shotTime, time / 1000);
  }
  updateShot(f, 12000);
  assert.equal(f.shotTime, null);
});

test('喧嘩や外出中に届いた通知は復帰まで保留。撮影後の中断では再発光させない', () => {
  const f = actor();
  receiveShot(f, 'CAPTURING', 0, 0);
  f.anger.visible = true;
  updateShot(f, 200);
  assert.equal(f.shotTime, null);
  receiveShot(f, 'PHOTO', 0, 1000);
  f.anger.visible = false;
  f.root.visible = false;
  updateShot(f, 2000);
  assert.equal(f.shotTime, null);
  f.root.visible = true;
  updateShot(f, 10000);
  assert.equal(f.shotTime, 0);
  updateShot(f, 14000);
  assert.match(f.remoteShot.line, /カシャ/);
  updateShot(f, 15000, { kaiju: true });
  assert.equal(f.remoteShot, null);
  updateShot(f, 16000);
  assert.equal(f.shotTime, null);
});

test('過去の通知・本人が手動撮影した直後の通知では演出を重ねない', () => {
  const f = actor();
  receiveShot(f, 'PHOTO', 30000, 0);
  assert.ok(!f.remoteShot);
  const start = beginShot(f);
  receiveShot(f, 'PHOTO', 0, start + 1300);
  updateShot(f, start + 1400);
  assert.equal(f.remoteShot, null);
  assert.ok(Math.abs(f.shotTime - 1.4) < 1e-6);
  updateShot(f, start + 2401);
  assert.equal(f.shotTime, null);
});
