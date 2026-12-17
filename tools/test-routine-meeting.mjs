// node --test tools/test-routine-meeting.mjs （描画部分だけ代役にし、実際の座席・経路を使う）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, after } from 'node:test';
import { OfficeNav, TURN_MS } from '../web/office-nav.js';
import { createDiscussion } from '../web/office-discussion.js';
import { reportLines } from '../web/office-report.js';
import { personalityOf } from '../web/office-mbti.js';

const read = name => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const seats = read('office-seats.json');
const k = (seats.seats[0].z - seats.seats[0].floor) / 0.45;
const nav = new OfficeNav(read('office-layout.json'), seats, { unitsPerMeter: k });
const now = 1_800_000_000_000;
const list = [1, 4, 5].map(id => ({ id, since: now - TURN_MS }));

const saved = globalThis.document;
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) };
after(() => { if (saved) globalThis.document = saved; else delete globalThis.document; });
class MockObject {
  position = { set() {} };
  rotation = {};
  add() {}
}
const THREE = Object.fromEntries(['Group', 'Mesh', 'BoxGeometry', 'MeshStandardMaterial', 'CanvasTexture'].map(n => [n, MockObject]));

function setup(options = {}) {
  const figures = new Map(list.map(({ id }) => [id, { character: 'nukumo', root: { visible: true } }]));
  const cameras = [], reports = [];
  const d = createDiscussion({ THREE, k, nav, figures, scene: { add: report => reports.push(report) },
    posesAt: () => nav.sitting(list), camera: phase => cameras.push(phase), ...options });
  function frame(t) {
    const people = figures.has(25) ? [...list, { id: 25, since: 0, fixed: true }] : list;
    const poses = nav.sitting(d.participants(people, t, false));
    d.apply(poses, t);
    return poses;
  }
  const lines = () => [...figures.values()].map(m => m.meetingLine).filter(Boolean);
  return { d, figures, cameras, reports, frame, lines };
}

test('通常の相談では机に資料を置き、撮影や文章の話だけを交わす。カメラを動かさない', () => {
  for (const room of [0, 1, 2]) {
    const { d, figures, cameras, reports, frame, lines } = setup();
    assert.ok(d.startRoutine([1, 4], room, now));
    assert.ok(d.routine() && d.active() && !d.testing());
    assert.equal(d.startRoutine([1, 5], 1, now), false);
    const seen = new Set();
    for (let t = now; t < now + 34000; t += 250) {
      const poses = frame(t);
      assert.ok(lines().length <= 1);
      for (const line of lines()) {
        assert.doesNotMatch(line, /見本|いいね|フォロワー|投稿中|リーチ|反応|分析|[0-9]/);
        seen.add(line);
      }
      if (t === now + 14000) {
        assert.ok(reports[0].visible);
        for (const id of [1, 4]) {
          assert.ok(figures.get(id).consulting);
          assert.equal(poses.get(id).activity, room ? 'telecube' : 'meeting');
        }
      }
    }
    assert.equal(seen.size, 7);
    assert.deepEqual(cameras, []);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].visible, false);
    assert.ok(!d.routine() && !d.active() && !figures.get(1).consulting);
    assert.deepEqual(lines(), []);
    assert.equal(d.participants(list, now + TURN_MS, false), list);
  }
});

