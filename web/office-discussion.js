import { createMeeting } from './office-meeting.js';
import { createDeskReports, reportLines } from './office-report.js';
import { weeklyLines } from './office-strategy.js';
import { TURN_MS, hash32 } from './office-nav.js';

// 日常の打ち合わせ。実際の投稿・計測結果や、デモのサンプル値とは切り離す。
const topics = [
  {
    invitation: '次の写真、どこで撮ろう？',
    lines: [
      { base: '窓ぎわから撮ってみる？', S: '窓ぎわ、今ちょうど光が入るよ', N: '窓を額縁に見立ててみない？' },
      { base: '街並みも少し入れたいね', T: '逆光なら横から撮るのはどう？', F: 'うん、光がやわらかくていいね' },
      { base: '机の高さからならどうかな', E: '誰かにモデルを頼んでみようか', I: '撮りたい角度を描いてみたよ',
        variants: { A: 'まず窓の横から撮ってみるよ', T: '窓の横からの一枚も比べてみない？' } },
      { base: 'じゃあ、構図を試してみよう', J: 'じゃあ、まずは窓の横からね', P: 'いろんな角度を試してみよう！',
        variants: { A: 'じゃあ、次はこっちの角度を任せて！', T: '撮れたら一緒に見比べようか？' } },
    ],
    closing: '窓ぎわを見てくるね！',
  },
  {
    invitation: '投稿の下書きを一緒に読もう',
    lines: [
      { base: '最初の一文、少し長いかな？', T: '最初の一文に要点が二つあるね', F: '出だしで読む人が迷わないかな？' },
      { base: '二つに分けてみようか', S: 'この読点で区切ると読みやすいよ', N: '冒頭を短い問いかけにするのは？' },
      { base: '写真の説明は後にしよう', J: 'じゃあ、写真の説明は次の段落に', P: 'もう一案、書き出してみようか',
        variants: { A: 'いいね、さっそく書き直してみる！', T: '書き直したら、もう一度読んでくれる？' } },
      { base: 'うん、これなら読みやすいね', E: 'みんなにも読んでもらおうよ', I: '一度通して読んでみるね',
        variants: { A: 'うん、仕上げの確認は任せて！', T: 'うん、読みづらいところを一緒に探そう' } },
    ],
    closing: '下書きを直しておくね！',
  },
];

function routineReply(topic, part, profile) {
  const line = topic.lines[part];
  if (!profile) return line.base;
  return line.variants?.[profile.variant] ?? line[profile.focus] ?? line[profile.decision]
    ?? line[profile.social] ?? line[profile.approach] ?? line.base;
}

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

const reviewKinds = new Set(['ANALYZING', 'MEASURED', 'LIKES', 'FOLLOWERS', 'REEL_ANALYZING', 'REEL_ANALYZED']);
const proposals = {
  nukumo: '次、誰の挑戦を撮ろか？',
  komugi: '仲間のツッコミも見せたいな',
  momone: '次は表情のアップからどう？',
  shizuku: '最初の一言、短くしてみよか',
  ren: '冒頭を変えて比べましょう',
  marin: '明るい写真から始めてみよ',
};
const count = n => Number.isSafeInteger(n) && n >= 0;
const number = n => n.toLocaleString('ja-JP');

// 古い投稿の数字を今回の増加数と混同しない。会話にはテレビで読める数値か、
// 実際の計測イベントで通知された差分だけを使う。
function reviewLine(group, beat, results) {
  const post = results?.post ?? results?.posts?.[0];
  const kind = post?.kind === 'REEL' ? 'リール' : '写真';
  const solo = group.ids.length === 1;
  switch (beat) {
    case 0: return solo ? 'テレビで反応を確認しよ' : 'テレビの集計、一緒に見よか';
    case 1: return count(post?.views) ? kind + 'の閲覧は' + number(post.views) + '回' : '何回見てもらえたかな？';
    case 2:
      if (group.likes) return '♥ 写真のいいねが' + number(group.likes) + '件増えたよ';
      if (count(post?.saved)) return kind + 'の保存は' + number(post.saved) + '件';
      if (count(post?.likes)) return kind + 'にいいね' + number(post.likes) + '件';
      return '保存やシェアも見とこ';
    case 3:
      if (group.followers) return 'フォロワー＋' + number(group.followers) + '人！';
      if (count(results?.followers)) return 'フォロワーは' + number(results.followers) + '人';
      return 'フォローの推移も追いたいな';
    case 4: return proposals[group.members[0].character] ?? '次は何を試そう？';
    case 5: return solo ? '次の企画にメモしとこ' :
      group.members[1].character === 'ren' ? '次の反応と比較しましょう' : 'ええやん、次も比べよ！';
  }
}

