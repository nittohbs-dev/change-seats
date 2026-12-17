// node --test tools/test-routine.mjs ｜ 実際のレイアウト・当番・移動・会議・書類の計算を時刻指定で検証する。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { OfficeNav, TURN_MS, speechAt, SPEECH_SLOT_S } from '../web/office-nav.js';
import { personalities, personalityOf, walkingLine } from '../web/office-mbti.js';
import { createRoutine } from '../web/office-routine.js';
import { createDiscussion } from '../web/office-discussion.js';
import { createPaperwork, taskPaperLevel } from '../web/office-paperwork.js';

const read = name => JSON.parse(readFileSync(new URL('../web/' + name, import.meta.url), 'utf8'));
const seats = read('office-seats.json'), chair = seats.seats[0];
const k = (chair.z - chair.floor) / 0.45;
const nav = new OfficeNav(read('office-layout.json'), seats, { unitsPerMeter: k });
const start = 1_800_000_000_000; // 4分周期の先頭
const minute = n => start + n * TURN_MS;

// 描画とテクスチャの作成だけ代役を使い、積んだ紙と付箋の描画数を確認する。
const original = globalThis.document;
const noop = () => {};
const ctx = { fillRect: noop, fillText: noop, beginPath: noop, stroke: noop, arc: noop };
globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
class Model {
  position = { set: () => ({ multiplyScalar: noop }) };
  scale = this.position;
  rotation = { set: noop };
  matrix = { premultiply: noop };
  attributes = { uv: { count: 0 } };
  instanceMatrix = { setUsage: noop };
  instanceColor = {};
  setColorAt() {}
  setMatrixAt() {}
  updateMatrix() {}
  add() {}
}
const THREE = Object.fromEntries(['Group', 'Mesh', 'Object3D', 'BoxGeometry', 'InstancedMesh',
  'MeshStandardMaterial', 'Color', 'CanvasTexture'].map(key => [key, Model]));

function office(ids) {
  const figures = new Map(), meetings = [];
  let list = [];
  function join(id, since = minute(-1)) {
    figures.set(id, { root: { visible: true }, laptop: { visible: true, updateMatrix: noop } });
    list = [...list, { id, since, fixed: nav.seats.get(id)?.reserved === true }];
  }
  function leave(id) {
    figures.delete(id);
    list = list.filter(m => m.id !== id);
  }
  ids.forEach(id => join(id));
  const discussion = createDiscussion({ THREE, k, scene: new Model(), figures, nav,
    posesAt: now => nav.poses(now, list), camera: () => assert.fail('通常の相談でカメラが移動した') });
  const startMeeting = discussion.startRoutine;
  discussion.startRoutine = (members, room, time) => {
    const accepted = startMeeting(members, room, time);
    if (accepted) meetings.push({ members, room, time });
    return accepted;
  };
  const routine = createRoutine(figures, discussion);
  function frame(now, { battle = false, canMeet = true } = {}) {
    const team = routine.prepare(list, now, battle, canMeet);
    if (battle) assert.equal(team, list);
    const people = discussion.participants(team, now, battle);
    const poses = nav.poses(now, people, battle ? now - 3000 : null);
    discussion.apply(poses, now);
    routine.apply(poses, now, battle);
    return poses;
  }
  const workers = () => [...figures.keys()].filter(id => figures.get(id).routine).sort((a, b) => a - b);
  return { figures, discussion, meetings, frame, workers, join, leave };
}

