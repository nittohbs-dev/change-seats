import { createMeeting } from './office-meeting.js';
import { TURN_MS, hash32 } from './office-nav.js';

// 日常の打ち合わせ。実際の投稿・計測結果や、デモのサンプル値とは切り離す。
const topics = [
  {
    invitation: '次の写真、どこで撮ろう？',
    lines: ['窓ぎわから撮ってみる？', '街並みも少し入れたいね', '机の高さからならどうかな', 'じゃあ、構図を試してみよう'],
    closing: '窓ぎわを見てくるね！',
  },
  {
    invitation: '投稿の下書きを一緒に読もう',
    lines: ['最初の一文、少し長いかな？', '二つに分けてみようか', '写真の説明は後にしよう', 'うん、これなら読みやすいね'],
    closing: '下書きを直しておくね！',
  },
];

// 机の上の見開き資料。推移を表す挿絵だけを使い、数値や個人情報は印刷しない。
function makeReport(THREE, k, scene) {
  const root = new THREE.Group();
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const c = canvas.getContext('2d');
  function rect(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  rect(0, 0, 512, 320, '#faf9ee');
  rect(252, 0, 8, 320, '#d4dace');
  for (const x of [22, 280]) {
    rect(x, 23, 142, 17, '#155867');
    for (const y of [56, 255, 276]) rect(x, y, 200, 7, '#a4bbc3');
    [54, 104, 68, 126, 100].forEach((h, n) => {
      const height = x > 250 ? 162 - h : h;
      rect(x + 40 * n, 222 - height, 27, height, n % 2 ? '#ee914e' : '#1aab98');
    });
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const book = new THREE.Mesh(new THREE.BoxGeometry(0.52 * k, 0.025 * k, 0.34 * k),
    new THREE.MeshStandardMaterial({ map, roughness: 1 }));
  root.add(book);
  scene.add(root);
  return root;
}

export function createDiscussion({ THREE, k, scene, nav, figures, posesAt, camera }) {
  let current, report;
  const returning = new Map();

  // 自席から向かう途中で相談を中断したら、歩いてきた道を引き返す。
  // 別室から来た人や既に着席した人は会話の残り時間だけ飛ばし、元の帰り道を使う。
  function returningPose(id, now) {
    const { plan, started, cut, turn } = returning.get(id);
    const elapsed = (now - started) / 1000;
    if (turn != null && elapsed >= turn) {
      const pose = plan.pose(id, 2 * turn - elapsed);
      if (pose.state === 'walk') return { ...pose, yaw: pose.yaw + Math.PI };
      if (pose.state === 'standup') return { ...pose, state: 'sitdown' };
      if (pose.state === 'visit') return { ...pose, t: pose.duration - pose.t };
      return pose;
    }
    return plan.pose(id, elapsed < cut ? elapsed : elapsed + plan.leave - cut);
  }

  function finish(now = current?.last, returnHome = !!current?.topic) {
    if (!current) return;
    const { ids, members, onEnd, demo, plan, started, until } = current;
    if (returnHome) {
      const elapsed = Math.max(0, (now - started) / 1000);
      const cut = Math.min(plan.leave, Math.max(plan.arrive, elapsed));
      ids.forEach((id, i) => {
        if (figures.get(id) !== members[i]) return;
        const turn = elapsed < plan.arrive && plan.pose(id, 0).state === 'sit' ? elapsed : null;
        returning.set(id, { member: members[i], plan, started, cut, turn, until });
      });
    }
    current = null;
    for (const member of members) {
      member.consulting = false;
      member.meetingLine = '';
    }
    if (report) report.visible = false;
    if (demo) camera('restore');
    onEnd?.();
  }
  function busy(member) {
    return member.battling || member.taskLine || member.tourLine || member.notice || member.shotTime != null || member.print;
  }
  function start(ids, room, started, demo, onEnd, routine = false) {
    if (current && (routine || !current.topic)) return false;
    if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1] || !Number.isFinite(started)) return false;
    const members = ids.map(id => figures.get(id));
    if (members.some(m => !m || m.battling || m.tourLine || m.taskLine)) return false;
    if (routine && members.some(m => busy(m) || m.root?.visible === false || m.anger?.visible || m.lids?.visible)) return false;
    const initial = new Map(posesAt(started));
    for (const id of ids) {
      const p = initial.get(id);
      if (routine && (p?.kaiju || p?.angry || p?.hidden || p?.state === 'fight')) return false;
      const home = returning.get(id);
      if (home && home.member === figures.get(id) && started < home.until) {
        if (routine) return false;
        initial.set(id, returningPose(id, started));
      }
      if (current?.ids.includes(id)) initial.set(id, current.plan.pose(id, (started - current.started) / 1000));
    }
    const plan = createMeeting(nav, ids[0], ids[1], k, room, initial);
    if (!plan) return false;
    if (current) finish(started);
    for (const id of ids) returning.delete(id);
    const until = Math.ceil((started + plan.duration * 1000) / TURN_MS) * TURN_MS;
    const topic = routine ? topics[hash32(started, ...ids) % topics.length] : null;
    current = { ids, members, plan, room, started, demo, onEnd, topic, last: started, until, phase: '',
      likes: demo ? 24 : 0, followers: demo ? 6 : 0 };
    return true;
  }
  function receive(event, now) {
    const { seatId, avatar, partnerSeatId, partnerAvatar, analysisStartedAt: at, kind, delta } = event;
    // 呼び出し側の activity.receive が検証した実通知を優先。単独の撮影・投稿・分析でも会話を止める。
    if (current?.topic) finish(now);
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(partnerSeatId) || !Number.isSafeInteger(seatId)
        || figures.get(seatId)?.character !== avatar || figures.get(partnerSeatId)?.character !== partnerAvatar
        || !['ANALYZING', 'MEASURED', 'LIKES', 'FOLLOWERS'].includes(kind)) return;
    if (!current && kind === 'ANALYZING' && Math.abs(now - at) < 5000) {
      start([seatId, partnerSeatId], hash32(at, seatId, partnerSeatId) % 3, at, false);
    }
    if (!current || current.demo || current.started !== at || current.ids[0] !== seatId || current.ids[1] !== partnerSeatId) return;
    if (kind === 'LIKES') current.likes = delta;
    if (kind === 'FOLLOWERS') current.followers = delta;
  }

  function valid(group) {
    return group.ids.every((id, i) => figures.get(id) === group.members[i]);
  }

  // 参加者は次の通常ターンまで散歩・喧嘩の候補から外す。怪獣戦の参加者は元の出勤名簿で決める。
  function participants(list, now, battle) {
    if (battle) {
      finish(now, false);
      returning.clear();
      return list;
    }
    if (current && (!valid(current) || now >= current.started + current.plan.duration * 1000 ||
        (current.topic && current.members.some(busy)))) {
      finish(now, !!current.topic || valid(current));
    }
    for (const [id, home] of returning) {
      if (now >= home.until || figures.get(id) !== home.member) returning.delete(id);
    }
    if (!current && !returning.size) return list;
    return list.map(item => {
      const until = current?.ids.includes(item.id) ? current.until : returning.get(item.id)?.until;
      return until == null ? item : { id: item.id, since: until };
    });
  }

  function apply(poses, now) {
    for (const id of returning.keys()) {
      if (poses.has(id)) poses.set(id, returningPose(id, now));
    }
    if (!current) return;
    current.last = now;
    const { members, plan, room, started, demo, topic, likes, followers } = current;
    const time = Math.max(0, (now - started) / 1000);
    for (const [id, pose] of poses) poses.set(id, plan.pose(id, time, pose) ?? pose);
    const talking = time >= plan.arrive && time < plan.leave;
    const phase = time < plan.arrive - 1.3 ? 'out' : time < plan.leave + 0.6 ? 'talk' : 'back';
    if (phase !== current.phase) {
      current.phase = phase;
      if (demo) camera(phase, plan.center, room);
    }
    if (talking && !report) report = makeReport(THREE, k, scene);
    if (report) {
      report.visible = talking;
      const { x, y, height } = plan.center;
      report.position.set(x, height + 0.018 * k, -y);
      report.rotation.y = Math.PI / 2;
    }
    const prefix = demo ? '見本 ｜ ' : '';
    const roomName = room ? 'テレキューブ' : '会議室';
    let speaker = 0, line = '';
    if (talking) {
      const part = Math.floor(4 * (time - plan.arrive) / (plan.leave - plan.arrive));
      speaker = part % 2;
      line = topic ? topic.lines[part] : [
        '投稿の反応を見てみよう',
        likes ? '♥ いいねが' + likes.toLocaleString('ja-JP') + '件増えたよ' : 'リーチと保存数を確認しよう',
        followers ? 'フォロワー＋' + followers.toLocaleString('ja-JP') + '人！' : 'フォローの変化も見よう',
        demo ? '次は質問から始めよう！' : '次の投稿に活かそう！',
      ][part];
    } else if (time < plan.arrive) {
      speaker = time < 2.6 ? 0 : 1;
      line = speaker ? roomName + 'で相談しよう' : topic?.invitation ?? '2人で投稿を分析します！';
    } else if (time < plan.leave + 2.8) line = topic?.closing ?? '分析おつかれさま！';
    members.forEach((member, i) => {
      member.consulting = true;
      member.meetingLine = speaker === i && line ? prefix + line : '';
    });
  }

  return {
    startDemo: (ids, room, now, onEnd) => start(ids, room, now, true, onEnd),
    startRoutine: (ids, room, now) => start(ids, room, now, false, undefined, true),
    routine: () => !!current?.topic,
    active: () => !!current,
    testing: () => !!current?.demo,
    finish, participants, apply, receive,
  };
}