test('日常の相談は話す本人のタイプに合わせ、相手のセリフと業務デモは維持する', () => {
  function conversation(a, b, demo = false, variantA, variantB) {
    const { d, figures, frame } = setup();
    figures.get(1).personality = personalityOf(a, variantA);
    figures.get(4).personality = personalityOf(b, variantB);
    const begin = demo ? d.startDemo : d.startRoutine;
    assert.ok(begin([1, 4], 0, now));
    const spoken = [new Set(), new Set()];
    for (let t = now; t < now + 34000; t += 250) {
      frame(t);
      [1, 4].forEach((id, i) => {
        const line = figures.get(id).meetingLine;
        if (line) spoken[i].add(line);
      });
    }
    return spoken;
  }
  const original = conversation('ISTJ', 'ENFP');
  const changed = conversation('ENFP', 'ENFP');
  assert.notDeepEqual(original[0], changed[0]);
  assert.deepEqual(original[1], changed[1]);
  assert.notDeepEqual(original[1], conversation('ISTJ', 'ISTJ')[1]);
  assert.deepEqual(conversation('ISTJ', 'ENFP', true), conversation('', '', true));
  const withVariants = conversation('ISTJ', 'ENFP', false, 'A', 'T');
  const swapped = conversation('ISTJ', 'ENFP', false, 'T', 'A');
  for (const i of [0, 1]) {
    assert.notDeepEqual(withVariants[i], swapped[i]);
    assert.equal([...withVariants[i]].filter(s => !original[i].has(s)).length, 1);
  }
  assert.deepEqual(conversation('ISTJ', 'ENFP', true, 'T', 'A'), conversation('', '', true));
});

test('明示したデモは相談を中断し、同じ人は現在地点を引き継ぎ、残りの人は歩いて帰る', () => {
  const { d, frame, cameras, figures } = setup();
  let ended = 0;
  d.startRoutine([1, 4], 0, now);
  const t = now + 4200;
  const before = frame(t);
  assert.ok(d.startDemo([1, 5], 2, t, () => ended++));
  assert.ok(d.testing() && !d.routine());
  const after = frame(t);
  for (const id of [1, 4]) {
    assert.equal(after.get(id).x, before.get(id).x);
    assert.equal(after.get(id).y, before.get(id).y);
  }
  assert.equal(frame(t + 4300).get(4).state, 'sit');
  assert.equal(figures.get(4).consulting, false);
  assert.equal(d.startRoutine([1, 4], 0, t), false);
  assert.equal(frame(t + 34000).get(4).state, 'sit');
  assert.deepEqual(cameras, ['out', 'restore']);
  assert.equal(ended, 1);
});

test('実通知は優先し、通常相談とは独立に集計結果を表示する', () => {
  const { d, frame, cameras, lines } = setup();
  d.startRoutine([1, 4], 1, now);
  const t = now + 13000;
  frame(t);
  const event = { seatId: 1, partnerSeatId: 4, avatar: 'nukumo', partnerAvatar: 'nukumo', analysisStartedAt: t };
  d.receive({ ...event, kind: 'ANALYZING' }, t);
  d.receive({ ...event, kind: 'LIKES', delta: 22 }, t);
  assert.ok(!d.routine() && d.active() && !d.testing());
  const seen = new Set();
  for (let dt = 0; dt < 34000; dt += 250) {
    frame(t + dt);
    lines().forEach(l => seen.add(l));
  }
  assert.ok([...seen].some(l => l.includes('22件')));
  assert.deepEqual(cameras, []);
});

test('単独の撮影、手動の中断、離席や怪獣戦でも話と資料が片付く', () => {
  for (const kind of ['photo', 'finish', 'leave', 'battle', 'tour']) {
    const { d, frame, figures, reports, lines } = setup();
    d.startRoutine([1, 4], 0, now);
    const t = now + 14000;
    frame(t);
    if (kind === 'photo') d.receive({ seatId: 1, avatar: 'nukumo', kind: 'PHOTO' }, t);
    if (kind === 'finish') d.finish();
    if (kind === 'leave') figures.delete(1);
    if (kind === 'tour') figures.get(1).tourLine = '見本';
    if (kind === 'battle') assert.equal(d.participants(list, t, true), list);
    frame(t);
    assert.equal(d.active(), false);
    assert.deepEqual(lines(), []);
    assert.equal(reports[0].visible, false);
    assert.equal(frame(t + 20000).get(4).state, 'sit');
  }
});

test('自動の相談は撮影、通知、喧嘩、他の依頼中の人を選ばない', () => {
  for (const state of [{ shotTime: 0 }, { print: {} }, { notice: {} }, { anger: { visible: true } },
      { battling: true }, { root: { visible: false } }, { tourLine: '見本' }, { taskLine: '作業' }]) {
    const { d, figures } = setup();
    Object.assign(figures.get(1), state);
    assert.equal(d.startRoutine([1, 4], 0, now), false);
    assert.equal(d.active(), false);
  }
});

