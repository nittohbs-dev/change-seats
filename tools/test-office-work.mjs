// node --test tools/test-office-work.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onAvatarClick, workEventFor, workTimeline } from '../web/office-work.js';

const member = { deskId: 5, character: 'komugi', since: 12345678900 };
const office = { avatar: member.character, since: member.since, items: [] };

test('同じキャラが複数いても、選んだ分身の仕事・ペアで担当した計測だけで履歴を更新する', () => {
  const event = { seatId: 3, avatar: 'komugi', kind: 'ANALYZING' };
  assert.equal(workEventFor(event, member), false);
  assert.equal(workEventFor({ ...event, seatId: 5 }, member), true);
  assert.equal(workEventFor({ ...event, seatId: 5, avatar: 'nukumo' }, member), false);
  assert.equal(workEventFor({ ...event, partnerSeatId: 5, partnerAvatar: 'komugi' }, member), true);
  assert.equal(workEventFor({ ...event, partnerSeatId: 5, partnerAvatar: 'momone' }, member), false);
});

test('退席後・キャラ変更後の応答は使わず、不明な進捗と不正な日時・増加数を除いて新しい順に並べる', () => {
  const old = { id: 'a', kind: 'PUBLISHED', at: 100 };
  const current = { id: 'b', kind: 'CODEX_ANALYZING', at: 200 };
  const result = { ...office, items: [old, null, { ...old, at: '300' }, current, { ...old, kind: 'CHAT' },
    { ...old, kind: 'LIKES', delta: -1 }, { ...old, at: Number.MAX_SAFE_INTEGER }] };
  assert.deepEqual(workTimeline(result, member), [current, old]);
  assert.deepEqual(workTimeline(office, member), []);
  assert.equal(workTimeline({ ...result, since: office.since + 1 }, member), null);
  assert.equal(workTimeline({ ...result, avatar: 'nukumo' }, member), null);
  assert.equal(workTimeline(null, member), null);
});

test('企画・台本・制作・編集と写真・リールの結果報告が履歴に残る', () => {
  const kinds = ['REEL_PLANNED', 'REEL_SCRIPTED', 'REEL_CREATED', 'REEL_EDITED', 'PHOTO_REPORTED', 'REEL_REPORTED'];
  const items = kinds.map((kind, i) => ({ id: kind, at: 100 + i, kind }));
  assert.deepEqual(workTimeline({ ...office, items }, member), [...items].reverse());
});

test('クリックと1本指タップのときだけ人物を判定し、ドラッグ・ピンチ・キャンセルは無視する', () => {
  const canvas = new EventTarget();
  let checks = 0;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400 });
  const three = {
    Mesh: class {}, Vector2: class {}, Raycaster: class { setFromCamera() { checks++; } },
  };
  const fire = (type, changes) => {
    canvas.dispatchEvent(Object.assign(new Event('pointer' + type), {
      isPrimary: true, button: 0, pointerId: 1, clientX: 50, clientY: 70, ...changes,
    }));
  };
  onAvatarClick(three, canvas, {}, new Map(), [], () => {}, () => true);
  fire('down'); fire('move', { clientX: 72 }); fire('up');
  fire('down'); fire('down', { isPrimary: false, pointerId: 2 }); fire('up');
  fire('down', { button: 2 }); fire('up');
  fire('down'); fire('cancel'); fire('up');
  assert.equal(checks, 0);
  fire('down'); fire('up');
  fire('down'); fire('up', { clientY: 71 });
  assert.equal(checks, 2);
});
