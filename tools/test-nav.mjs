// 分身の動き（web/office-nav.js）の試験。実行: node tools/test-nav.mjs
//  1. すべての「席 × ルート」の道が、家具を貫通しないか
//  2. 同時に同じルートを歩く分身がいないか／1人が同時に2か所にいないか／1ターンに収まるか
//  3. 別々に作った計算（別の端末を想定）で、同じ時刻なら同じ位置になるか
//  ほか：喧嘩・怪獣戦・ゾンビ襲来（誰かの喧嘩が 1/199 できっかけになる）の流れ
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { OfficeNav, TURN_MS, KAIJU, ZOMBIE, FIGHT_S, hash32, teamWins, speechAt, SPEECH_SLOT_S, SPEECH_SHOW_S, TELECUBES, telecubePose } from '../web/office-nav.js';
import { LINES } from '../web/office-lines.js';

const read = (f) => JSON.parse(readFileSync(new URL('../web/' + f, import.meta.url), 'utf8'));
const layout = read('office-layout.json'), seatsData = read('office-seats.json');
const nav = new OfficeNav(layout, seatsData);
let failed = 0;
const check = (ok, msg) => { console.log((ok ? 'OK   ' : 'NG   ') + msg); if (!ok) failed++; };

// ---- 0. ルートと席の準備 ----
console.log('ルート:'); for (const r of nav.routes) console.log(`  ${r.id} ${r.name}: 目的地 ${r.points.length} 点`);
check(nav.routes.length >= seatsData.seats.length, `席数以上のルートがある（${nav.routes.length}本）`);
const reserved = seatsData.seats.filter(s => s.reserved);
check(seatsData.seats.length === 25 && reserved.length === 1 && reserved[0].id === 25 && reserved[0].group === 'D' &&
  seatsData.seats.every((s, i) => s.id === i + 1), '一般席1～24と専用席25がある');
const [west] = reserved, [x0, y0, x1, y1] = layout.anchors.desk1;
check(west && west.x > x0 && west.x < x1 && west.y > y0 && west.y < y1 &&
  Math.abs(west.rot - Math.PI / 2) < 0.001 && layout.items.some(it => it.kind === 'chair' &&
    it.x0 < west.x && west.x < it.x1 && it.y0 < west.y && west.y < it.y1),
  '専用席はくつろぎスペースに近い西のL字デスクの椅子にあり、東の天板に向く');
const noStand = [...nav.stands].filter(([, p]) => !p).map(([id]) => id);
check(noStand.length === 0, `すべての席に、椅子から立つ場所がある（なし: ${noStand.join(',') || '0席'}）`);

// ---- 1. 貫通しないか ----
let pairs = 0, noPath = [], touching = 0, minClear = Infinity, missedDoor = 0;
const rects = layout.items;
const distToRects = (x, y) => Math.min(...rects.map((it) => Math.hypot(Math.max(it.x0 - x, 0, x - it.x1), Math.max(it.y0 - y, 0, y - it.y1))));
for (const seat of seatsData.seats) {
  for (const rt of nav.routes) {
    const p = nav.pathFor(seat.id, rt.id);
    pairs++;
    if (!p) { noPath.push(`${seat.id}×${rt.id}`); continue; }
    let crossings = 0;
    // 椅子から立つ最初の区間と、座る最後の区間は、自分の椅子の中を通るので除く
    for (let k = 1; k < p.pts.length - 2; k++) {
      const [a, b] = [p.pts[k], p.pts[k + 1]];
      // 会議室と外出の往復では、東のロビーの開口部（y=19）を通る。
      if ((a[1] < 19) !== (b[1] < 19)) {
        const x = a[0] + (b[0] - a[0]) * (19 - a[1]) / (b[1] - a[1]);
        if (x > 20 && x < 27) crossings++;
      }
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
      for (let i = 0; i <= n; i++) {
        const x = a[0] + (b[0] - a[0]) * i / n, y = a[1] + (b[1] - a[1]) * i / n;
        const d = distToRects(x, y);
        minClear = Math.min(minClear, d);
        if (d <= 0) touching++;
      }
    }
    if ((rt.activity === 'meeting' || rt.activity === 'outside') && crossings !== 2) missedDoor++;
  }
}
check(missedDoor === 0, `会議室と外出ではどの席からも往復とも東のロビーの入口を通る（例外: ${missedDoor}組）`);
check(touching === 0, `道が家具・壁の中を通らない（家具の中を通った点: ${touching}。最も近づいた距離: ${minClear.toFixed(2)}）`);
check(noPath.length === 0, `すべての席×ルート（${pairs}組）に道がある（道なし: ${noPath.length}組 ${noPath.slice(0, 8).join(' ')}）`);
const longest = Math.max(...seatsData.seats.flatMap((s) => nav.routes.map((r) => nav.pathFor(s.id, r.id)?.len ?? 0)));
console.log(`     最長の道: ${(longest / nav.speed).toFixed(1)} 秒ぶん`);