test('無人なら休止。途中出勤・退勤に対応し、時間がたつと担当が入れ替わる', () => {
  const o = office([]);
  o.frame(start);
  assert.deepEqual(o.workers(), []);
  o.join(1, start + 2000);
  o.frame(start + 2010);
  assert.deepEqual(o.workers(), [1]);
  const first = o.figures.get(1).routine.role;
  o.join(4, start + 5000);
  o.frame(start + 5010);
  assert.deepEqual(o.workers(), [1, 4]);
  assert.equal(o.figures.get(1).routine.role, first);
  assert.notEqual(o.figures.get(4).routine.role, first);
  const roles = new Set();
  for (let n = 1; n <= 12; n++) {
    o.frame(minute(n), { canMeet: false });
    assert.deepEqual(o.workers(), [1, 4]);
    roles.add(o.figures.get(1).routine.role);
  }
  assert.equal(roles.size, 12);
  const remaining = o.figures.get(4).routine.role;
  o.leave(1);
  o.frame(minute(12) + 200);
  assert.deepEqual(o.workers(), [4]);
  assert.equal(o.figures.get(4).routine.role, remaining);
  o.leave(4);
  assert.equal(o.frame(minute(16)).size, 0);
  assert.deepEqual(o.meetings, []);
});

test('着席中は全員に別々の仕事を割り振る。机でのセリフは最大2人で、途中で離席しても担当は変わらない', () => {
  for (const size of [2, 5, 6, 11, 24, 25]) {
    const o = office(seats.seats.slice(0, size).map(s => s.id));
    const roles = new Map();
    let walked = false;
    for (let ms = 0; ms < TURN_MS; ms += 1000) {
      const poses = o.frame(minute(1) + ms);
      if ([...poses.values()].some(p => p.state === 'walk')) walked = true;
      const workers = o.workers();
      const speakers = workers.filter(id => o.figures.get(id).routine.line);
      if (ms === 0) {
        assert.equal(workers.length, size);
        assert.equal(speakers.length, 2);
        for (const id of workers) roles.set(id, o.figures.get(id).routine.role);
        assert.equal(new Set(roles.values()).size, size);
      }
      assert.ok(workers.length > 0);
      assert.ok(speakers.length <= 2);
      for (const [id, p] of poses) {
        const job = o.figures.get(id).routine;
        if (p.state !== 'sit' || p.hidden || p.angry || p.kaiju) {
          assert.ok(!job);
          continue;
        }
        assert.equal(job.role, roles.get(id));
        if (job.line) {
          assert.ok(job.line.startsWith(job.role + '｜'));
          assert.doesNotMatch(job.line, /投稿しました|投稿中|撮影中|分析中|フォロワー|いいね|計測済み|件増/);
        }
      }
    }
    assert.ok(walked);
  }
});

test('専用席は通常の散歩や相談に出ず、自席で報告の確認を続ける', () => {
  const o = office([1, 2, 3, 25]);
  o.figures.get(25).personality = personalityOf('INTJ', 'A');
  for (let i = 0; i < 12; i++) {
    for (const ms of [0, 10000, 27000, 46000, 59000]) {
      const poses = o.frame(minute(i) + ms);
      assert.equal(poses.get(25).state, 'sit');
      const task = o.figures.get(25).routine;
      assert.equal(task.role, '報告確認');
      assert.doesNotMatch(task.line, /undefined|null/);
    }
  }
  assert.ok(o.meetings.length > 0 && o.meetings.every(m => !m.members.includes(25)));
});

test('満席でも着席を続ける全員に1分以内に発言の番が回る', () => {
  const list = seats.seats.map(({ id, reserved }) => ({ id, since: 0, fixed: !!reserved }));
  const figures = new Map(list.map(({ id }) => [id, {}]));
  const routine = createRoutine(figures, null);
  const poses = nav.sitting(list);
  const spoken = new Set();
  routine.prepare(list, start, false, false);
  for (let ms = 0; ms < TURN_MS; ms += 500) {
    routine.apply(poses, start + ms, false);
    for (const [id, { routine: work }] of figures) {
      if (work.line) spoken.add(id);
    }
  }
  assert.deepEqual(spoken, new Set(figures.keys()));
});

