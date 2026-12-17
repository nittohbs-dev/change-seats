// 別室でのしぐさ。歩行と同じく、滞在の開始からの秒数だけで途中の姿勢も再現する。
import * as THREE from 'three';
import { telecubePose } from './office-nav.js';

const smooth = (x) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

export function visitLine(p, profile) {
  if (p.outing === 'leave') return profile?.social === 'I' ? 'ちょっと外で考えてくるね' : 'いってきます！';
  if (p.outing === 'return') return profile?.social === 'E' ? 'ただいま！ ねえ、聞いて！' : 'ただいま！';
  const t = p.t, left = p.duration - t;
  if (p.activity === 'nap' && t > 2 && left > 2) return 'すやすや…';
  if (p.activity === 'play' && t > 1 && t < 3) return 'よっと！';
  if (p.activity === 'telecube' && t > 3 && t < 5 && p.seat?.[0] > 33) return '聞こえますか？';
  if (p.activity === 'meeting' && t > 2 && t < 5) {
    if (!profile) return p.seat ? 'なるほど…' : 'ここがポイントです！';
    if (profile.variant === 'A') return p.seat ? 'それ、やってみます！' : 'この案を提案します！';
    if (profile.variant === 'T') return p.seat ? '一点、確認してもいいですか？' : '気になる点はありますか？';
    if (p.seat) return profile.decision === 'T' ? '前回との違いは？' : 'みんなはどう感じた？';
    return profile.focus === 'S' ? '具体例をお見せします！' : 'この先を想像してみてください';
  }
  return '';
}

/** 通路で立った姿勢から始め、帰りは逆順で同じ場所に立つ。 */
export function visitPose(f, p, k) {
  const edge = Math.min(p.t, p.duration - p.t);
  if (p.activity === 'play') return tossBall(f, p, k, edge);
  if (p.activity === 'telecube') return telecubeVisit(f, p, k, edge);

  const sit = p.seat ? smooth((edge - 0.25) / 0.85) : 0;
  if (p.seat) {
    const [x, y, height] = p.seat;
    f.root.position.x += (x - p.x) * sit;
    f.root.position.z -= (y - p.y) * sit;
    f.pelvis.position.y += (height + 0.07 * k - f.pelvis.position.y) * sit;
    f.L.thigh.rotation.x = f.R.thigh.rotation.x = -Math.PI / 2 * sit;
    f.L.knee.rotation.x = f.R.knee.rotation.x = Math.PI / 2 * sit;
  }

  if (p.activity === 'report') {
    const gesture = smooth(edge / 0.6);
    f.torso.rotation.x = gesture * (p.speaking ? 0.06 : 0.02) + 0.21 * Math.sin(Math.PI * gesture);
    if (p.speaking) {
      f.armR.rotation.x = -gesture * (1.05 + 0.16 * Math.sin(p.t * 3));
      f.armR.rotation.z = gesture * 0.36;
    }
  } else if (p.activity === 'nap') {
    // まずソファに腰掛け、脚を持ち上げながら長辺に沿って仰向けになる。
    const lie = smooth((edge - 1.1) / 1.1);
    const breath = Math.sin(p.t * 2.1);
    f.root.rotation.y += Math.PI / 2 * lie;
    f.pelvis.rotation.x = -Math.PI / 2 * lie;
    f.pelvis.position.y += (0.2 + 0.009 * breath) * k * lie;
    f.L.thigh.rotation.x = -Math.PI / 2 * (sit - lie) - 0.12 * lie;
    f.R.thigh.rotation.x = -Math.PI / 2 * (sit - lie) + 0.12 * lie;
    f.L.knee.rotation.x = Math.PI / 2 * (sit - lie) + 0.69 * lie;
    f.R.knee.rotation.x = Math.PI / 2 * (sit - lie) + 0.25 * lie;
    f.armL.rotation.z = -0.18 * lie;
    f.armR.rotation.z = 0.12 * lie;
    f.eyes.visible = lie < 0.85;
    f.lids.visible = !f.eyes.visible;
    // 腰と一緒に回るラベルを顔の上に浮かせる。
    f.label.position.z = f.bubble.position.z = 0.68 * k * lie;
  } else if (p.activity === 'meeting') {
    const gesture = smooth((edge - 1) / 0.6);
    if (p.seat) {
      // 机に両手を添えてうなずく。
      f.armL.rotation.x = f.armR.rotation.x = -1.25 * sit;
      f.torso.rotation.x = gesture * (0.08 + 0.07 * Math.sin(p.t * 4));
      if (p.tvSide) reviewTV(f, p, gesture);
    } else {
      // 机の端に立ち、モニターの方へ手を振って説明する。
      f.armR.rotation.x = -gesture * (1.8 + 0.36 * Math.sin(p.t * 3));
      f.armR.rotation.z = 0.42 * gesture;
      f.armL.rotation.x = -gesture * (0.5 + 0.3 * Math.cos(p.t * 3));
      f.torso.rotation.x = 0.06 * Math.sin(p.t * 2) * gesture;
    }
  }
}