// ---- 2. 同時に同じルートがないか ----
const ids = seatsData.seats.map((s) => s.id);
let overlap = 0, twice = 0, overrun = 0, walkers = 0, samples = 0, minGap = Infinity;
for (const subset of [ids, ids.filter((i) => i % 2), ids.slice(0, 5), ids.slice(0, 1)]) {
  const seated = subset.map((id) => ({ id, since: 0 }));
  for (let turn = 1000; turn < 1030; turn++) {
    const asg = nav.assignments(turn, subset);
    const rs = asg.map((a) => a.routeId), ss = asg.map((a) => a.seatId);
    if (new Set(rs).size !== rs.length) overlap++;
    if (new Set(ss).size !== ss.length) twice++;
    if (asg.some((a) => a.start + a.dur > TURN_MS / 1000)) overrun++;
    for (let t = 0; t < TURN_MS; t += 500) {
      const poses = nav.poses(turn * TURN_MS + t, seated);
      const moving = [...poses].filter(([, p]) => p.state !== 'sit');
      walkers += moving.length; samples++;
      for (let i = 0; i < moving.length; i++) for (let j = i + 1; j < moving.length; j++)
        minGap = Math.min(minGap, Math.hypot(moving[i][1].x - moving[j][1].x, moving[i][1].y - moving[j][1].y));
    }
  }
}
check(overlap === 0, `同じターンに、同じルートを歩く人がいない（重なり: ${overlap}）`);
check(twice === 0, `1人が同じターンに2つのルートを歩かない（重複: ${twice}）`);
check(overrun === 0, `すべての動きが1ターン（60秒）に収まる（はみ出し: ${overrun}）`);
console.log(`     平均で同時に動いている人: ${(walkers / samples).toFixed(1)} 人（歩いている人どうしが最も近づいた距離: ${minGap.toFixed(1)}）`);

// ---- 3. 別々に計算しても同じ動きか ----
const nav2 = new OfficeNav(read('office-layout.json'), read('office-seats.json'));
let diff = 0;
const seatedAll = ids.map((id) => ({ id, since: 0 }));
for (let t = 0; t < 5 * TURN_MS; t += 700) {
  const a = nav.poses(1700000000000 + t, seatedAll), b = nav2.poses(1700000000000 + t, seatedAll);
  for (const [id, p] of a) { const q = b.get(id); if (p.x !== q.x || p.y !== q.y || p.state !== q.state) diff++; }
}
check(diff === 0, `別々に作った計算でも、同じ時刻は同じ位置・同じ動きになる（違い: ${diff}）`);

// ---- 3a. 1人でも別室や外に出かける。目的地が壁の手前に置き換わっていないかも確認 ----
{
  const id = ids[0], solo = [{ id, since: 0 }], visits = new Map();
  const [x0, y0, x1, y1] = layout.anchors.modju;
  const inRoom = ({ activity, x, y }) => {
    if (activity === 'telecube') return TELECUBES.some(cube => x === cube.entry[0] && y === cube.entry[1]);
    if (activity === 'meeting') return x > 15 && x < 18 && y > 20 && y < 38;
    if (activity === 'outside') return x > 32 && y > 19 && y < 41;
    return x > x0 && x < x1 && y > y0 && y < y1;
  };
  const stops = nav.routes.filter((r) => r.activity);
  check(stops.length >= 4 && stops.every((r) => {
    const [x, y] = r.points.at(-1) ?? [];
    return inRoom({ activity: r.activity, x, y }) && nav.clear(x, y);
  }), 'すべての立ち寄り先が目的の部屋内または出口にあり、安全に立てる');
  for (let turn = 1000; turn < 1024; turn++) {
    const [plan] = nav.timeline(turn, [id]);
    if (!plan) continue;
    for (let sec = 0; sec < TURN_MS / 1000; sec++) {
      const m = nav.motion(plan, sec);
      if (m.state !== 'visit') continue;
      // 滞在の中間の時刻を求め、途中から表示した別の端末とも比較する。
      visits.set(m.activity, turn * TURN_MS + (sec - m.t + plan.dwell / 2) * 1000);
      break;
    }
  }
  check(['nap', 'play', 'meeting', 'outside', 'telecube'].every((a) => visits.has(a)), '1人でも24ターンで昼寝・遊び・会議・外出・テレキューブの訪問がすべて起こる');
  for (const [activity, at] of visits) {
    const p = nav.poses(at, solo).get(id);
    const back = nav.poses(Math.ceil(at / TURN_MS) * TURN_MS - 1, solo).get(id);
    check(p.state === 'visit' && p.activity === activity && Math.abs(p.t - p.duration / 2) < 0.001 &&
      inRoom(p) && !!p.hidden === (activity === 'outside') && isDeepStrictEqual(p, nav2.poses(at, solo).get(id)),
      `${activity} の滞在位置・動作・表示が別の端末と一致する`);
    check(back.state === 'sit' && !back.hidden && !nav.poses(at, []).has(id),
      `${activity} の後はターン内に席に戻り、途中で帰社した人は消える`);
    const alarm = nav.kaijuPlan(at, solo), member = alarm.items[0];
    const battle = nav.poses(at + KAIJU.CHARGE_S * 1000, solo, at).get(id);
    check(member?.moving && Math.hypot(member.from[0] - p.x, member.from[1] - p.y) < 0.5 &&
      battle.state === 'battle' && !battle.hidden && nav.poses(alarm.end + 1, solo, at).get(id).state === 'sit',
      `${activity} の途中に怪獣が現れたら滞在先から集合し、決着後に席に戻る`);
  }
}

