// レンはスーツ姿のまま動く。形とテクスチャを共有し、骨格だけを1人ずつ複製する。
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { buildCrown } from './office-avatar.js';

let source;
export function loadRen() {
  source ??= new GLTFLoader().loadAsync('/static/ren.glb').then(({ scene }) => {
    scene.traverse((part) => {
      if (part.isSkinnedMesh) {
        part.castShadow = true;
        part.frustumCulled = false; // 歩行中と着席中で手足の範囲が変わる
      }
    });
    return scene;
  }).catch((error) => {
    source = null;
    throw error;
  });
  return source;
}

export async function createRen(THREE, k, crowned = false) {
  return makeRen(THREE, k, await loadRen(), crowned);
}

export function makeRen(THREE, k, template, crowned = false) {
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
    function pose(seated) {
      const swing = arm.rotation.x;
      // Aポーズを基準に、腕を下ろす。着席時は肘を曲げて手を机に近づける。
      const bend = 0.13 + 1.04 * seated;
      shoulder.rotation.set(swing + bend * 0.46, 0, arm.rotation.z - s * 0.299);
      elbow.rotation.set(-bend, -s * 0.26 * seated, 0);
      hand.rotation.x = 0.24 * seated;
      hip.rotation.x = thigh.rotation.x;
      hip.position.z = thigh.position.z / k * 0.36;
      shin.rotation.x = knee.rotation.x;
      foot.rotation.x = -0.66 * (hip.rotation.x + shin.rotation.x);
    }
    return { arm, thigh, knee, pose };
  };
  pelvis.add(model);
  model.scale.setScalar(k);
  model.position.y = -0.93 * k;
  const spine = model.getObjectByName('Spine'), head = model.getObjectByName('Head');
  // 頭のボーンを基準に両目の中央を置く。モデル側で k 倍しているため、ここはメートル。
  const eyes = joint(head);
  eyes.position.set(0, 0.12, 0.114);
  const crown = crowned ? buildCrown(THREE) : null;
  if (crown) {
    crown.scale.setScalar(0.62);
    crown.position.set(0, 0.222, 0.008);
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
  return { root, pelvis, torso, eyes, lids, L, R, armL: L.arm, armR: R.arm, top: crowned ? 1.12 : 1.04, sync, dispose };
}
