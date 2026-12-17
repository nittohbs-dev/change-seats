import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOfficeActivity, messageFor } from '../web/office-activity.js';

const now = 1800000000000;
const actor = { id: 'nukumo' };
const member = () => ({ character: actor.id, root: { visible: true }, lids: { visible: false }, anger: { visible: false } });
const event = (kind, extra = {}) => ({ at: now, avatar: actor.id, id: kind, kind, ...extra });

test('許可したInstagramの定型文と増加分だけを表示', () => {
  assert.equal(messageFor('WRITING'), '投稿文を作成中');
  for (const kind of ['OTHER', 'constructor', '__proto__', null, ['WRITING']]) assert.equal(messageFor(kind), null);
  for (const delta of [-1, 0, 1.5, 'text', Number.NaN, Infinity, null]) assert.equal(messageFor('LIKES', delta), null);
  const log = [], a = createOfficeActivity([actor], entry => log.push(entry));
  for (const input of [null, {}, event('CODEX_CHAT'), event('WRITING', { avatar: 'absent' }),
      event('PHOTO', { at: now - 91000 }), event('UNKNOWN', { seatId: 0 }), event('WRITING', { delta: 4 })]) a.receive(input, now);
  assert.equal(log.length, 0);
  a.receive(event('CODEX_ANALYZING', { raw: 'sensitive', content: 'sensitive', text: 'sensitive' }), now);
  a.receive(event('CODEX_ANALYZING'), now);
  a.receive(event('WRITING', { at: now - 1200 }), now);
  assert.equal(log.length, 1);
  assert.ok(!JSON.stringify(log).includes('sensitive'));
});

test('同じキャラが2席にいても担当だけに表示し、退席や期限切れで消す', () => {
  const a = createOfficeActivity([actor], () => {});
  const f = member(), g = member(), figures = new Map([[1, f], [2, g]]);
  for (const kind of ['PHOTO', 'WRITING', 'CODEX_ANALYZING', 'PREPARING', 'PUBLISHING', 'PUBLISHED']) {
    a.receive(event(kind, { seatId: 2 }), now);
    a.update(figures, now);
    assert.ok(!f.notice);
    assert.equal(g.notice.kind, kind);
  }
  figures.delete(2);
  a.update(figures, now);
  assert.ok(!g.notice && !f.notice);
  figures.set(2, g);
  a.update(figures, now);
  assert.equal(g.notice.kind, 'PUBLISHED');
  a.update(figures, now + 8000);
  assert.ok(!g.notice && !f.notice);
});

test('同じキャラ4席で撮影・原稿・公開・分析を独立して表示し別席の古い進捗も失わない', () => {
  const log = [], a = createOfficeActivity([actor], entry => log.push(entry));
  const figures = new Map([1, 2, 3, 4].map(id => [id, member()]));
  const kinds = ['CAPTURING', 'CODEX_ANALYZING', 'CHECKING', 'ANALYZING'];
  kinds.forEach((kind, i) => a.receive(event(kind, { seatId: i + 1, at: now - i }), now));
  const displayed = () => [...figures.values()].map(m => m.notice?.kind);
  a.update(figures, now);
  assert.deepEqual(displayed(), kinds);
  assert.deepEqual(log.map(item => item.seatId), [1, 2, 3, 4]);
  for (const [seatId, kind] of [[1, 'PHOTO'], [2, 'CODEX_DONE'], [3, 'PUBLISHING']])
    a.receive(event(kind, { seatId }), now);
  a.update(figures, now + 8000);
  assert.deepEqual(displayed(), [undefined, undefined, 'PUBLISHING', 'ANALYZING']);
  for (const [seatId, kind] of [[1, 'PHOTO_USED'], [2, 'DRAFT_USED'], [3, 'PUBLISHED']])
    a.receive(event(kind, { seatId, at: now + 9000 }), now + 9000);
  a.update(figures, now + 9000);
  assert.deepEqual(displayed(), ['PHOTO_USED', 'DRAFT_USED', 'PUBLISHED', 'ANALYZING']);
});

test('同時の反応を両方読めるように残し、非表示の担当には表示しない', () => {
  const a = createOfficeActivity([actor], () => {});
  const f = member(), figures = new Map([[1, f]]);
  a.receive(event('LIKES', { delta: 24 }), now);
  a.receive(event('FOLLOWERS', { delta: 6 }), now);
  a.receive(event('MEASURED'), now);
  a.update(figures, now);
  assert.match(f.notice.text, /24件.*6人/);
  assert.equal(f.notice.tone, 'heart');
  f.root.visible = false;
  a.update(figures, now);
  assert.ok(!f.notice);
  f.root.visible = true;
  a.update(figures, now);
  assert.equal(f.notice.tone, 'heart');
  a.update(figures, now + 8000);
  assert.ok(!f.notice);
});