const photo = { seatId: 1, avatar: 'nukumo', partnerSeatId: 4, partnerAvatar: 'komugi',
  kind: 'ANALYZING', at: now, analysisStartedAt: now };
const reel = { seatId: 5, avatar: 'nukumo', kind: 'REEL_ANALYZING', at: now };

function officeWithDesk() {
  const board = { posts: [
    { kind: 'REEL', likes: 12, measuredAt: now }, { kind: 'PHOTO', likes: 4821, measuredAt: now },
  ], followers: 302, previousFollowers: 296, history: [{ followers: 302, measuredAt: now }] };
  const office = setup({ tvResults: () => board });
  office.figures.get(4).character = 'komugi';
  office.figures.set(25, { crowned: true, since: 0, character: 'nukumo', root: { visible: true } });
  return office;
}

test('会議後に写真担当ペアとリール担当が順に専用席へ。本人が応答し、報告者は帰席する', () => {
  const { figures, d, frame, cameras } = officeWithDesk();
  const seen = new Map(), visits = [], recipient = figures.get(25);
  d.receive(photo, now);
  d.receive(reel, now);
  for (const event of [
    { ...photo, kind: 'MEASURED' }, { ...photo, kind: 'MEASURED' },
    { ...photo, kind: 'FOLLOWERS', delta: 6 }, { ...reel, kind: 'REEL_ANALYZED' },
  ]) d.receive(event, now + 500);
  let poses, previous = '';
  for (let ms = 1000; ms <= 150000; ms += 200) {
    poses = frame(now + ms);
    assert.equal(poses.get(25).state, 'sit');
    assert.equal(poses.get(25).x, nav.seats.get(25).x);
    const reporting = [...poses].filter(([, p]) => p.activity === 'report').map(([id]) => id);
    if (poses.get(25).listening != null) {
      const team = reporting.join(',');
      if (previous !== team) visits.push(team);
      previous = team;
      for (const [id, f] of figures) if (f.meetingLine) {
        if (id !== 25) {
          assert.ok(poses.get(id).speaking);
          assert.ok(reporting.includes(id));
        }
        seen.set(f.meetingLine, id);
      }
    } else previous = '';
  }
  assert.deepEqual(visits, ['1,4', '5']);
  assert.equal(seen.get('最新の写真は「いいね」4,821件です'), 4);
  assert.equal(seen.get('最新のリールは「いいね」12件です'), 5);
  assert.ok(seen.has('フォロワーが6人増えました！'));
  assert.equal(seen.get('報告ありがとう！'), 25);
  assert.ok(!recipient.consulting && !d.active());
  assert.ok([...poses.values()].every(p => p.state === 'sit'));
  assert.deepEqual(cameras, []);
});

test('完了前・不在・退席・担当交代・古い通知で報告しない。同じ席の別人に仕事を渡さない', () => {
  for (const condition of ['start', 'missing', 'leave', 'change', 'expired', 'battle', 'failed']) {
    const { figures, d, frame } = officeWithDesk();
    if (condition === 'missing') figures.delete(25);
    const kind = condition === 'start' ? 'ANALYZING' : condition === 'failed' ? 'FAILED' : 'MEASURED';
    d.receive({ ...photo, kind, analysisStartedAt: condition === 'expired' ? now - 960000 : now }, now);
    if (condition === 'leave') figures.delete(25);
    if (condition === 'change') figures.set(4, { ...figures.get(4), since: now + 1 });
    if (condition === 'battle') d.participants(list, now + 1000, true);
    for (let ms = 1000; ms < 100000; ms += 1000) {
      const poses = frame(now + ms);
      assert.ok([...poses.values()].every(p => p.activity !== 'report'), condition);
    }
  }
});