// ---- 3b. 入口側のテレキューブ2室。通路上の経路に加え、扉から座面までの実際の描画位置も確認 ----
{
  const rooms = [
    { door: [9.49, 14.91], tabletop: [9.86, 15.02] },
    { door: [-3.45, 1.98], tabletop: [-3.07, 2.09] },
  ];
  const cubes = nav.visits.filter(r => r.activity === 'telecube');
  check(cubes.length === 2, '東側の2室それぞれに通常の訪問ルートがある');
  for (const [i, rt] of cubes.entries()) {
    const { door, tabletop } = rooms[i];
    // 通常の散歩・分析の打ち合わせ、どちらの姿勢でも同じ扉の内側を往復する。
    const [x, y] = rt.points.at(-1);
    const valid = [rt.seat, ...TELECUBES[i].seats].every(seat => {
      const pose = { x, y, yaw: seat[1] > y ? 0 : Math.PI, seat, duration: 10 };
      let crossings = 0, prev = telecubePose({ ...pose, t: 0 });
      for (let frame = 1; frame <= 500; ++frame) {
        const pt = telecubePose({ ...pose, t: frame / 50 });
        if (Math.hypot(pt.x - prev.x, pt.y - prev.y) > 0.2) return false;
        if (pt.x >= 27.21 && pt.x <= 27.6 && (pt.y <= door[0] || pt.y >= door[1])) return false;
        if (pt.x >= 28.87 && pt.y >= tabletop[0] && pt.y <= tabletop[1]) return false;
        if ((prev.x < 27.4) !== (pt.x < 27.4)) crossings++;
        if (frame === 250 && (Math.abs(pt.x - seat[0]) > 0.01 || Math.abs(pt.y - seat[1]) > 0.01 ||
            pt.sit !== 1 || pt.yaw !== pose.yaw || seat[2] !== 3.01)) return false;
        prev = pt;
      }
      return crossings === 2 && prev.sit === 0 && prev.x === x && prev.y === y;
    });
    check(valid, rt.name + 'は扉を通り、机をよけてソファに座り、同じ扉から出る');
    const turn = 2 * nav.visits.indexOf(rt);
    const everyone = ids.every(id => {
      const [plan] = nav.timeline(turn, [id]);
      if (!plan || plan.routeId !== rt.id) return false;
      const middle = plan.start + 1 + plan.path.dwellDist / nav.speed + plan.dwell / 2;
      const p = nav.motion(plan, middle);
      return p.state === 'visit' && p.activity === 'telecube' && telecubePose(p).sit === 1 &&
        nav.motion(plan, TURN_MS / 1000 - 0.001).state === 'sit';
    });
    check(everyone, rt.name + 'へ全席のどこからでも入室し、ターン内に自席へ戻る');
  }
}

// ---- 4. 途中で人が帰っても、他の人の動きがあまり変わらないか ----
let changed = 0, total = 0;
for (let turn = 2000; turn < 2030; turn++) {
  const full = nav.assignments(turn, ids), less = nav.assignments(turn, ids.filter((i) => i !== 7));
  for (const a of full) { if (a.seatId === 7) continue; total++; const b = less.find((x) => x.routeId === a.routeId); if (!b || b.seatId !== a.seatId) changed++; }
}
console.log(`     1人が帰った時に、他の人の割り当てが変わった割合: ${(100 * changed / Math.max(1, total)).toFixed(0)}%`);

// ---- 5. 吹き出し（セリフ） ----
const T0 = 1700000000000;
const heard = new Set(); let gaps = [], lastEnd = null, speakingMs = 0, spTotal = 0, badRange = 0, simult = 0, maxSimult = 0;
for (let t = 0; t < 6 * 3600 * 1000; t += 1000) {              // 6時間ぶん、1秒刻みで1人を観察
  const i = speechAt(T0 + t, 3, LINES.length);
  spTotal++;
  if (i >= LINES.length || i < -1) badRange++;
  if (i >= 0) { heard.add(i); speakingMs++; if (lastEnd !== null && t - lastEnd > 1000) gaps.push((t - lastEnd) / 1000); lastEnd = t; }
}
check(badRange === 0, `セリフの番号が範囲内（0〜${LINES.length - 1}）`);
check(heard.size >= LINES.length * 0.9, `${LINES.length}個のセリフのうち、6時間で ${heard.size} 個が選ばれる（ほぼ全部が出番を持つ）`);
check(speakingMs / spTotal > 0.03 && speakingMs / spTotal < 0.2, `話している時間の割合が適度（${(100 * speakingMs / spTotal).toFixed(1)}%）`);
const gmin = Math.min(...gaps), gmax = Math.max(...gaps);
check(gmax - gmin > 30, `話す間隔が不定期（最短 ${gmin.toFixed(0)} 秒 〜 最長 ${gmax.toFixed(0)} 秒）`);
for (let t = 0; t < 3600 * 1000; t += 1000) {                 // 21人が同時に話す人数
  let n = 0; for (const id of ids) if (speechAt(T0 + t, id, LINES.length) >= 0) n++;
  maxSimult = Math.max(maxSimult, n); simult += n;
}
console.log(`     21人のうち同時に話している人: 平均 ${(simult / 3600).toFixed(1)} 人、最大 ${maxSimult} 人。1回の表示は ${SPEECH_SHOW_S} 秒`);
let sdiff = 0;
for (let t = 0; t < 600000; t += 700) for (const id of ids) if (speechAt(T0 + t, id, LINES.length) !== speechAt(T0 + t, id, LINES.length)) sdiff++;
check(sdiff === 0, '同じ時刻なら、同じ人が同じセリフを話す（全端末で同じ吹き出し）');