test('普段の短いセリフを4回。間に資料を読むが、紙や付箋は積まない', () => {
  const o = office([1]), batches = [];
  const paper = createPaperwork(THREE, k, nav.seats, { add: m => batches.push(m) });
  const lines = new Set();
  for (let ms = 0; ms < TURN_MS; ms += 500) {
    o.frame(start + ms);
    const work = o.figures.get(1).routine;
    const offset = ms % 15000;
    if (offset === 0) {
      assert.ok(work.line);
      assert.doesNotMatch(work.line, /投稿しました|投稿中|フォロワー|いいね|計測済み|件増/);
      lines.add(work.line);
    }
    if (offset >= 4000) assert.equal(work.line, '');
    if (offset === 10000) assert.equal(work.read, 1);
    if (offset < 8000 || offset >= 13500) assert.equal(work.read, 0);
    paper.update(o.figures, 0.5, true);
    assert.equal(batches.length, 0);
  }
  assert.equal(lines.size, 4);
});

test('実行中の席だけに工程に合わせて紙と付箋を積み、完了や退勤で両方片付ける', () => {
  const o = office([1, 4]), batches = [];
  const paper = createPaperwork(THREE, k, nav.seats, { add: m => batches.push(m) });
  function count(kind) {
    o.figures.get(1).notice = { kind };
    o.frame(minute(1));
    paper.update(o.figures, 0.5, true);
    assert.equal(batches[0].count, batches[1].count);
    return batches[0].count;
  }
  const draft = count('WRITING');
  assert.ok(draft > 0 && draft < count('CODEX_ANALYZING'));
  assert.equal(count('CODEX_DONE'), 0);
  assert.ok(batches.every(m => !m.visible));
  assert.equal(count('PUBLISHING'), 12);
  o.leave(1);
  paper.update(o.figures, 0.5, true);
  assert.ok(batches.every(m => !m.visible && !m.count));
});

test('16タイプで24種類の仕事を巡回し、心の声は担当を保ったまま変わる。解除すると元に戻る', () => {
  const list = [{ id: 1, since: 0 }], poses = nav.sitting(list);
  const f = {}, routine = createRoutine(new Map([[1, f]]), null);
  function work(time, type) {
    f.personality = personalities.get(type);
    routine.prepare(list, time, false, false);
    routine.apply(poses, time, false);
    return { ...f.routine };
  }
  assert.equal(personalities.size, 16);
  const original = work(start);
  assert.equal(original.line, '構図｜次は窓際からかな？');
  const voices = new Set();
  for (const [type, profile] of personalities) {
    assert.match(type, /^[EI][SN][TF][JP]$/);
    const roles = new Set(), lines = [];
    for (let i = 0; i < 24; i++) {
      const t = minute(i);
      const role = work(t).role;
      roles.add(role);
      const turns = [0, 15000, 30000, 45000].map(ms => work(t + ms, type).line);
      assert.equal(new Set(turns).size, 4);
      for (const line of turns) {
        assert.ok(line.startsWith(role + '｜'));
        assert.doesNotMatch(line, /undefined|null|投稿しました|いいねが|フォロワー|[EI][SN][TF][JP]/);
        lines.push(line);
      }
    }
    assert.equal(roles.size, 24);
    assert.ok(lines.some(line => line.endsWith(profile.thought)));
    voices.add(lines.join(' '));
  }
  assert.equal(voices.size, 16);
  assert.deepEqual(work(start, ''), original);
  assert.deepEqual(work(start, 'invalid'), original);
  assert.equal(work(start + 7500, 'ISTJ').read, 1);
  assert.equal(work(start + 7500, 'ISTP').read, 0);
  assert.equal(work(start + 11000, 'ISTJ').read, 1);
  assert.equal(work(start + 11000, 'INTJ').read, 0);
});

