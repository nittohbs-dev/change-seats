// 3Dモデルの分身（レン・マリン）。形とテクスチャを共有し、骨格だけを1人ずつ複製する。
// どのモデルも同じ名前・つながりの15本の骨（Hips・Spine・Head、ArmL/R・ElbowL/R・HandL/R、ThighL/R・KneeL/R・FootL/R）を持ち、
// 腰が床から 0.93m（オフィスの脚の長さ）。腕の下ろし方・目の位置・王冠の位置・名前を出す高さだけをモデルごとに決める。
// ゾンビ（襲来の演出。office-zombies.js）も同じ骨の構成で、腰の高さだけが違う（hipY）。
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { buildCrown } from './office-avatar.js';

/**
 * url：モデル、armRest：作った時の腕の開きから下ろす角度（ラジアン。マイナスは外へ開く）、
 * eyes：頭の骨から両目の中央（m）、crown：頭の骨から王冠の位置（m）、top：名前を出す高さ（腰から。m）、
 * hipY：腰の骨の床からの高さ（m。省略時は 0.93）
 */
export const MODELS = {
  ren: { url: '/static/ren.glb', armRest: 0.299, eyes: [0, 0.12, 0.114], crown: [0, 0.222, 0.008], top: 1.04 },
  marin: { url: '/static/marin.glb', armRest: -0.08, eyes: [0, 0.119, 0.124], crown: [0, 0.25, 0.0], top: 1.04 },
  zombie: { url: '/static/zombie.glb', armRest: 0.24, eyes: [0, 0.14, 0.09], crown: [0, 0.3, 0.0], top: 1.0, hipY: 0.735 },
};
export const isModel = (id) => Object.hasOwn(MODELS, id);

const sources = new Map();
export function loadModel(id) {
  if (!sources.has(id)) {
    sources.set(id, new GLTFLoader().loadAsync(MODELS[id].url).then(({ scene }) => {
      scene.traverse((part) => {
        if (part.isSkinnedMesh) {
          part.castShadow = true;
          part.frustumCulled = false; // 歩行中と着席中で手足の範囲が変わる
        }
      });
      return scene;
    }).catch((error) => {
      sources.delete(id);
      throw error;
    }));
  }
  return sources.get(id);
}

export async function createModel(THREE, k, id, crowned = false) {
  return makeModel(THREE, k, id, await loadModel(id), crowned);
}

export function makeModel(THREE, k, id, template, crowned = false) {
  const config = MODELS[id];
  const root = new THREE.Group();
  const model = clone(template);
  const joint = (parent, x = 0, y = 0) => {
    const node = new THREE.Group();
    node.position.set(x * k, y * k, 0);
    parent.add(node);
    return node;
  };
  // マスコットの肩・腰・膝と同じ座標系で、他の演出からも操作できるようにする。
  const pelvis = joint(root), torso = joint(pelvis);
  const lids = joint(torso);
  lids.visible = false;
  const side = (s, name) => {
    const arm = joint(pelvis, s * 0.265, 0.45), thigh = joint(pelvis, s * 0.11);
    const knee = joint(thigh, 0, -0.42);
    const bone = (part) => model.getObjectByName(part + name);
    const shoulder = bone('Arm'), elbow = bone('Elbow'), hand = bone('Hand');
    const hip = bone('Thigh'), shin = bone('Knee'), foot = bone('Foot');
    const hipZ = hip.position.z;
    function pose(seated) {
      const swing = arm.rotation.x;
      // 作った時の腕の開きを基準に、腕を下ろす。着席時は肘を曲げて手を机に近づける。
      const bend = 0.13 + 1.04 * seated;
      shoulder.rotation.set(swing + bend * 0.46, 0, arm.rotation.z - s * config.armRest);
      elbow.rotation.set(-bend, -s * 0.26 * seated, 0);
      hand.rotation.x = 0.24 * seated;
      hip.rotation.x = thigh.rotation.x;
      hip.position.z = hipZ + thigh.position.z / k * 0.36;
      shin.rotation.x = knee.rotation.x;
      foot.rotation.x = -0.66 * (hip.rotation.x + shin.rotation.x);
    }
    return { arm, thigh, knee, pose };
  };
  pelvis.add(model);
  model.scale.setScalar(k);
  model.position.y = -(config.hipY ?? 0.93) * k;
  const spine = model.getObjectByName('Spine'), head = model.getObjectByName('Head');
  // 頭のボーンを基準に両目の中央を置く。モデル側で k 倍しているため、ここはメートル。
  const eyes = joint(head);
  eyes.position.set(...config.eyes);
  const crown = crowned ? buildCrown(THREE) : null;
  if (crown) {
    crown.scale.setScalar(0.62);
    crown.position.set(...config.crown);
    head.add(crown);
  }
  const L = side(-1, 'L'), R = side(1, 'R');
  function sync() {
    if (!root.visible) return;
    const seated = THREE.MathUtils.clamp(-torso.position.z / (0.05 * k), 0, 1);
    spine.rotation.x = torso.rotation.x + 0.035 * seated;
    head.rotation.x = lids.visible ? 0.29 : 0.15 * seated;
    L.pose(seated);
    R.pose(seated);
  }
  function dispose() {
    model.removeFromParent();
    model.traverse((part) => { if (part.isSkinnedMesh) part.skeleton.dispose(); });
    crown?.traverse((part) => { if (part.isMesh) { part.geometry.dispose(); part.material.dispose(); } });
  }
  return { root, pelvis, torso, head, eyes, lids, L, R, armL: L.arm, armR: R.arm, top: config.top + (crowned ? 0.08 : 0), sync, dispose };
}

// レン用のこれまでの呼び方（リール制作の道具などが使う）
export const loadRen = () => loadModel('ren');
export const createRen = (THREE, k, crowned = false) => createModel(THREE, k, 'ren', crowned);
export const makeRen = (THREE, k, template, crowned = false) => makeModel(THREE, k, 'ren', template, crowned);