// ---- 6. 満席の時 ----
{
  const full = ids.map((id) => ({ id, since: 0 }));
  const used = new Set(); let walkSum = 0, walkMax = 0, n = 0;
  for (let turn = 5000; turn < 5040; turn++) {
    for (const a of nav.assignments(turn, ids)) used.add(a.routeId);
    for (let t = 0; t < TURN_MS; t += 1000) {
      const moving = [...nav.poses(turn * TURN_MS + t, full)].filter(([, p]) => p.state !== 'sit').length;
      walkSum += moving; walkMax = Math.max(walkMax, moving); n++;
    }
  }
  check(used.size === nav.routes.length, `40ターンのうちにすべてのルートが使われる（${used.size} / ${nav.routes.length}本）`);
  console.log(`     満席の時、同時に歩いている人: 平均 ${(walkSum / n).toFixed(1)} 人、最大 ${walkMax} 人`);
  // ターンの切り替わりで、道の計算に時間がかかってカクつかないか（先に計算しておいた時／していない時）
  const cold = new OfficeNav(read('office-layout.json'), read('office-seats.json'));
  let t0 = performance.now(); cold.assignments(9001, ids); const coldMs = performance.now() - t0;
  const warm = new OfficeNav(read('office-layout.json'), read('office-seats.json'));
  const partial = new OfficeNav(layout, seatsData);
  const warmSeats = (n) => partial.warmUp(Infinity, ids.slice(0, n));
  check(warmSeats(0) === 0 && partial.pathCache.size === 0, '無人の時は道を先読みしない');
  check(warmSeats(1) === 0 && partial.pathCache.size === partial.routes.length, '着席している人の道だけを先読みする');
  check(warmSeats(2) === 0 && partial.pathCache.size === 2 * partial.routes.length, '後から着席した人の道も追加で先読みする');
  t0 = performance.now(); let slices = 0; while (warm.warmUp(3) > 0) slices++; const warmAll = performance.now() - t0;
  t0 = performance.now(); warm.timeline(9001, ids); const warmMs = performance.now() - t0;   // 喧嘩の予定（0.1秒刻みの先読み）も含む
  console.log(`     ターン切り替わりの計算: 先に計算なし ${coldMs.toFixed(0)} ミリ秒 / 先に計算あり ${warmMs.toFixed(1)} ミリ秒（先に計算するのに全部で ${warmAll.toFixed(0)} ミリ秒、${slices + 1} 回に分けて）`);
  check(warmMs < 20, 'あらかじめ道を計算しておけば、ターンの切り替わりは20ミリ秒未満');
}