test('A・Tで32通りの心の声を使い分け、未設定では従来の4文字と動作が一致する', () => {
  const list = [{ id: 1, since: 0 }], poses = nav.sitting(list), f = {};
  const routine = createRoutine(new Map([[1, f]]), null);
  function work(profile, time) {
    f.personality = profile;
    routine.prepare(list, time, false, false);
    routine.apply(poses, time, false);
    return { ...f.routine };
  }
  const voices = new Set();
  for (const [type, base] of personalities) {
    const a = personalityOf(type, 'A'), t = personalityOf(type, 'T');
    assert.equal(base.code, type);
    assert.equal(a.code, type + '-A');
    assert.equal(t.code, type + '-T');
    assert.equal(personalityOf(type, ''), base);
    assert.equal(personalityOf(type, 'X'), base);
    assert.equal(t.decision, type[2]);
    assert.notEqual(walkingLine(a, 1, '共通'), walkingLine(t, 1, '共通'));
    assert.equal(walkingLine(base, 1, '共通'), '共通');
    for (let i = 0; i < 24; i++) {
      const time = minute(i);
      assert.notEqual(work(a, time).line, work(t, time).line);
      for (const profile of [a, t]) {
        const lines = [0, 15000, 30000, 45000].map(ms => work(profile, time + ms).line);
        assert.equal(new Set(lines).size, 4);
        assert.doesNotMatch(lines.join(' '), /undefined|null|[EI][SN][TF][JP]-[AT]/);
        if (lines[0].endsWith(profile.thought)) voices.add(profile.thought);
      }
    }
    assert.equal(work(t, start + 3000).read, 1);
    assert.equal(work(a, start + 3000).read, 0);
    assert.deepEqual(work(personalityOf(type), start), work(base, start));
  }
  assert.equal(voices.size, 32);
  assert.equal(personalityOf('', 'T'), undefined);
  assert.equal(work(personalityOf('INTJ', 'A'), start + 9700).read, 0);
  assert.ok(work(personalityOf('INTJ'), start + 9700).read > 0);
});

test('E と A の相談の持ちかけ方と E・I の発言頻度に差があり、名簿順で結果が変わらない', () => {
  function invitations(ids, variants = false) {
    const list = ids.map(id => ({ id, since: 0 }));
    const figures = new Map(ids.map(id => [id, { personality: variants
      ? personalityOf('ENFP', id === 1 ? 'A' : 'T') : personalities.get(id === 1 ? 'ENFP' : 'INFP') }]));
    const leads = [];
    const routine = createRoutine(figures, { active: () => false, startRoutine: pair => leads.push(pair[0]) });
    for (let i = 0; i < 200; i++) routine.prepare(list, minute(4 * i), false, true);
    return leads;
  }
  const leads = invitations([1, 4]);
  assert.deepEqual(leads, invitations([4, 1]));
  assert.equal(leads.length, 200);
  assert.ok(leads.includes(4) && leads.filter(id => id === 1).length > 100);
  const byVariant = invitations([1, 4], true);
  assert.deepEqual(byVariant, invitations([4, 1], true));
  assert.ok(byVariant.includes(4) && byVariant.filter(id => id === 1).length > 100);
  function speeches(social) {
    let count = 0;
    for (let s = 0; s < SPEECH_SLOT_S * 200; s++) if (speechAt(start + s * 1000, 1, 100, social) >= 0) count++;
    return count;
  }
  assert.ok(speeches('E') > speeches() && speeches() > speeches('I') && speeches('I') > 0);
});

test('4分ごとに2名が1回だけ相談し、会議室とテレキューブ2室を順番に使う', () => {
  const o = office([1, 4, 5]);
  for (let i = 0; i < 13; i++) {
    const t = minute(i);
    o.frame(t + 150);
    o.frame(t + 750);
    const poses = o.frame(t + 14000);
    assert.equal(o.discussion.routine(), i % 4 === 0);
    if (o.discussion.routine()) {
      const { members, room, time } = o.meetings.at(-1);
      assert.equal(time, t);
      assert.equal(new Set(members).size, 2);
      assert.equal(o.workers().length, 1);
      for (const id of members) {
        assert.ok(!o.workers().includes(id));
        assert.equal(poses.get(id).activity, room ? 'telecube' : 'meeting');
      }
    }
    o.frame(t + 39000);
    assert.ok(!o.discussion.active());
  }
  assert.deepEqual(o.meetings.map(m => m.room), [0, 1, 2, 0]);
});