test('報告先が途中で帰社したら発話をやめ、担当の2人は歩いて戻る', () => {
  const { figures, d, frame, lines } = officeWithDesk();
  d.receive({ ...photo, kind: 'MEASURED' }, now);
  frame(now + 2000);
  assert.equal(frame(now + 16000).get(1).activity, 'report');
  figures.delete(25);
  frame(now + 17000);
  assert.deepEqual(lines(), []);
  assert.ok(!d.active());
  // 2人は向きを変えてから、時間差をつけて歩き出す。
  const leaving = frame(now + 19000);
  for (const id of [1, 4]) assert.equal(leaving.get(id).state, 'walk');
  assert.equal(frame(now + 43000).get(1).state, 'sit');
});

test('最新の同じ種別と計測枠だけを報告。増加通知、ゼロ、減少、未取得を区別する', () => {
  const item = { at: now };
  const board = { posts: [{ kind: 'PHOTO', likes: 0, measuredAt: now }], followers: 60,
    history: [{ measuredAt: now, followers: 60 }], previousFollowers: 62 };
  assert.match(reportLines(item, board)[1], /いいね」0件/);
  assert.match(reportLines(item, board)[2], /2人減りました/);
  assert.match(reportLines(item, { ...board, previousFollowers: 60 })[2], /前回と同じ/);
  assert.match(reportLines(item, { ...board, previousFollowers: null })[2], /60人/);
  const old = { ...item, at: now + 10800000 };
  assert.doesNotMatch(reportLines(old, board).join(''), /[0-9]/);
  assert.match(reportLines({ ...old, changes: { likes: 3, followers: 7 } }, board).join(''), /3件増え.*7人増え/);
  assert.doesNotMatch(reportLines({ ...item, reel: true }, board)[1], /0件/);
});

test('いいねが先に届いても完了を待ち、同じ担当者の計測結果だけを報告する', () => {
  const { figures, d, frame, lines } = setup();
  figures.get(4).character = 'komugi';
  figures.set(25, { crowned: true, since: 0, character: 'nukumo', root: { visible: true } });
  d.receive({ ...photo, kind: 'LIKES', delta: 13 }, now);
  frame(now + 4000);
  assert.ok(!d.active());
  d.receive({ ...photo, kind: 'MEASURED' }, now + 4100);
  d.receive({ ...photo, kind: 'FOLLOWERS', delta: 2 }, now + 4200);
  d.receive({ ...photo, seatId: 5, kind: 'FOLLOWERS', delta: 90 }, now + 4300);
  const heard = new Set();
  for (let t = 4500; t < 45000; t += 200) {
    frame(now + t);
    lines().forEach(text => heard.add(text));
  }
  assert.match([...heard].join(''), /いいねが13件増え.*フォロワーが2人増え/);
  assert.doesNotMatch([...heard].join(''), /90人/);
});

test('同じ時間帯の写真とリールは1回だけ会議。実数を交互に読み上げ、カメラは動かさない', () => {
  for (const events of [[photo, reel], [reel, photo]]) {
    const results = { followers: 924, post: { kind: 'REEL', views: 5612, saved: 0 } };
    const { d, figures, cameras, reports, frame, lines } = setup({ tvResults: () => results });
    figures.get(4).character = 'komugi';
    for (const e of events) d.receive(e, now);
    d.receive({ ...photo, kind: 'MEASURED' }, now + 300);
    d.receive({ ...reel, kind: 'REEL_ANALYZED' }, now + 500);
    figures.get(1).notice = { kind: 'MEASURED' };
    figures.get(4).notice = { kind: 'REEL_ANALYZED' };
    const heard = new Set(), speakers = new Set();
    for (let dt = 1000; dt < 60000; dt += 250) {
      const poses = frame(now + dt);
      assert.ok(lines().length <= 1);
      for (const [id, f] of figures) if (f.meetingLine) speakers.add(id);
      for (const s of lines()) heard.add(s);
      if (dt === 20000) {
        assert.equal(poses.get(1).tvSide, -1);
        assert.equal(poses.get(4).tvSide, 1);
        assert.ok(figures.get(1).tvMeeting && figures.get(4).tvMeeting);
        assert.ok(reports[0].visible);
      }
    }
    assert.deepEqual(speakers, new Set([1, 4]));
    const text = [...heard].join(' ');
    assert.match(text, /リールの閲覧は5,612回/);
    assert.match(text, /保存は0件/);
    assert.match(text, /フォロワーは924人/);
    assert.match(text, /誰の挑戦/);
    assert.doesNotMatch(text, /見本/);
    assert.ok(!d.active() && !reports[0].visible && !figures.get(1).tvMeeting);
    d.receive({ ...reel, at: now + 61000 }, now + 61000);
    frame(now + 68000);
    assert.ok(!d.active());
    assert.deepEqual(cameras, []);
  }
});