// ---- 7. 喧嘩（ぶつかった2人の約3割が取っ組み合い → 怒ったまま席へ戻る） ----
{
  const full = ids.map((id) => ({ id, since: 0 }));
  let contacts = 0, fights = 0, badPair = 0, overrun = 0, notSeated = 0, through = 0, notBoth = 0, sample = null;
  for (let turn = 7000; turn < 7200; turn++) {
    const plans = nav.timeline(turn, ids);
    contacts += plans.contacts;
    const byId = new Map(plans.map((p) => [p.seatId, p]));
    for (const p of plans) {
      if (p.end > TURN_MS / 1000 - 0.5) overrun++;
      if (nav.motion(p, Math.min(TURN_MS / 1000 - 0.01, p.end + 0.05)).state !== 'sit') notSeated++;
      const f = p.fight;
      if (!f) continue;
      fights += 0.5;
      const q = byId.get(f.partner);
      if (!q?.fight || q.fight.partner !== p.seatId || q.fight.t0 !== f.t0 || q.fight.role === f.role) badPair++;
      // 戻り道（喧嘩した場所 → 立つ場所）が、家具・壁の中を通らないか（最後の「立つ場所 → 席」は自分の椅子の中なので除く）
      const pts = f.path.pts;
      for (let k = 1; k < pts.length - 2; k++) {
        const [a, b] = [pts[k], pts[k + 1]];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
        for (let i = 0; i <= n; i++) if (distToRects(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) <= 0) through++;
      }
      // 喧嘩の1秒後、2人とも fight になっているか
      const ps = nav.poses(turn * TURN_MS + (f.t0 + 1) * 1000, full);
      if (ps.get(p.seatId)?.state !== 'fight' || ps.get(f.partner)?.state !== 'fight') notBoth++;
      sample ??= { turn, t0: f.t0, a: p.seatId, b: f.partner };
    }
  }
  const rate = fights / Math.max(1, contacts);
  console.log(`     200ターンで、接触 ${contacts} 回・喧嘩 ${fights} 回（${(100 * rate).toFixed(0)}%）。例: ターン ${sample?.turn} の ${sample?.t0.toFixed(1)} 秒、席 ${sample?.a} と ${sample?.b}`);
  check(fights > 0 && rate > 0.15 && rate < 0.4, `ぶつかった時に、約3割が喧嘩になる（${(100 * rate).toFixed(0)}%。1ターンに収まらない時は喧嘩にしないので、少し下がる）`);
  check(badPair === 0, `喧嘩は必ず2人1組で、同じ時刻に始まり、勝ち負けが分かれる（不整合: ${badPair}）`);
  check(notBoth === 0, `喧嘩の間、2人とも喧嘩の姿勢になっている（ずれ: ${notBoth}）`);
  check(overrun === 0 && notSeated === 0, `喧嘩した人も含め、全員がターンの終わりまでに席に座っている（はみ出し: ${overrun}、座っていない: ${notSeated}）`);
  check(through === 0, `怒って席へ戻る道も、家具・壁の中を通らない（通った点: ${through}）`);
  // 別々に作った計算でも、喧嘩の場面が同じになるか
  const other = new OfficeNav(read('office-layout.json'), read('office-seats.json'));
  let fdiff = 0, fseen = 0;
  for (let turn = 7000; turn < 7020; turn++) {
    for (let t = 0; t < TURN_MS; t += 250) {
      const a = nav.poses(turn * TURN_MS + t, full), b = other.poses(turn * TURN_MS + t, full);
      for (const [id, p] of a) {
        const q = b.get(id);
        if (p.state === 'fight') fseen++;
        if (p.x !== q.x || p.y !== q.y || p.state !== q.state || p.role !== q.role || p.angry !== q.angry) fdiff++;
      }
    }
  }
  check(fseen > 0 && fdiff === 0, `別々に作った計算でも、喧嘩の相手・時刻・勝ち負け・位置が同じ（喧嘩の場面 ${fseen} 回を比較、違い: ${fdiff}）`);
}

