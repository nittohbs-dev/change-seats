// node --test tests/office-reel.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOfficeActivity, messageFor } from '../web/office-activity.js';
import { createRoutine } from '../web/office-routine.js';
import { workTimeline } from '../web/office-work.js';

const start = 1800000000000;
function office(ids = [1, 2, 3]) {
  const log = [];
  const activity = createOfficeActivity([{ id: 'nukumo' }], entry => log.push(entry));
  const members = ids.map(deskId => ({ deskId, since: start - 5000, character: 'nukumo',
    root: { visible: true }, lids: { visible: false }, anger: { visible: false } }));
  const figures = new Map(members.map(m => [m.deskId, m]));
  function notify(kind, seatId, ms, extra = {}) {
    const event = { kind, seatId, at: start + ms, avatar: 'nukumo', id: kind + ms, ...extra };
    activity.receive(event, start + ms);
    activity.update(figures, start + ms);
    return event;
  }
  return { activity, figures, members, notify, log };
}

test('引き継ぎ時に前の担当の吹き出しを消す。別席の写真投稿は残す', () => {
  const { members: [a, b, c], activity, notify, log, figures } = office();
  notify('REEL_SCRIPT', 1, 0);
  assert.match(a.notice.text, /企画.*台本/);
  notify('REEL_CREATING', 2, 3000);
  assert.equal(a.notice, null);
  assert.equal(activity.reelFor(a, start + 3000), null);
  assert.equal(activity.reelFor(b, start + 3000).text, 'リール作成中');
  activity.update(figures, start + 243000);
  assert.equal(b.notice.text, 'リール作成中');
  notify('PUBLISHING', 3, 244000);
  notify('REEL_EDITING', 1, 245000);
  notify('REEL_SCRIPT', 3, 245001, { at: start + 244500 }); // 別席から遅れて届いても巻き戻さない
  assert.equal(b.notice, null);
  assert.equal(a.notice.kind, 'REEL_EDITING');
  assert.equal(c.notice.kind, 'PUBLISHING');
  notify('REEL_PUBLISHING', 2, 248000);
  assert.equal(a.notice, null);
  assert.match(b.notice.text, /投稿中/);
  notify('REEL_PUBLISHED', 2, 250000);
  assert.equal(activity.reelFor(b, start + 250000), null);
  assert.match(b.notice.text, /公開/);
  assert.equal(log.length, 6);
  activity.update(figures, start + 260000);
  assert.ok(!a.notice && !b.notice && !c.notice);
});

test('姫路とこもれびの間でもリールを引き継ぎ、同じ分身の担当席だけに進捗を出す', () => {
  const himeji = office([1, 24]), komorebi = office([101, 124]);
  for (const [kind, seat, ms] of [
    ['REEL_SCRIPT', 1, 0], ['REEL_CREATING', 101, 100], ['REEL_EDITING', 24, 200],
    ['REEL_PUBLISHING', 124, 300], ['REEL_ANALYZING', 101, 400],
  ]) {
    for (const room of [himeji, komorebi]) {
      room.notify(kind, seat, ms);
      for (const member of room.members) {
        assert.equal(member.notice?.kind, member.deskId === seat ? kind : undefined);
        assert.equal(room.activity.reelFor(member, start + ms), member.notice ?? null);
      }
    }
  }
});

test('存在しない席や不正な席番号の通知で進行中のリールを消さない', () => {
  const { members: [a], notify, log } = office([124]);
  notify('REEL_EDITING', 124, 0);
  for (const [i, id] of [undefined, null, 0, 25, 99, 100, 125, 101.5, '101', NaN].entries()) {
    notify('REEL_PUBLISHING', id, i + 1);
  }
  assert.equal(a.notice.kind, 'REEL_EDITING');
  assert.equal(log.length, 1);
});