// 画面の中心は x=-9、高さ9.47、机の中央寄り。4秒ごとに話す人を交代する。
// 前半は2人で数値を見て、後半は相手の顔に向き直る。1人なら手元のメモを確認。
function reviewTV(f, p, gesture) {
  const t = Math.max(0, p.tvTime), beat = Math.floor(t / 4);
  const local = t % 4;
  const speaking = p.tvSolo || (beat % 2 === 0 ? -1 : 1) === p.tvSide;
  const screen = 1 - smooth((local - 1.6) / 0.7) + smooth((local - 3.4) / 0.6);
  const point = speaking && beat < 6 ? gesture * smooth(local / 0.5) * smooth((2.3 - local) / 0.5) : 0;
  f.pelvis.rotation.y = p.tvSide * 0.39 * gesture * screen;
  f.torso.rotation.x = gesture * (-0.26 * screen + (1 - screen) *
    ((p.tvSolo ? 0.19 : 0.03) + 0.075 * Math.sin(local * (speaking ? 4 : 7))));
  const arm = p.tvSide === 1 ? f.armR : f.armL;
  arm.rotation.x -= point * (0.74 + 0.09 * Math.sin(t * 5));
  arm.rotation.z = p.tvSide * 0.13 * point;
}

function telecubeVisit(f, p, k, edge) {
  const { x, y, yaw, floor, step, sit } = telecubePose(p);
  f.root.position.x = x;
  f.root.position.z = -y;
  f.root.rotation.y = f.yaw = yaw;
  const hip = f.pelvis.position.y + floor + 0.03 * k * Math.abs(step);
  f.pelvis.position.y = hip + (p.seat[2] + 0.07 * k - hip) * sit;
  f.L.thigh.rotation.x = -Math.PI / 2 * sit - 0.36 * step;
  f.R.thigh.rotation.x = -Math.PI / 2 * sit + 0.36 * step;
  f.L.knee.rotation.x = Math.PI / 2 * sit + 0.45 * Math.max(0, step);
  f.R.knee.rotation.x = Math.PI / 2 * sit + 0.45 * Math.max(0, -step);
  // テーブルに手を添えてうなずき、片手で軽く合図する。
  const talking = smooth((edge - 2.5) / 0.5);
  f.armL.rotation.x = -1.25 * sit + 0.27 * step;
  f.armR.rotation.x = -1.25 * sit - 0.27 * step - 0.6 * talking * Math.max(0, Math.sin(p.t * 1.8));
  f.torso.rotation.x = talking * (0.07 + 0.06 * Math.sin(p.t * 3.4));
}

function makeBall(k) {
  const ball = new THREE.Group();
  for (const [i, color] of [0xf65b39, 0xfff3d4, 0x1997c2, 0xffce42, 0xfff3d4, 0x1997c2].entries()) {
    const panel = new THREE.Mesh(
      new THREE.SphereGeometry(0.24 * k, 6, 16, i * Math.PI / 3, Math.PI / 3),
      new THREE.MeshStandardMaterial({ color, roughness: 0.45 }),
    );
    panel.castShadow = true;
    ball.add(panel);
  }
  return ball;
}

// 両手で受け止め、膝を曲げて投げ上げる。飛んでいる間は放物線、最後は手元で受け取る。
function tossBall(f, p, k, edge) {
  if (!f.ball) {
    f.ball = makeBall(k);
    f.root.add(f.ball);
  }
  const ready = smooth(edge / 0.65);
  const time = p.duration - 1.3;
  const count = Math.round(time / 1.4);
  const cycle = time / count;
  const u = Math.max(0, Math.min(time, p.t - 0.65)) / cycle % 1;
  const catchBend = u < 0.32 ? Math.sin(Math.PI * u / 0.32) : 0;
  const flight = Math.max(0, (u - 0.32) * cycle);
  const rise = 4.9 * flight * (0.68 * cycle - flight);
  const arm = (1.95 - 0.85 * catchBend) * ready;
  const bend = 0.42 * catchBend * ready;
  f.pelvis.position.y -= 0.88 * k * (1 - Math.cos(bend));
  f.L.thigh.rotation.x = f.R.thigh.rotation.x = -bend;
  f.L.knee.rotation.x = f.R.knee.rotation.x = 2 * bend;
  f.armL.rotation.x = f.armR.rotation.x = -arm;
  f.torso.rotation.x = -0.18 * rise;
  f.ball.visible = true;
  f.ball.scale.setScalar(ready);
  f.ball.position.set(0, f.pelvis.position.y + (0.45 - 0.54 * Math.cos(arm) + rise) * k, 0.54 * Math.sin(arm) * k);
  f.ball.rotation.set(0.45, p.t * 3.5, 0.6);
  f.label.position.y += rise * k;
  f.bubble.position.copy(f.label.position);
}
