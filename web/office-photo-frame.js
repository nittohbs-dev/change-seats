import { photoMoments } from './office-photo-moments.js';
import { photoPlan } from './office-photo-places.js';
import { hash32 } from './office-nav.js';
import { isModelAvatar } from './office-avatar.js';

// 写真用の一時シーンだけで候補を比較する。探索中にWebGLの描画や画像の保存は行わない。
export function composeOfficePhoto({ THREE, k, nav, seatedList, figures, applyPose, officeModel,
                                     laptopGroup, scene, photo }) {
  const { seatId, nowMs } = photo;
  const { place, style } = photoPlan(nowMs, figures.size, photo.retake);
  const moments = photoMoments(nav, seatedList, photo);
  const home = nav.sitting(seatedList);
  const owner = figures.get(seatId);
  const V = THREE.Vector3;
  const eye = f => f.eyes.getWorldPosition(new V());
  const seed = Math.floor(nowMs / 3600000);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.025 * k, 300 * k);
  const ray = new THREE.Raycaster();
  const solids = [];
  for (const group of [officeModel, laptopGroup]) {
    group.updateWorldMatrix(true, true);
    group.traverseVisible(o => {
      if (o.isMesh && !(o.material.transparent && o.material.opacity < 0.5)) solids.push(o);
    });
  }

  function poseScene(moment) {
    for (const [id, f] of figures) {
      // 撮影者はレンズ側。手前の本人は写さず、席から撮る場合だけ目の位置を使う。
      const pose = id === seatId ? home.get(id) : moment.poses.get(id);
      f.yaw = null;
      applyPose(f, pose, 0);
      f.sync?.();
      f.root.updateMatrixWorld(true);
    }
  }

  function wideShot() {
    const position = new V(...place.position);
    const target = new V(...place.target);
    // 休憩室や会議室などでは、その部屋を訪ねた仲間も風景に入れる。
    const activities = { nap: ['nap'], meeting: ['meeting'], cubes: ['telecube'] }[place.id];
    const moment = activities && moments.find(m => m.kind === 'visit' &&
      [...m.poses].some(([id, pose]) => id !== seatId && pose.state === 'visit' && activities.includes(pose.activity)) &&
      [...m.poses].every(([id, pose]) => id === seatId || Math.hypot(pose.x - position.x, pose.y + position.z) > 1.7 * k));
    poseScene(moment || { poses: home });
    return { position, target, fov: place.fov };
  }

  function clearView(from, point) {
    const line = point.clone().sub(from);
    ray.far = line.length() - 0.07 * k;
    ray.near = 0;
    ray.set(from, line.normalize());
    return ray.intersectObjects(solids, false).length === 0;
  }

  // オフィスの通行可能な床に撮影者を立たせる。壁内や机の上、他の分身と同じ位置を避ける。
  function standing(target, yaw, meters, height) {
    const x = target.x + Math.sin(yaw) * meters * k;
    const y = -target.z - Math.cos(yaw) * meters * k;
    if (!nav.clear(x, y)) return null;
    const [i, j] = nav.cellOf(x, y);
    return nav.reach[j * nav.nx + i] ? new V(x, height, -y) : null;
  }

  // まず投影だけで評価し、上位の異なるアングルだけ実際の家具・壁・ノートPCに対して視線を調べる。
  const candidates = [];
  if (style === 'place') return wideShot();
  for (const moment of moments) {
    if (photo.retake && moment.kind !== style) continue;
    if (moment.kind === 'fight' && style !== 'fight') continue;
    poseScene(moment);
    const subjects = [];
    for (const [id, f] of figures) {
      if (id === seatId || !f.root.visible) continue;
      const pose = moment.poses.get(id);
      const face = eye(f);
      const forward = f.eyes.getWorldDirection(new V());
      const position = face.clone().addScaledVector(forward, f.sync || pose.state === 'fight' ? 0 : 0.14 * k);
      const action = pose.state === 'visit' && ['play', 'nap', 'meeting', 'telecube'].includes(pose.activity);
      const ball = f.ball?.visible ? f.ball.getWorldPosition(new V()) : null;
      const hip = f.pelvis.getWorldPosition(new V());
      subjects.push({ id, face: position, forward, action, pose, character: f.character, ball,
        hip, chest: hip.clone().lerp(face, 0.58), head: face,
        radius: f.sync ? 0.15 : 0.245, height: f.sync ? 0.2 : Math.max(0.3, f.top - 0.6) });
    }
    const atDesk = eye(owner).addScaledVector(owner.eyes.getWorldDirection(new V()), owner.sync ? 0 : 0.215 * k);
    const fighting = moment.kind === 'fight';
    const views = [];
    function grade(position, target, fov, natural = false) {
      if (!position || subjects.some(s => position.distanceToSquared(s.face) < (0.74 * k) ** 2)) return;
      camera.position.copy(position);
      camera.fov = fov;
      camera.updateProjectionMatrix();
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const focal = camera.projectionMatrix.elements[5];
      const visible = [];
      for (const s of subjects) {
        const proj = s.face.clone().applyMatrix4(camera.matrixWorldInverse);
        const depth = -proj.z / k;
        if (depth < 0.6 || depth > 6) continue;
        const scale = focal / depth;
        const x = proj.x / k * scale, y = proj.y / k * scale;
        const r = s.radius * scale;
        if (Math.abs(x) + r > 0.96 || y + s.height * scale > 0.98 || y < -0.42 || r < 0.07) continue;
        if (s.ball) {
          const ball = s.ball.clone().applyMatrix4(camera.matrixWorldInverse);
          const factor = -focal / ball.z;
          const radius = 0.24 * k * factor;
          if (ball.z >= 0 || Math.abs(ball.x * factor) + radius > 1 || ball.y * factor + radius > 1 ||
              Math.hypot(x - ball.x * factor, y - ball.y * factor) < radius + r * 0.55) continue;
        }
        const facing = s.forward.dot(position.clone().sub(s.face).normalize());
        const fighter = fighting && moment.pair.includes(s.id);
        if (facing < (fighter ? -0.56 : -0.09)) continue;
        const quality = 2.3 * Math.min(1, r / 0.22) + 1.6 * facing
          - Math.abs(y - 0.23) - Math.abs(x) * 0.28 + (s.action ? 1.5 : s.pose.state === 'walk' ? 0.45 : 0);
        visible.push({ ...s, x, y, r, depth, fighter, quality });
      }
      visible.sort((a, b) => a.depth - b.depth);
      const clear = [];
      for (const s of visible) {
        if (clear.some(a => Math.hypot(a.x - s.x, a.y - s.y) < (s.r + a.r) * (a.fighter && s.fighter ? 0.69 : 0.99))) continue;
        clear.push(s);
      }
      if (!clear.length || (fighting && clear.filter(a => a.fighter).length !== 2)) return;
      const closest = clear[0];
      // 1人ずつが十分に大きく写る2〜4人の構図を重視。小さな背景の顔で点数を稼がせない。
      if (closest.r < (isModelAvatar(closest.character) ? 0.077 : 0.116)) return;   // 人の姿のモデルは顔が小さい
      const group = clear.slice(0, 4);
      const spread = Math.max(...group.map(a => a.x)) - Math.min(...group.map(a => a.x));
      const balance = Math.abs(Math.max(...group.map(a => a.x)) + Math.min(...group.map(a => a.x)));
      const variety = new Set(group.map(a => a.character)).size;
      const inRoom = style === 'visit' && group.some(s => s.action);
      const walking = style === 'group' && group.some(s => s.pose.state === 'walk');
      const score = (fighting ? 50 : inRoom ? 18 : 0) + (group.length > 1 ? 5.5 : 0)
        + (walking ? 1.9 : 0)
        + group.reduce((sum, s, i) => sum + s.quality / (1 + i * 0.9), 0)
        + variety * 0.5 + spread * 0.7 - balance + (natural ? 0.65 : 0)
        + (hash32(seed, moment.at, Math.round(position.x * 2), Math.round(position.z * 2)) % 100) / 85;
      views.push({ position, target, fov, score, moment, faces: clear, subjects });
    }

    function frame(a, b) {
      const center = b ? a.face.clone().lerp(b.face, 0.5) : a.face.clone();
      const span = b ? a.face.distanceTo(b.face) / k : 0;
      const target = center.clone();
      const nap = a.pose.activity === 'nap';
      if (fighting) target.y = Math.max(a.face.y, b.face.y) - 0.36 * k;
      else if (a.ball && !b) target.y += Math.max(-0.14 * k, (a.ball.y - a.face.y) * 0.4);
      else if (nap && !b) target.lerp(a.pose.seat ? new V(a.pose.seat[0], target.y, -a.pose.seat[1]) : center, 0.93);
      else target.y -= 0.25 * k;
      const width = Math.max(fighting ? 2.48 : nap || a.pose.activity === 'play' ? 2.52 : b ? 2.16 : 1.7, span + 1.23);
      const angle = distance => Math.min(74, Math.max(24, 2 * Math.atan(width / (2 * distance)) * 180 / Math.PI));
      grade(atDesk, target, angle(atDesk.distanceTo(center) / k), true);
      const base = b ? Math.atan2(b.face.x - a.face.x, b.face.z - a.face.z) + Math.PI / 2
                     : Math.atan2(a.forward.x, a.forward.z);
      const steps = fighting ? 48 : b ? 12 : 11;
      const standHeight = (owner.sync ? 1.66 : 1.53) * k;
      for (let i = 0; i < steps; i++) {
        const yaw = base + (b || nap ? i * 2 * Math.PI / steps : (i - 5) * 0.3);
        for (const d of (fighting || subjects.length <= 2 ? [width * 0.63, width * 0.85, width * 1.2, width * 1.58] : [width * 0.78, width * 1.17])) {
          const pos = standing(center, yaw, d, standHeight);
          if (pos) grade(pos, target, angle(pos.distanceTo(center) / k));
        }
      }
    }
    if (fighting) {
      const [a, b] = moment.pair.map(id => subjects.find(s => s.id === id));
      if (a && b) frame(a, b);
    } else {
      for (const a of subjects) {
        frame(a, null);
        for (const b of subjects) {
          if (a.id >= b.id || a.face.distanceToSquared(b.face) > (3.2 * k) ** 2) continue;
          frame(a, b);
        }
      }
    }
    const chosen = [];
    for (const view of views.sort((a, b) => b.score - a.score)) {
      if (chosen.some(v => v.position.distanceToSquared(view.position) < (0.34 * k) ** 2 &&
                           v.target.distanceToSquared(view.target) < (0.65 * k) ** 2)) continue;
      chosen.push(view);
      if (chosen.length === 18) break;
    }
    candidates.push(...chosen);
  }

  for (const view of candidates.sort((a, b) => b.score - a.score)) {
    const { position, faces, subjects, moment } = view;
    // 画面外の頭や胴体・ボールが手前から顔をふさぐケースも除外する。
    const occluded = s => {
      const line = new THREE.Line3(position, s.face);
      const nearest = new V();
      function overlaps(point, radius) {
        const t = line.closestPointToPointParameter(point, true);
        if (t >= 1) return false;
        return line.at(t, nearest).distanceToSquared(point) < (k * (radius + t * s.radius * 0.5)) ** 2;
      }
      return subjects.some(o => (o.ball && overlaps(o.ball, 0.24)) ||
        (o.id !== s.id && (overlaps(o.head, o.radius) || overlaps(o.chest, 0.23) || overlaps(o.hip, 0.21))));
    };
    const middle = new THREE.Line3(position, view.target);
    const nearest = new V();
    const inFront = subjects.some(o => !faces.some(f => f.id === o.id) &&
      middle.closestPointToPoint(o.head, true, nearest).distanceTo(o.head) < k * (o.radius + 0.11));
    if (inFront || faces.some(s => occluded(s) || !clearView(position, s.face))) continue;
    if (!clearView(position, view.target)) continue;
    poseScene(moment);
    if (moment.kind === 'fight') fightMarks(THREE, scene, k, faces.filter(s => s.fighter));
    return view;
  }
  return wideShot();
}

// CSSの名札は写真に入れず、喧嘩をしている2人にだけカメラ向きの漫画の怒りマークを添える。
function fightMarks(THREE, scene, k, pair) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.translate(64, 64);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(12, -49);
    ctx.quadraticCurveTo(7, -8, 49, -12);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 19;
    ctx.stroke();
    ctx.strokeStyle = '#f33736';
    ctx.lineWidth = 11;
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const ink = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  for (const face of pair) {
    const mark = new THREE.Sprite(ink);
    mark.position.copy(face.face);
    mark.position.y += k * (face.height + 0.07);
    mark.scale.setScalar(k * 0.25);
    scene.add(mark);
  }
}