test('制作中に開いた画面と再接続で残り時間だけ復元し、同じ席の別人には移さない', () => {
  const { members: [a], activity, notify, figures, log } = office();
  const event = notify('REEL_CREATING', 1, 230000, { at: start });
  assert.equal(a.notice.text, 'リール作成中');
  activity.clearReel();
  assert.equal(a.notice, null);
  activity.receive(event, start + 250000);
  activity.update(figures, start + 250000);
  assert.equal(a.notice.text, 'リール作成中');
  assert.equal(log.length, 1);
  a.since = start + 100000;
  activity.update(figures, start + 250100);
  assert.equal(a.notice, null);
  assert.equal(activity.reelFor(a, start + 250100), null);
  a.since = start - 2000;
  activity.update(figures, start + 300001);
  assert.equal(a.notice, null);
});

test('分析中も通常の反応を記録し、担当変更・結果不明・中止・失敗で進行表示を終了する', () => {
  for (const kind of ['REEL_FAILED', 'REEL_STOPPED', 'UNKNOWN', 'REEL_ANALYZED']) {
    const { members: [a], activity, notify, log, figures } = office();
    notify(kind === 'REEL_ANALYZED' ? 'REEL_ANALYZING' : 'REEL_PUBLISHING', 1, 0);
    notify('LIKES', 1, 1000, { delta: 2 });
    assert.match(log[1].text, /2件/);
    assert.equal(activity.reelFor(a, start + 1000), a.notice);
    notify(kind, 1, 2000);
    assert.equal(a.notice.kind, kind);
    assert.equal(a.notice.tone, kind === 'REEL_ANALYZED' ? 'work' : 'warn');
    assert.equal(activity.reelFor(a, start + 2000), null);
    activity.update(figures, start + 12000);
    assert.equal(a.notice, null);
  }
  assert.equal(messageFor('REEL_ANALYZING'), 'リールの反応を分析中');
  assert.equal(messageFor('REEL_ANALYZED'), 'リールの分析が完了！');
});

test('定型通知のみ許可し、席なし・相棒・数値や自由文を混ぜない', () => {
  const { members: [a], notify, log } = office();
  notify('REEL_SCRIPT', null, 0);
  notify('REEL_OTHER', 1, 1);
  notify('REEL_CREATING', 1, 2, { partnerSeatId: 3 });
  notify('REEL_ANALYZED', 1, 3, { delta: 1 });
  notify('REEL_ANALYZING', 1, 4, { caption: '未公開原稿', raw: '未公開ログ' });
  assert.equal(log.length, 1);
  assert.doesNotMatch(JSON.stringify(log), /未公開/);
  const rows = ['REEL_SCRIPT', 'REEL_ANALYZED', 'REEL_RAW'].map((kind, i) => ({ kind, id: kind, at: start + i }));
  assert.deepEqual(workTimeline({ avatar: a.character, since: a.since, items: rows }, a), [rows[1], rows[0]]);
});

test('一人勤務でも制作中は次のターンから机に戻る。怪獣戦への参加者は変更しない', () => {
  const { notify, figures, members: [a] } = office();
  const routine = createRoutine(figures, null);
  const list = [{ id: 1, since: a.since }];
  routine.prepare(list, start, false, false);
  notify('REEL_CREATING', 1, 500);
  const next = start + 120000;
  assert.ok(routine.prepare(list, next, false, false)[0].since > next);
  assert.equal(routine.prepare(list, next, true, false), list);
});

test('散歩中に制作を始めても、座席の再取得だけで席へ瞬間移動しない', () => {
  const { notify, figures, members: [a] } = office();
  const routine = createRoutine(figures, null);
  const list = [{ id: 1, since: a.since }];
  const turn = start + 120000;
  assert.equal(routine.prepare(list, turn, false, false)[0].since, a.since);
  notify('REEL_CREATING', 1, 125000);
  assert.equal(routine.prepare([...list], turn + 10000, false, false)[0].since, a.since);
});