function occupied(member) {
  return member.battling || member.taskLine || member.tourLine || member.remoteShot || member.shotTime != null ||
    member.print || (member.notice && !reviewKinds.has(member.notice.kind));
}

// 操作するのは会議机の両側にある8脚だけ。使う側の通路だけ開け、
// 行き帰りが終わるたびにモデル本来の位置へ戻す。座席レイアウトは変更しない。
function conferenceChairs(model) {
  const rows = [[17, 16, 15, 19], [12, 13, 14, 18]].map(ids => ids.map((id, index) => {
    const pos = model?.getObjectByName('mat_chair_' + id)?.position;
    return pos && { pos, x: pos.x, z: pos.z, sideStep: index === 1 ? 1.8 : 0 };
  }).filter(Boolean));
  let last = [0, 0];
  return (poses) => {
    const amounts = [0, 0];
    if (poses) for (const pose of poses.values()) {
      if (pose.aisle) amounts[pose.tvSide === -1 ? 0 : 1] = pose.aisle;
    }
    for (const [i, n] of amounts.entries()) {
      if (n === last[i]) continue;
      const t = n * n * (3 - 2 * n);
      for (const { pos, x, z, sideStep } of rows[i]) {
        pos.x = x + t * sideStep;
        pos.z = z + (i === 0 ? 2.35 : -2.35) * t;
      }
    }
    last = amounts;
  };
}