// ---- 8. 怪獣が出た時（押した時点の出勤メンバーが集合し、勝っても負けても自席へ戻る） ----
{
  const full = ids.map((id) => ({ id, since: 0 }));
  const at = 1793400000123;
  const times = Array.from({ length: 10000 }, (_, i) => at + i);
  const wins = times.filter(teamWins).length;
  check(wins > 4500 && wins < 5500, `怪獣戦の勝率はほぼ半々（10000回のうち ${wins} 回勝利）`);
  check(ids.every((_, i) => {
    const n = i + 1, spots = nav.battleSpots(n).slice(0, n);
    return spots.length === n && (n > 9 || spots.every((p) => p[1] === spots[0][1])) &&
      spots.every((p, j) => nav.clear(...p, 2) && spots.slice(j + 1).every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > 5));
  }), '満席でも全員に家具や人と重ならない集合場所があり、9人までは横一列に並ぶ');
  const plan = nav.kaijuPlan(at, full);
  check(plan.items.length === ids.length, `怪獣が出た時、全員に集合予定がある（${plan.items.length}人）`);
  const losses = times.filter((t) => !teamWins(t)).slice(0, 8);
  const loss = losses[0], five = full.slice(0, 5);
  const scattered = (start, people) => nav.kaijuPlan(start, people).scatteredSeatIds;
  check(!scattered(times.find(teamWins), full).length && !scattered(loss, []).length &&
    [1, 1, 1, 2, 2].every((count, i) => scattered(loss, five.slice(0, i + 1)).length === count),
    'パーツが外れるのは敗北時だけで、無人なら0人、1～3人なら1人、4～5人なら2人');
  const selected = scattered(loss, five);
  const withLate = [...five, { id: ids[5], since: loss + 1 }];
  check(isDeepStrictEqual(selected, nav2.kaijuPlan(loss, withLate.reverse()).scatteredSeatIds) &&
    !scattered(loss, selected.map((id) => ({ id, since: loss + 1 }))).length,
    '端末や席順が違っても同じ人が同じ順で選ばれ、途中参加者は対象外になる');
  const draws = losses.map((t) => scattered(t, full));
  check(draws.every((draw) => [3, 4].includes(draw.length) && new Set(draw).size === draw.length &&
    draw.every((id) => ids.includes(id))) && new Set(draws.flat()).size > 4,
    '満席時は参戦者から重複なく3～4人が選ばれ、対戦ごとに顔ぶれが変わる');
  for (const won of [true, false]) {
    const start = times.find((t) => teamWins(t) === won);
    const phase = (sec, people = full) => nav.poses(start + sec * 1000, people, start);
    const label = won ? '勝利' : '敗北';
    const launched = KAIJU.IMPACT_S + KAIJU.LAUNCH_S;
    const end = won ? KAIJU.END_S : KAIJU.IMPACT_S + 60;
    check([KAIJU.CHARGE_S, KAIJU.CLASH_S, KAIJU.IMPACT_S, won ? KAIJU.HIDE_S : launched - 0.001].every((sec) =>
      [...phase(sec)].every(([id, p]) => p.state === 'battle' && !p.hidden && p.seatId === id && p.kaiju && Math.abs(p.t - sec) < 1e-6 &&
        p.won === won && p.yaw === Math.atan2(KAIJU.X - p.x, p.y - KAIJU.Y))),
      `${label}時、全員が怪獣の方を向き同じ勝敗で演出が終わるまで参加する`);
    const late = [...full.slice(2), { id: ids[1], since: start + 1 }];
    const changed = phase(KAIJU.IMPACT_S, late);
    check(!changed.has(ids[0]) && changed.get(ids[1]).state === 'sit' && !!changed.get(ids[1]).hidden === !won &&
      !phase(KAIJU.IMPACT_S - 0.001, late).get(ids[1]).hidden &&
      full.slice(2).every(({ id }) => changed.get(id)?.won === won), `${label}時、途中退席した人は消え、後から来た人は不参加で勝敗は変わらない`);
    if (won) {
      check(isDeepStrictEqual(phase(KAIJU.END_S - 0.01), nav.sitting(full)),
        `勝利後、全員が${KAIJU.END_S}秒以内に席に戻る`);
    } else {
      const hidden = (poses) => poses.size === full.length &&
        [...poses.values()].every((p) => p.hidden && p.kaiju && p.state === 'sit');
      check([launched, KAIJU.HIDE_S, KAIJU.RETURN_S, KAIJU.END_S, end - 0.001].every((sec) => hidden(phase(sec))),
        '敗北後、吹き飛びが終わった瞬間から復旧の1ミリ秒前まで全員の通常モデルが非表示になる');
      const rejoined = [...late, { id: ids[0], since: start + 40000 }];
      check(hidden(phase(45, rejoined)) && hidden(nav2.poses(start + 45000, rejoined, start)) && !phase(45, []).size &&
        isDeepStrictEqual(phase(end, rejoined), nav.sitting(rejoined)), '復旧待ちに再入室・再読み込み・全員退席しても表示が崩れない');
    }
    check(nav.kaijuPlan(start, full).end === start + end * 1000 && isDeepStrictEqual(phase(end), nav.sitting(full)),
      `${label}後、開始から${end}秒で全員の自席が通常どおり表示される`);
    const nextTurn = Math.ceil((start + end * 1000) / TURN_MS) * TURN_MS;
    check(isDeepStrictEqual(nav.poses(nextTurn + 18000, full, start), nav.turnPoses(nextTurn + 18000, full)),
      `${label}後、次のターンからふだんの動きに戻る`);
  }
  check(nav.poses(at + KAIJU.IMPACT_S * 1000, [], at).size === 0, '無人なら参加者なし');
  // 集合と帰りの道が、家具・壁を通らない（最初の「席 → 立つ場所」と最後の「立つ場所 → 席」は自分の椅子の中なので除く）
  let through = 0;
  for (const p of plan.items) {
    for (const [path, skipFirst] of [[p.run, !p.moving], [p.ret, false]]) {
      const pts = path.pts;
      for (let k = skipFirst ? 1 : 0; k < pts.length - (path === p.ret ? 2 : 1); k++) {
        const [a, b] = [pts[k], pts[k + 1]];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
        for (let i = 0; i <= n; i++) if (distToRects(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) <= 0) through++;
      }
    }
  }
  check(through === 0, `集合する道・戻る道が、家具・壁の中を通らない（通った点: ${through}）`);
  const other = new OfficeNav(read('office-layout.json'), read('office-seats.json'));
  let kdiff = 0;
  const reversed = [...full].reverse();
  for (let s = 0; s < KAIJU.COOLDOWN_S; s += 0.7) {
    const a = nav.poses(at + s * 1000, full, at), b = other.poses(at + s * 1000, reversed, at);
    if (!isDeepStrictEqual(a, b)) kdiff++;
  }
  check(kdiff === 0, `別々に作った計算でも、怪獣の時の動きが同じ（違い: ${kdiff}）`);
}