test('実業務、手動デモ、撮影中の人を優先し、開始機会を逃しても途中で相談を始めない', () => {
  for (const job of [{ taskLine: '撮影中' }, { tourLine: '見本' }, { print: {} }, { shotTime: 0 }, { remoteShot: {} },
      { notice: { kind: 'WRITING' } }, { consulting: true }, { battling: true }]) {
    const o = office([1, 4]);
    Object.assign(o.figures.get(1), job);
    o.frame(start);
    assert.deepEqual(o.workers(), [4]);
    assert.equal(o.figures.get(4).routine.line, '');
    assert.equal(o.meetings.length, 0);
  }
  const o = office([1, 4]);
  o.frame(start, { canMeet: false });
  o.frame(start + 800);
  o.frame(minute(4) + 3000);
  assert.equal(o.meetings.length, 0);
});

test('実際の撮影に入る間も、別のメンバーは担当を維持して手元の仕事を続ける', () => {
  const o = office([1, 4]);
  const t = minute(1);
  o.frame(t);
  const [a, b] = [o.figures.get(1), o.figures.get(4)];
  const [photo, other] = [a.routine.role, b.routine.role];
  a.remoteShot = {};
  o.frame(t + 100);
  assert.equal(a.routine, null);
  assert.equal(b.routine.role, other);
  assert.equal(taskPaperLevel(b), 0);
  assert.equal(b.routine.line, '');
  a.remoteShot = null;
  o.frame(t + 300);
  assert.equal(a.routine.role, photo);
  assert.ok(b.routine.line.startsWith(other + '｜'));
});

test('怪獣戦は机の当番と相談に優先し、戦闘参加の名簿は変えない', () => {
  const o = office([1, 4, 5]);
  o.frame(start);
  assert.ok(o.discussion.routine() && o.workers().length);
  const battle = o.frame(start + 14000, { battle: true });
  assert.equal(battle.size, 3);
  assert.ok(!o.discussion.active());
  assert.deepEqual(o.workers(), []);
  o.frame(minute(4), { battle: true });
  assert.equal(o.meetings.length, 1);
  o.frame(minute(5));
  assert.ok(o.workers().length);
});

test('同じサーバー時刻・座席なら受信順と描画頻度に関係なく当番・セリフ・相談が一致する', () => {
  const ids = [1, 4, 5, 9, 12, 14, 18, 20, 23];
  const a = office(ids), b = office([...ids].reverse());
  for (const turn of [0, 1, 4, 8]) {
    for (const ms of [1200, 6400, 14600, 31100, 54400]) {
      const t = minute(turn) + ms;
      a.frame(t - 1100);
      const posesA = a.frame(t), posesB = b.frame(t);
      assert.deepEqual(a.meetings, b.meetings);
      assert.deepEqual(a.workers(), b.workers());
      for (const id of ids) {
        assert.deepEqual(posesA.get(id), posesB.get(id));
        assert.deepEqual(a.figures.get(id).routine, b.figures.get(id).routine);
        assert.equal(a.figures.get(id).meetingLine, b.figures.get(id).meetingLine);
      }
    }
  }
});

test('1人だけの出勤でも散歩と外出があり、離席中は机の仕事を続けない', () => {
  const o = office([1]), activity = new Set();
  for (let i = 0; i < 48; i++) {
    for (let ms = 0; ms < TURN_MS; ms += 2000) {
      const p = o.frame(minute(i) + ms).get(1);
      if (p.state === 'walk' || p.hidden || p.state === 'visit') {
        assert.deepEqual(o.workers(), []);
        activity.add(p.hidden ? 'outside' : p.activity ?? p.state);
      }
    }
  }
  for (const act of ['walk', 'outside', 'meeting', 'telecube', 'nap', 'play']) assert.ok(activity.has(act), act);
  assert.equal(o.meetings.length, 0);
});