export function createDiscussion({ THREE, k, scene, model, nav, figures, posesAt, camera, tvResults, showMeeting }) {
  let current, report, pending, lastReview = -Infinity;
  let review, delayed, lastMeeting = -Infinity;
  let shownPoses, shownAt;
  const chairs = conferenceChairs(model);
  const deliveries = createDeskReports(figures);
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
    const recipient = current.delivery?.recipient[1];
    if (current.weekly) showMeeting?.(false);
    current = null;
    chairs();
    for (const member of recipient ? [...members, recipient] : members) {
      member.consulting = false;
      member.tvMeeting = false;
      member.meetingLine = '';
    }
    if (report) report.visible = false;
    if (demo) camera('restore');
    onEnd?.();
  }
  function busy(member) {
    return member.battling || member.taskLine || member.tourLine || member.notice || member.shotTime != null || member.print;
  }
  function start(ids, room, started, { demo = false, onEnd, routine = false, tv = false, delivery }) {
    if ((current && (routine || !current.topic)) || (pending && routine)) return false;
    if (!Array.isArray(ids) || (ids.length !== 2 && !((tv || delivery) && ids.length === 1)) ||
        ids[0] === ids[1] || !Number.isFinite(started)) return false;
    const members = ids.map(id => figures.get(id));
    if (members.some(m => !m || m.battling || m.tourLine || m.taskLine)) return false;
    if (routine && members.some(m => busy(m) || m.root?.visible === false || m.anger?.visible || m.lids?.visible)) return false;
    // 自席の当番は nav.poses の通常の散歩ルートから外れている。
    // 招集直前に表示していた姿があれば、そこから立ち上がる。
    const initial = new Map((tv || delivery) && Math.abs(started - shownAt) < 500 ? shownPoses : posesAt(started));
    for (const id of ids) {
      const p = initial.get(id);
      if ((routine || tv || delivery) && (p?.kaiju || p?.angry || p?.hidden || p?.state === 'fight')) return false;
      const home = returning.get(id);
      if (home && home.member === figures.get(id) && started < home.until) {
        if (routine) return false;
        initial.set(id, returningPose(id, started));
      }
      if (current?.ids.includes(id)) initial.set(id, current.plan.pose(id, (started - current.started) / 1000));
    }
    const desk = delivery && nav.seats.get(delivery.recipient[0]);
    if (delivery && !desk?.reserved) return false;
    const plan = createMeeting(nav, ids[0], ids[1], k, room, initial, tv, desk);
    if (!plan) return false;
    if (current) finish(started);
    for (const id of ids) returning.delete(id);
    const until = Math.ceil((started + plan.duration * 1000) / TURN_MS) * TURN_MS;
    const topic = routine ? topics[hash32(started, ...ids) % topics.length] : null;
    current = { ids, members, plan, room, started, demo, onEnd, topic, tv, delivery, last: started, until, phase: '',
      likes: demo ? 24 : 0, followers: demo ? 6 : 0 };
    return true;
  }
  // 週間会議の確定はサーバーが判定。金曜に不在なら次の分析枠にも同じ手順を使う。
  // 開始通知のない古い記録を再入室で再生せず、同じ集計を二度読み上げない。
  function receiveMeeting(meeting, now) {
    const at = meeting?.measuredAt;
    const source = pending ?? review;
    if (!source || !count(at) || at <= lastMeeting || Math.abs(now - at) > 300000 ||
        Math.abs(at - source.at) > 180000) return;
    lastMeeting = at;
    const lines = weeklyLines(meeting);
    if (pending) pending.weekly = lines;
    else if (current?.tv && (current.beat ?? 0) === 0) {
      current.weekly = lines;
      current.beat = undefined;
      showMeeting?.(true);
    } else {
      // 通常の分析が進んだ後に届いた記録は、社長への報告を優先してから相談する。
      delayed = { ...source, weekly: lines, expires: now + 180000 };
    }
  }
  // 写真とリールの集計は独立して届く。同じ枠の最初の一報で1回だけ招集し、
  // 写真側の担当ペアが届くのを少し待つ。競合中は本人の撮影・投稿や戦闘を優先。
  function gather(now) {
    if (!pending || now < pending.ready || current) return;
    if (now > (pending.expires ?? pending.at + 90000)) { pending = null; return; }
    const { at, lead, partner, likes, followers, ready } = pending;
    pending.ready = now + 500;
    const analyst = figures.get(lead);
    if (!analyst || analyst.character !== pending.avatar || analyst.since > at) return;
    const available = [...figures.keys()].filter(id => {
      const m = figures.get(id);
      return !(m.crowned || m.since > at || m.root?.visible === false || m.anger?.visible || m.lids?.visible || occupied(m));
    });
    if (!available.length || (available.length === 1 && [...figures.values()].some(m => !m.crowned && m !== analyst) &&
        now - at < 12000)) return;
    const rank = id => id === lead ? -2 :
      id === partner && figures.get(id).character === pending.partnerAvatar ? -1 : hash32(at, id);
    const ids = available.sort((a, b) => rank(a) - rank(b) || a - b).slice(0, 2);
    if (!start(ids, 0, ready, { tv: true })) return;
    lastReview = at;
    current.likes = likes;
    current.followers = followers;
    review = pending;
    pending = null;
    if (review.weekly) {
      current.weekly = review.weekly;
      showMeeting?.(true);
    } else receiveMeeting(tvResults?.()?.meeting, now);
  }
  function receive(event, now) {
    const { seatId, avatar, partnerSeatId, partnerAvatar, kind, delta } = event;
    const at = kind === 'REEL_ANALYZING' || kind === 'REEL_ANALYZED' ? event.at : event.analysisStartedAt;
    if (current?.topic) finish(now);
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(seatId) || !reviewKinds.has(kind)) return;
    if (figures.size && figures.get(seatId)?.character !== avatar) return;
    if (partnerSeatId != null && (!Number.isSafeInteger(partnerSeatId) || partnerSeatId === seatId ||
        (figures.size && figures.get(partnerSeatId)?.character !== partnerAvatar))) return;
    // 見本の相談中に実際の完了通知が届いたら、見本が終わってから報告する。
    deliveries.receive(event, now);
    if (kind === 'ANALYZING' || kind === 'REEL_ANALYZING') {
      if (Math.abs(now - at) > 45000 || at - lastReview < 300000 || current?.demo) return;
      if (!pending || at - pending.at >= 300000) {
        pending = { at, lead: seatId, avatar, ready: at + 2000, likes: 0, followers: 0 };
      }
      if (kind === 'ANALYZING') {
        pending.lead = seatId;
        pending.avatar = avatar;
        pending.partner = partnerSeatId;
        pending.partnerAvatar = partnerAvatar;
        if (partnerSeatId != null) pending.ready = at;
      }
      gather(now);
      return;
    }
    const group = current?.tv ? current : pending;
    if (!group || Math.abs(at - (current?.tv ? lastReview : pending.at)) > 300000 || !count(delta)) return;
    if (kind === 'LIKES') group.likes = delta;
    if (kind === 'FOLLOWERS') group.followers = delta;
  }

  function valid(group) {
    const recipient = group.delivery?.recipient;
    return (!recipient || figures.get(recipient[0]) === recipient[1]) &&
      group.ids.every((id, i) => figures.get(id) === group.members[i]);
  }

  // 参加者は次の通常ターンまで散歩・喧嘩の候補から外す。怪獣戦の参加者は元の出勤名簿で決める。
  function participants(list, now, battle) {
    if (battle) {
      pending = review = delayed = null;
      deliveries.clear();
      finish(now, false);
      chairs();
      returning.clear();
      return list;
    }
    if (current && (!valid(current) || now >= current.started + current.plan.duration * 1000 ||
        (current.topic && current.members.some(busy)) || ((current.tv || current.delivery) && current.members.some(occupied)) ||
        (current.delivery && occupied(current.delivery.recipient[1])))) {
      finish(now, !!current.topic || current.tv || !!current.delivery || valid(current));
    }
    for (const [id, home] of returning) {
      if (now >= home.until || figures.get(id) !== home.member) {
        returning.delete(id);
        if (!returning.size) chairs();
      }
    }
    if (pending) gather(now);
    if (!current && !pending) deliveries.dispatch(now, delivery => {
      const participants = [...delivery.members, delivery.recipient[1]];
      if (participants.some(m => occupied(m) || m.root?.visible === false || m.anger?.visible || m.lids?.visible)) return false;
      return start(delivery.ids, 0, now, { delivery });
    });
    if (!current && !pending && delayed) {
      pending = { ...delayed, ready: now };
      delayed = null;
      gather(now);
    }
    if (!current && !returning.size) return list;
    return list.map(item => {
      const until = current?.ids.includes(item.id) ? current.until : returning.get(item.id)?.until;
      return until == null ? item : { id: item.id, since: until };
    });
  }

  function apply(poses, now) {
    shownPoses = poses;
    shownAt = now;
    for (const id of returning.keys()) {
      if (poses.has(id)) poses.set(id, returningPose(id, now));
    }
    if (!current) {
      if (returning.size) chairs(poses);
      return;
    }
    current.last = now;
    const { members, plan, room, started, demo, topic, likes, followers, delivery } = current;
    const time = Math.max(0, (now - started) / 1000);
    for (const [id, pose] of poses) poses.set(id, plan.pose(id, time, pose) ?? pose);
    if (current.tv || returning.size) chairs(poses);
    const talking = time >= plan.arrive && time < plan.leave;
    const phase = time < plan.arrive - 1.3 ? 'out' : time < plan.leave + 0.6 ? 'talk' : 'back';
    if (phase !== current.phase) {
      current.phase = phase;
      if (demo) camera(phase, plan.center, room);
    }
    if (delivery) {
      const [id, receiver] = delivery.recipient;
      const elapsed = time - plan.arrive;
      const beat = Math.floor(elapsed / 4);
      if (talking && beat < 3 && current.beat !== beat) {
        current.beat = beat;
        current.comment = reportLines(delivery, tvResults?.())[beat];
      }
      receiver.consulting = talking;
      receiver.meetingLine = talking && beat === 3 ? '報告ありがとう！' : '';
      if (talking && poses.has(id)) poses.get(id).listening = elapsed;
      members.forEach((member, i) => {
        member.consulting = true;
        member.tvMeeting = false;
        const speaking = talking && beat < 3 && i === beat % members.length;
        const p = poses.get(delivery.ids[i]);
        if (p?.activity === 'report') p.speaking = speaking;
        member.meetingLine = speaking ? current.comment : !i && elapsed < 0 ? '集計結果を報告してきます！' : '';
      });
      return;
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
    if (current.tv) {
      if (talking) {
        const beat = Math.floor((time - plan.arrive) / 4);
        speaker = beat % members.length;
        if (current.beat !== beat) {
          current.beat = beat;
          current.comment = current.weekly?.[beat] ?? reviewLine(current, beat, tvResults?.());
        }
        line = current.comment;
      } else if (time < plan.arrive) {
        speaker = time < 3 || members.length === 1 ? 0 : 1;
        line = speaker ? 'テレビの前に集合や！' : current.weekly ? '週間戦略を相談しよ' : '会議室で投稿を分析しよ';
      } else if (time < plan.leave + 2.8) line = '次の投稿に活かそう！';
    } else if (talking) {
      const part = Math.floor(4 * (time - plan.arrive) / (plan.leave - plan.arrive));
      speaker = part % 2;
      line = topic ? routineReply(topic, part, members[speaker].personality) : [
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
      member.tvMeeting = current.tv;
      member.meetingLine = speaker === i && line ? prefix + line : '';
    });
  }

  return {
    startDemo: (ids, room, now, onEnd) => start(ids, room, now, { demo: true, onEnd }),
    startRoutine: (ids, room, now) => start(ids, room, now, { routine: true }),
    routine: () => !!current?.topic,
    active: () => !!current,
    testing: () => !!current?.demo,
    finish, participants, apply, receive, receiveMeeting,
  };
}