// ---- 9. ゾンビ襲来（誰かの喧嘩が ODDS 分の1で襲来のきっかけになり、全員が逃げて、自席へ戻る） ----
{
  const people = ids.slice(0, 12).map((id) => ({ id, since: 0 }));
  const first = people[0].id;
  const T = 29000000;
  // 喧嘩ごとの確率（199分の1）は、喧嘩の番号の散らばりで確かめる。キャラクターや服は計算に入らない
  let lucky = 0;
  const probe = { key: 0 };
  for (let k = 0; k < 199000; k++) { probe.key = hash32(k, 7, 9); if (nav.zombieFight(probe)) lucky++; }
  check(ZOMBIE.ODDS === 199 && lucky > 900 && lucky < 1100, `喧嘩1回ごとに 1/199 の確率で襲来する（199000回のうち ${lucky} 回）`);
  // 流れの試験は、襲来を早く見つけるために確率を 1/3 にして調べる（最後に戻す）
  const odds = ZOMBIE.ODDS;
  ZOMBIE.ODDS = 3;
  const zn = new OfficeNav(read('office-layout.json'), read('office-seats.json'));
  const zn2 = new OfficeNav(read('office-layout.json'), read('office-seats.json'));
  const trigger = (n, t, list = people) => n.zombieTrigger(t, n.turnParticipants(t, list));
  let quiet = 0;
  for (let t = T; t < T + 200; t++) if (zn.zombieAt((t + 1) * TURN_MS - 1, people.slice(0, 1)) != null) quiet++;
  check(quiet === 0, '1人だけ（喧嘩がない）なら、ゾンビは来ない');
  // 襲来の開始時刻（ターン内の最後の時刻に調べると、そのターンに始まった襲来が分かる）
  const events = [];
  for (let t = T; t < T + 600 && events.length < 8; t++) {
    const at = zn.zombieAt((t + 1) * TURN_MS - 1, people);
    if (at != null && Math.floor(at / TURN_MS) === t) events.push(at);
  }
  check(events.length >= 4, `誰かが喧嘩をすると、ゾンビが来ることがある（${events.length}回）`);
  let wrong = 0;
  for (const at of events) {
    const turn = Math.floor(at / TURN_MS), sec = (at - turn * TURN_MS) / 1000;
    const end = zn.timeline(turn, zn.turnParticipants(turn, people))
      .filter((p) => p.fight && zn.zombieFight(p.fight)).map((p) => p.fight.t0 + FIGHT_S).sort((a, b) => a - b)[0];
    const pair = zn.zombieFighters(at, people);
    if (end == null || Math.abs(end - sec) > 0.001 || pair.length !== 2 ||
        pair.some((id) => zn.poses(at - 500, people).get(id).state !== 'fight') ||
        zn.zombieAt(at - 1, people) != null || zn2.zombieAt(at + 30000, [...people].reverse()) !== at) wrong++;
  }
  check(wrong === 0, '襲来は、きっかけの喧嘩が終わった瞬間に始まり、別の端末・名簿の順番でも同じ時刻になる');
  let pairs = 0, twice = 0;
  for (let t = T; t < T + 600; t++) {
    const sec = trigger(zn, t);
    if (sec == null || trigger(zn, t - 1) == null) continue;
    pairs++;
    if (zn.zombieAt(t * TURN_MS + Math.round(sec * 1000) + 1000, people) === t * TURN_MS + Math.round(sec * 1000)) twice++;
  }
  check(pairs > 0 && twice === 0, `前のターンにもきっかけの喧嘩があった時は、襲来に重ねて起こさない（${pairs}回を確認）`);
  const kaijuAt = events[0] + 5000;
  let mixed = 0;
  for (let s = 0; s < 3 * TURN_MS / 1000; s += 1.3) {
    const now = kaijuAt + s * 1000;
    if (!isDeepStrictEqual(zn.poses(now, people, kaijuAt, { at: events[0], roster: people }), zn.poses(now, people, kaijuAt))) mixed++;
  }
  check(zn.zombieCancelled(events[0], kaijuAt) && zn.zombieAt(events[0] + 1000, people, events[0] - 20000) == null && mixed === 0,
    '怪獣戦と重なった襲来は取りやめ、怪獣戦を優先する（途中で怪獣ボタンが押されても、そのあと襲来に戻らない）');

  // 1回分の流れ
  const at = events[0], zombie = { at, roster: people };
  const plan = zn.zombiePlan(at, people);
  const phase = (sec, list = people, n = zn) => n.poses(at + sec * 1000, list, null, zombie);
  check(plan.items.length === people.length && new Set(plan.items.map((p) => p.spot.join(','))).size === people.length,
    `出勤していた全員（${plan.items.length}人）に、別々の逃げ場所がある`);
  check(plan.zombies.length >= ZOMBIE.MIN && plan.zombies.length <= ZOMBIE.MAX &&
    plan.zombies.every((z) => isDeepStrictEqual(z.path.pts[0], plan.door) && z.spawn < 15 && z.reach < ZOMBIE.SINK_S),
    `ゾンビは ${ZOMBIE.MIN}～${ZOMBIE.MAX} 体（今回 ${plan.zombies.length} 体）で、東のロビーの外から入り、沈む前に相手に着く`);
  const caught = plan.items.filter((p) => p.caughtAt != null);
  check(caught.length > 0 && caught.every((p) => p.caughtAt >= p.arrive && p.caughtAt < ZOMBIE.SINK_S) &&
    caught.every((p) => phase(p.caughtAt + 0.5).get(p.seatId).state === 'zdown'),
    `ゾンビに追いつかれた人は床に倒れる（${caught.length}人）`);
  const states = new Set();
  for (let s = 0; s < ZOMBIE.END_S; s += 0.5) for (const p of phase(s).values()) states.add(p.state + (p.panic ? ':panic' : ''));
  check(['walk:panic', 'cower', 'zdown', 'standup', 'sitdown'].every((s) => states.has(s)) &&
    [...phase(ZOMBIE.SINK_S - 1).values()].every((p) => p.zombie && ['cower', 'zdown'].includes(p.state)),
    '全員が席を立って逃げ、逃げ場所でしゃがむか倒れる');
  const bodies = (sec) => zn.zombieBodies(plan, sec);
  check(bodies(0).filter(Boolean).length === 1 && bodies(ZOMBIE.SINK_S - 0.5).every((z) => z && z.sink === 0) &&
    bodies(ZOMBIE.GONE_S - 0.5).every((z) => z.sink > 0.8) && bodies(ZOMBIE.GONE_S).every((z) => z == null),
    `ゾンビは1体ずつ入ってきて、${ZOMBIE.SINK_S}秒から床に沈み、${ZOMBIE.GONE_S}秒で消える`);
  check(isDeepStrictEqual(phase(ZOMBIE.END_S), zn.sitting(people)) && isDeepStrictEqual(phase(ZOMBIE.END_S - 0.01), zn.sitting(people)),
    `全員が${ZOMBIE.END_S}秒までに自席に戻る`);
  const until = zn.zombieUntil(at);
  check(until % TURN_MS === 0 && until > at + ZOMBIE.END_S * 1000 &&
    isDeepStrictEqual(zn.poses(until - 1, people, null, zombie), zn.sitting(people)) &&
    isDeepStrictEqual(zn.poses(until + 18000, people, null, zombie), zn.turnPoses(until + 18000, people)),
    '戻ったあとは次のターンまで座ったままで、次のターンからふだんの動きに戻る');
  const late = [...people.slice(1), { id: first, since: at + 1 }];
  check(phase(10, late).get(first).state === 'sit' && !phase(10, late).get(first).zombie &&
    !phase(10, people.slice(1)).has(first), '襲来の途中で来た人は自席に座ったまま、帰った人は消える');
  const awayId = people[2].id, awayPlan = zn.zombiePlan(at, people, people, awayId);
  check(awayPlan.items.length === people.length - 1 && !awayPlan.items.some((p) => p.seatId === awayId) &&
    zn.poses(at + 10000, people, null, { at, roster: people, away: awayId }).get(awayId).state === 'sit',
    '別のオフィスとの行き来の途中だった人は襲われず、ほかの全員が逃げる');
  // 机の当番（その時の名簿では散歩に出ない人）も、気づいた時の姿から逃げる
  const desk = people[3].id, roster = people.map((p) => p.id === desk ? { ...p, since: (Math.floor(at / TURN_MS) + 1) * TURN_MS } : p);
  const withDesk = zn.zombiePlan(at, people, roster).items.find((p) => p.seatId === desk);
  check(withDesk?.initial.state === 'sit' && withDesk.runFrom > withDesk.t0, '会議や当番で名簿から外れていた人も、その時の姿から立って逃げる');
  zn.zombieCache = null;
  let zdiff = 0;
  for (let s = 0; s < ZOMBIE.END_S + 1; s += 0.7) {
    if (!isDeepStrictEqual(phase(s), phase(s, [...people].reverse(), zn2)) ||
        !isDeepStrictEqual(zn.zombieBodies(zn.zombiePlan(at, people), s), zn2.zombieBodies(zn2.zombiePlan(at, people), s))) zdiff++;
  }
  check(zdiff === 0, `別々に作った計算でも、襲来の時の人とゾンビの動きが同じ（違い: ${zdiff}）`);
  // 逃げる道・戻る道・ゾンビの道が、家具・壁を通らない（席から立つ最初の区間・座る最後の区間・滞在先から出る最初の区間は除く）
  let blocked = 0;
  const walkThrough = (pts, from, to) => {
    for (let k = from; k < pts.length - 1 - to; k++) {
      const [a, b] = [pts[k], pts[k + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
      for (let i = 0; i <= n; i++) if (distToRects(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) <= 0) blocked++;
    }
  };
  for (const e of events) {
    const p = zn.zombiePlan(e, people);
    for (const item of p.items) { walkThrough(item.run.pts, 1, 0); walkThrough(item.ret.pts, 0, 1); }
    for (const z of p.zombies) walkThrough(z.path.pts, 0, 0);
  }
  check(blocked === 0, `逃げる道・戻る道・ゾンビの道が、家具・壁の中を通らない（通った点: ${blocked}）`);
  ZOMBIE.ODDS = odds;
}

console.log(failed ? `\n${failed} 件が失敗` : '\nすべて合格');
process.exit(failed ? 1 : 0);
