// おじいちゃんの歩行。待機中はGLBを読み込まず、初回の訪問から同じモデルを使う。
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const CYCLE_M = 0.58; // 小股で左右1歩ずつ
const STANCE = 0.56;  // 片足の接地時間を半周期より長くして、両足で体重を支える間を作る

function makeLeg(model, side) {
  const thigh = model.getObjectByName('Thigh' + side);
  const knee = model.getObjectByName('Knee' + side);
  const foot = model.getObjectByName('Foot' + side);
  // 左右の膝と足は初期位置が少し違うので、それぞれの骨格から長さと角度を取る。
  const a = knee.position, b = foot.position;
  const upper = Math.hypot(a.y, a.z), lower = Math.hypot(b.y, b.z);
  const rest = Math.atan2(a.z, -a.y);
  const flex = rest - Math.atan2(b.z, -b.y);

  return (phase, walk, drop) => {
    // 接地中は移動量だけ足を後ろへ引く。遊脚期に次の着地点へ運び、つま先から離す。
    const t = Math.max(0, (phase - STANCE) / (1 - STANCE));
    const swing = Math.sin(Math.PI * t) ** 2 * walk;
    const z = a.z + b.z + CYCLE_M * walk * (STANCE / 2 - phase + t * t * (3 - 2 * t));
    const down = -a.y - b.y - drop - 0.043 * swing;
    // 足首を目標位置に置くよう、膝を前に曲げて股関節・膝の回転を逆算する。
    const cos = (down * down + z * z - upper * upper - lower * lower) / (2 * upper * lower);
    const bend = Math.acos(Math.min(1, Math.max(-1, cos)));
    thigh.rotation.x = rest - Math.atan2(z, down) - Math.atan2(lower * Math.sin(bend), upper + lower * cos);
    knee.rotation.x = bend - flex;
    foot.rotation.x = 0.23 * swing * Math.cos(Math.PI * t) - thigh.rotation.x - knee.rotation.x;
  };
}

export async function loadGrandpa(THREE, k = 1) {
  const { scene: model } = await new GLTFLoader().loadAsync('/static/grandpa.glb');
  const root = new THREE.Group();
  root.visible = false;
  root.add(model);
  model.scale.setScalar(k);
  const materials = new Set();
  model.traverse((part) => {
    if (!part.isSkinnedMesh) return;
    part.castShadow = true;
    materials.add(part.material);
    part.frustumCulled = false;
  });
  const hips = model.getObjectByName('Hips'), height = hips.position.y;
  const spine = model.getObjectByName('Spine'), head = model.getObjectByName('Head');
  const left = makeLeg(model, 'L'), right = makeLeg(model, 'R');

  // 距離と速さはオフィスの座標単位。途中から見ても同じ歩調になるよう、累積距離で位相を決める。
  function pose(distance, speed, time, glance = 0, opacity = 1) {
    // ロビーの出入口だけ、輪郭を徐々に見せる。通常の歩行は不透明のまま描く。
    for (const material of materials) {
      if (material.transparent !== (opacity < 1)) {
        material.transparent = opacity < 1;
        material.needsUpdate = true;
      }
      material.opacity = opacity;
    }
    const phase = distance / (k * CYCLE_M) % 1;
    const beat = (phase - (STANCE - 0.5) / 2) * 2 * Math.PI;
    const walk = THREE.MathUtils.smoothstep(speed / k, 0, 0.39);
    const drop = 0.008 * walk + 0.024 * (walk * Math.cos(beat)) ** 2;
    hips.position.y = height - drop;
    left(phase, walk, drop);
    right((phase + 0.5) % 1, walk, drop);
    // 両手を前で組んだまま、重心を支える脚側へ体を傾ける。立ち止まると両足が床に戻る。
    const breath = 0.009 * Math.sin(1.8 * time);
    spine.rotation.set(0.042 + breath, 0.2 * glance + 0.033 * walk * Math.cos(beat), 0.025 * walk * Math.sin(beat));
    head.rotation.set(-0.025 - breath + 0.018 * walk * Math.sin(2 * beat), 0.8 * glance, 0);
  }

  function dispose() {
    root.removeFromParent();
    const resources = new Set();
    model.traverse((part) => {
      if (!part.isSkinnedMesh) return;
      resources.add(part.geometry).add(part.skeleton).add(part.material);
      if (part.material.map) resources.add(part.material.map);
    });
    for (const resource of resources) {
      resource.dispose();
      if (resource.isTexture) resource.image?.close?.();
    }
  }
  return { root, head, pose, dispose };
}
