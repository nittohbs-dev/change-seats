import { TURN_MS, hash32 } from './office-nav.js';
import { createExchangePaths } from './office-exchange-paths.js';

// 出入口を通過するのは15秒と45秒。最長の往路は姫路の西端から約13.1秒。
const CROSS = 15, TALK = 20.5, END = TURN_MS / 1000;
const talks = {
  komorebi: [
    ['ここがうわさの木の席？', 'そう！ 葉っぱの下が特等席。', '木漏れ日が気持ちいいなあ。', '次はここで一緒に考えよう！'],
    ['気分転換するならどこ？', 'あの窓際、空が広く見えるよ。', 'お昼のあとに寄ってみようかな。', 'じゃあコーヒーいれて待ってる！'],
    ['今度の写真、何を写そう？', '木を囲んで働く様子はどう？', '入口からならみんなが入るね。', 'うん、枝まで入れよう！'],
    ['ちょっと相談してもいい？', 'もちろん。どこで迷ってる？', '資料の最初の一行が決まらなくて。', '伝えたいことを一緒に整理しよう。'],
  ],
  himeji: [
    ['姫路に遊びに来たよ！', 'ようこそ。窓からお城が見えるよ。', 'どのあたり？', '一緒に窓際まで行こうか。'],
    ['このラウンジ、落ち着くね。', 'ちょっと話したい時にちょうどいいよ。', '次の打ち合わせはここにしよう！', 'いいね、みんなにも声をかけよう。'],
    ['ひと息つきに来ました。', 'おつかれさま！ お茶にする？', 'ありがとう。最近どう？', 'ちょうど聞いてほしい話があって。'],
    ['仕事場の紹介、何から始めよう？', 'いつもの一日を追ってみる？', '朝は姫路、午後はこもれびとか？', '両方のいいところを見せられるね。'],
  ],
};

export function exchangePair(data, now) {
  const turn = Math.floor(now / TURN_MS);
  const start = turn * TURN_MS;
  // 怪獣戦中は姫路の集合演出を優先。専用席は従来通り自席で報告を受ける。
  if (data.kaiju != null) return null;
  // サーバー時刻で4分ごとに順番を抽選し、各オフィスを1回ずつ訪問する。残りの2分は各自で過ごす。
  const block = Math.floor(turn / 4);
  const [treeAt, himejiAt] = [0, 1, 2, 3].sort((a, b) => hash32(block, a, 59) - hash32(block, b, 59));
  const toTree = turn % 4 === treeAt;
  if (!toTree && turn % 4 !== himejiAt) return null;

  const roster = data.seats.filter(s => s.state !== 'free' && (s.since ?? 0) <= start && !s.crowned);
  const himeji = roster.filter(s => s.id >= 1 && s.id <= 24);
  const tree = roster.filter(s => s.id >= 101 && s.id <= 124);
  if (!himeji.length || !tree.length) return null;
  const hosts = toTree ? tree : himeji, guests = toTree ? himeji : tree;
  // 全組み合わせを一巡するたびに両室の順番を引き直す。名簿の並びや誰の端末かには依存しない。
  const cycle = Math.floor(block / (hosts.length * guests.length));
  const rank = seat => hash32(cycle, Number(toTree), seat.id, 61);
  const order = (a, b) => rank(a) - rank(b) || a.id - b.id;
  const index = block % guests.length;
  const guest = guests.sort(order)[index];
  const host = hosts.sort(order)[(index + Math.floor(block / guests.length)) % hosts.length];
  const office = toTree ? 'komorebi' : 'himeji';
  const lines = talks[office][hash32(guest.id, host.id, turn, 57) % talks[office].length];
  return { start, guest, host, office, lines };
}

function route(points, k) {
  let length = 0;
  const legs = [];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1];
    const dx = points[i][0] - x, dy = points[i][1] - y;
    const meters = Math.hypot(dx, dy) / k;
    if (meters < 1e-5) continue;
    legs.push({ x, y, dx, dy, meters, from: length, yaw: Math.atan2(dx, -dy) });
    length += meters;
  }
  return { legs, length, time: length / 1.4, end: points.at(-1) };
}

function walk(path, elapsed, returning) {
  const d = Math.max(0, Math.min(path.length, elapsed * 1.4));
  const leg = path.legs.find(l => d <= l.from + l.meters) ?? path.legs.at(-1);
  const f = (d - leg.from) / leg.meters;
  return { x: leg.x + leg.dx * f, y: leg.y + leg.dy * f, yaw: leg.yaw + (returning ? Math.PI : 0),
    state: 'walk', t: 0, phase: (returning ? -d : d) / .7 * Math.PI, line: '' };
}

function atDesk(seat, path, elapsed, returning) {
  if (elapsed >= 0) return walk(path, elapsed, returning);
  if (elapsed <= -1) return null;
  return { x: seat.x, y: seat.y, yaw: seat.rot, phase: 0, line: '',
    state: returning ? 'sitdown' : 'standup', t: 1 + elapsed };
}

function greeting(from, to, elapsed, speaker, pair) {
  const beat = Math.floor((elapsed - TALK) / ((END - TALK * 2) / 4));
  const line = beat >= 0 && beat < 4 && beat % 2 === speaker ? pair.lines[beat] : '';
  return { x: from[0], y: from[1], yaw: Math.atan2(to[0] - from[0], from[1] - to[1]),
    state: 'idle', phase: 0, t: elapsed, talking: true, line };
}

// 経路探索は着席者が変わったときと1分の区切りだけ。往復は同じ道を逆向きにたどる。
export function createExchange(office, nav, seats, k) {
  let paths, data, start, plan;
  const routes = () => paths ??= createExchangePaths(office, nav, seats);
  function prepare(now) {
    plan = null;
    const pair = exchangePair(data, now);
    if (!pair) return;
    const receiving = pair.office === office;
    const local = receiving ? pair.host : pair.guest;
    const points = receiving ? routes().welcome(local.id) : routes().exit(local.id);
    if (!points?.length || !seats.has(local.id)) return;
    plan = { pair, receiving, local, path: route(points, k), entry: route(routes().enter, k) };
  }
  function frame(now) {
    if (!data) return null;
    const turn = Math.floor(now / TURN_MS);
    if (turn !== start) { start = turn; prepare(now); }
    if (!plan) return null;
    const { pair, receiving, local, path, entry } = plan;
    const elapsed = (now - pair.start) / 1000, returning = elapsed >= END / 2;
    const t = Math.min(elapsed, END - elapsed);
    const seat = seats.get(local.id);
    let pose, visitor = null;
    if (!receiving) {
      pose = t >= CROSS ? { state: 'idle', hidden: true, line: '' }
        : atDesk(seat, path, t - CROSS + path.time, returning);
      if (pose?.state === 'walk' && t > CROSS - 2.7) pose.line = returning ? 'ただいま！'
        : (office === 'himeji' ? 'こもれびに行ってきます！' : '姫路に行ってきます！');
    } else {
      const arrive = CROSS + entry.time;
      pose = t < arrive ? atDesk(seat, path, t - arrive + path.time, returning)
        : greeting(path.end, entry.end, elapsed, 1, pair);
      if (t >= CROSS) visitor = t < arrive ? walk(entry, t - CROSS, returning)
        : greeting(entry.end, path.end, elapsed, 0, pair);
    }
    return { localId: local.id, pose, guest: receiving ? pair.guest : null, visitor };
  }
  return {
    setRoster(map) { data = map; start = undefined; },
    frame,
  };
}
