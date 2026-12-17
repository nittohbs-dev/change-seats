// node --test tests/office-paperwork.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOfficeActivity } from '../web/office-activity.js';
import { taskPaperLevel } from '../web/office-paperwork.js';
import { createRoutine } from '../web/office-routine.js';

test('着席中の普段の仕草・吹き出し、見本、撮影テストでは書類を積まない', () => {
  const member = {};
  const routine = createRoutine(new Map([[1, member]]), null);
  routine.prepare([{ id: 1, since: 0 }], 60000, false, false);
  routine.apply(new Map([[1, { state: 'sit' }]]), 60000, false);
  assert.ok(member.routine.line);
  assert.equal(taskPaperLevel(member), 0);
  assert.equal(taskPaperLevel({ tourLine: '見本 ｜ 原稿担当' }), 0);
  assert.equal(taskPaperLevel({ taskLine: 'テスト ｜ 撮影担当' }), 0);
  const live = { taskLine: '自動投稿用の写真を撮影中！', automationLine: '自動投稿用の写真を撮影中！' };
  assert.ok(taskPaperLevel(live) > 0);
  assert.equal(taskPaperLevel({ ...live, taskLine: 'テスト ｜ 分析担当' }), 0);
  assert.equal(taskPaperLevel({ ...live, notice: { kind: 'PHOTO' } }), 0);
});

test('実行中の工程ごとに書類を積み、完了・失敗・反応の通知と打ち合わせ時には片付ける', () => {
  const level = kind => taskPaperLevel({ notice: { kind } });
  for (const kind of ['CAPTURING', 'CHECKING', 'WRITING', 'CODEX_ANALYZING', 'PREPARING', 'PUBLISHING',
    'ANALYZING', 'REEL_SCRIPT', 'REEL_CREATING', 'REEL_EDITING', 'REEL_PUBLISHING', 'REEL_ANALYZING']) {
    assert.ok(level(kind) > 0 && level(kind) <= 1, kind);
  }
  assert.ok(level('REEL_CREATING') < level('REEL_EDITING'));
  for (const kind of ['PHOTO', 'PHOTO_USED', 'DRAFT_USED', 'CODEX_DONE', 'PUBLISHED', 'MEASURED',
    'LIKES', 'FOLLOWERS', 'FAILED', 'UNKNOWN', 'REEL_PUBLISHED', 'REEL_ANALYZED', 'REEL_FAILED', 'REEL_STOPPED']) {
    assert.equal(level(kind), 0, kind);
  }
  assert.equal(taskPaperLevel({ notice: { kind: 'ANALYZING' }, consulting: true }), 0);
});

test('原稿担当に引き継いだら前の席の書類を片付け、期限切れや次の出勤者には残さない', () => {
  const activity = createOfficeActivity([{ id: 'nukumo' }], () => {});
  const members = [1, 2].map(deskId => ({ deskId, since: 0, character: 'nukumo',
    root: { visible: true }, lids: { visible: false }, anger: { visible: false } }));
  const figures = new Map(members.map(m => [m.deskId, m]));
  function notify(kind, seatId, at) {
    activity.receive({ kind, seatId, at, avatar: 'nukumo', id: kind }, at);
    activity.update(figures, at);
  }
  const working = () => members.map(f => taskPaperLevel(f) > 0);
  notify('CAPTURING', 2, 50);
  assert.deepEqual(working(), [false, true]);
  notify('CHECKING', 1, 100);
  assert.deepEqual(working(), [true, false]);
  notify('WRITING', 2, 200);
  assert.deepEqual(working(), [false, true]);
  members[1].since = 300;
  activity.update(figures, 300);
  assert.deepEqual(working(), [false, false]);
  notify('PREPARING', 1, 400);
  assert.deepEqual(working(), [true, false]);
  activity.update(figures, 30400);
  assert.deepEqual(working(), [false, false]);
});

test('原稿完了の通知が届かなくても次工程や失敗で片付け、並行する分析は維持する', () => {
  for (const writing of ['WRITING', 'CODEX_ANALYZING']) {
    for (const next of ['PREPARING', 'PUBLISHING', 'PUBLISHED', 'FAILED', 'UNKNOWN']) {
      const activity = createOfficeActivity([{ id: 'nukumo' }], () => {});
      const figures = new Map([1, 2, 3].map(id => [id, { character: 'nukumo',
        root: { visible: true }, lids: { visible: false }, anger: { visible: false } }]));
      for (const [seatId, kind] of [[1, writing], [2, 'ANALYZING'], [3, next]]) {
        activity.receive({ kind, seatId, at: seatId, avatar: 'nukumo', id: kind }, seatId);
        activity.update(figures, seatId);
      }
      assert.equal(taskPaperLevel(figures.get(1)), 0, writing + ' → ' + next);
      assert.ok(taskPaperLevel(figures.get(2)) > 0);
    }
  }
});