test('リール単独の遅延通知でも合流し、1人ならメモを確認。欠測時は数値を作らない', () => {
  const { d, figures, frame, lines } = setup();
  figures.delete(1);
  figures.delete(4);
  figures.get(5).notice = { kind: 'REEL_ANALYZING' };
  d.receive(reel, now + 18000);
  const p = frame(now + 20000).get(5);
  assert.equal(p.tvSolo, true);
  assert.ok(figures.get(5).tvMeeting);
  const seen = new Set();
  for (let t = 20000; t < 60000; t += 250) {
    frame(now + t);
    for (const line of lines()) seen.add(line);
  }
  assert.doesNotMatch([...seen].join(' '), /見本|[0-9]|2人/);
  assert.ok([...seen].some(l => l.includes('メモ')));
  assert.ok(!d.active());
});

test('撮影・投稿・喧嘩中の人は呼ばず、待機中に合流できたら開始。別席・古い通知やデモには割り込まない', () => {
  const { d, figures, frame } = setup();
  figures.get(4).character = 'komugi';
  d.receive({ ...photo, avatar: 'momone' }, now);
  d.receive({ ...reel, at: now - 58000 }, now);
  frame(now);
  assert.ok(!d.active());
  figures.get(1).remoteShot = {};
  figures.get(4).notice = { kind: 'PUBLISHING' };
  figures.get(5).anger = { visible: true };
  d.receive(photo, now);
  frame(now + 3000);
  assert.ok(!d.active());
  figures.get(1).remoteShot = null;
  figures.get(5).anger = null;
  frame(now + 4000);
  assert.ok(d.active() && figures.get(1).tvMeeting && figures.get(5).tvMeeting);
  assert.ok(!figures.get(4).tvMeeting);
  figures.get(5).notice = { kind: 'CAPTURING' };
  frame(now + 6000);
  assert.ok(!d.active() && !figures.get(1).consulting && !figures.get(5).consulting);
  const demo = setup();
  assert.ok(demo.d.startDemo([1, 5], 1, now));
  demo.d.receive(reel, now);
  demo.frame(now + 3000);
  assert.ok(demo.d.testing());
});

test('テレビ前への通路を一時的に開け、着席・怪獣戦・帰席で椅子を元に戻す', () => {
  const objects = new Map(Array.from({ length: 8 }, (_, i) => ['mat_chair_' + (12 + i), { position: { x: i, z: -i } }]));
  const before = structuredClone(objects);
  const { d, figures, frame } = setup({ model: { getObjectByName: name => objects.get(name) } });
  figures.get(4).character = 'komugi';
  d.receive(photo, now);
  const chairsMoved = () => [...objects].some(([key, { position: p }]) => p.z !== before.get(key).position.z);
  let moved = false;
  for (let t = 0; t < 20000; t += 100) { frame(now + t); moved ||= chairsMoved(); }
  assert.ok(moved);
  assert.deepEqual(objects, before);
  for (let t = 20000; t < 60000; t += 100) {
    frame(now + t);
    if (chairsMoved()) break;
  }
  assert.ok(chairsMoved());
  d.participants(list, now + 42000, true);
  assert.deepEqual(objects, before);
  assert.ok(!d.active());
});
