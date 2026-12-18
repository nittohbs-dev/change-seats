import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { KOMOREBI_SEATS, TREE_Z } from './komorebi-layout.js';
import { createKomorebi } from './komorebi-room.js';

// 視点の位置、注視点、縦の画角。入口から木の席を見る高さで開始する。
const seat = KOMOREBI_SEATS.find(s => s.id === 104);
const views = {
  seated: [[seat.x, 1.238, -seat.y], [seat.x + Math.sin(seat.rot), 1.04, -seat.y + Math.cos(seat.rot)], 71],
  // 同時表示では、入口で向かい合う2人と奥の木の席を一緒に収める。
  entrance: [[0, 2.2, 8.76], [0, 1.0, 2.75], 50],
  tree:   [[-2.10, 1.697, 5.886], [0, 1.222, .6], 63],
  work:   [[7.53, 1.84, 3.13], [4.53, 1.18, -1.36], 54],
  window: [[2.33, 1.71, -2.142], [5.66, 1.352, -5.02], 49],
  booth:  [[-3.646, 1.535, .564], [-5.925, 1.226, 4.48], 58],
  cafe:   [[2.32, 1.74, 2.07], [5.768, 1.11, 4.88], 49],
  plan:   [[4.5, 16.4, 13.6], [0, .46, 0], 48],
};

// 内覧と、出勤中の分身がいる本画面で同じ模型・照明と視点を使う。
export function createKomorebiOffice(renderer) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe8e7de);
  const pmrem = new THREE.PMREMGenerator(renderer), env = new RoomEnvironment();
  scene.environment = pmrem.fromScene(env, .04).texture;
  scene.environmentIntensity = .35;
  pmrem.dispose();
  env.dispose();
  const light = new THREE.DirectionalLight(0xfff9eb, 1.36);
  light.position.set(10, 13, 5);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: .5, far: 36 });
  light.shadow.normalBias = .015;
  light.shadow.bias = -.00015;
  const glow = new THREE.PointLight(0xffc588, .89, 4.4);
  glow.position.set(0, 2.16, 1.58);
  const { model, floor, cutaway } = createKomorebi();
  scene.add(model, light, glow, new THREE.HemisphereLight(0xf5faff, 0xf4eadd, 1.18));
  return { officeModel: model, seatData: { seats: KOMOREBI_SEATS },
    office: { id: 'office', label: 'こもれびオフィス', scene, floor, cutaway, span: 17.3,
      center: new THREE.Vector3(0, .46, 0) } };
}

export function officeViewpoint(name, aspect) {
  const [eye, point, angle] = views[name];
  const target = new THREE.Vector3(...point);
  const position = new THREE.Vector3(...eye);
  if (name === 'plan' && aspect < 1) {
    position.set(9, 20, 0).sub(target).multiplyScalar(.989/aspect).add(target);
  } else if (name === 'plan' && aspect < 1.25) {
    position.sub(target).multiplyScalar(1.25/aspect).add(target);
  }
  const fov = aspect < 1.1 && name !== 'plan' ? Math.min(87, angle + (1.1 - aspect)*47) : angle;
  return { position, target, fov };
}

// 自分の顔と手元が両方見えるように、天板の斜め前から見下ろす。
export function deskViewpoint(seat, aspect) {
  const target = seat.pos.clone().setY(1.02);
  const side = seat.group === 'window' ? .25 : .82;
  const offset = new THREE.Vector3(side, .86, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), seat.rot);
  offset.setLength(seat.group === 'tree' ? 2.94 : 2.55);
  return { target, position: target.clone().add(offset), fov: aspect < 1 ? 61 : 49 };
}

// CSSの名札は3Dの物体に隠れないので、幹の反対側や手前の名札と重なるものを除く。
// レイアウトの再計算を避けるため、画面上の位置と幅はカメラの投影と文字数で求める。
export function arrangeLabels(camera, figures, { width, height }) {
  const eye = camera.position;
  const tags = [];
  for (const f of figures.values()) {
    if (!f.root.visible) continue;
    const point = new THREE.Vector3().setFromMatrixPosition(f.label.matrixWorld);
    const dx = point.x - eye.x, dz = point.z - eye.z;
    const t = THREE.MathUtils.clamp(((TREE_Z - eye.z) * dz - eye.x * dx) / (dx * dx + dz * dz || 1), 0, 1);
    const behindTree = eye.y + (point.y - eye.y) * t < 3.3 &&
      Math.hypot(eye.x + dx * t, eye.z + dz * t - TREE_Z) < .78;
    const distance = eye.distanceTo(point);
    point.project(camera);
    const radius = Math.min(80, 11 + f.label.element.textContent.length * 6);
    tags.push({ f, distance, radius, x: point.x * width / 2, y: point.y * height / 2,
      hidden: Math.abs(point.z) > 1 || Math.abs(point.y) > 1 || Math.abs(point.x) > 1 || behindTree });
  }
  const rank = f => f.guest || f.exchanging ? 2 : f.mine ? 1 : 0;
  tags.sort((a, b) => rank(b.f) - rank(a.f) || a.distance - b.distance);
  const visible = [];
  for (const tag of tags) {
    const { f, distance, x, y, radius } = tag;
    const show = !tag.hidden && !visible.some(other =>
      Math.abs(other.x - x) < other.radius + radius + 3 && Math.abs(other.y - y) < 26);
    if (show) visible.push(tag);
    f.label.element.style.visibility = show ? '' : 'hidden';
    f.bubble.visible = show && distance < 10;
  }
}

export function startTour(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const { office: { scene, cutaway } } = createKomorebiOffice(renderer);
  const camera = new THREE.PerspectiveCamera(50, 1, .035, 160);
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3Dオフィス。ドラッグで回転、右ドラッグまたは2本指で移動、ホイールまたはピンチで拡大縮小');
  container.append(canvas);
  camera.position.set(...views.tree[0]);
  const controls = new OrbitControls(camera, canvas);
  controls.minDistance = .6;
  controls.maxDistance = 90;
  controls.maxPolarAngle = Math.PI*.53;
  controls.rotateSpeed = .6;
  controls.listenToKeyEvents(canvas);
  const seatView = document.getElementById('seat');
  let active = 'tree', queued = false;
  function redraw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      camera.position.y = Math.max(.125, camera.position.y);
      cutaway(camera);
      renderer.render(scene, camera);
    });
  }
  controls.addEventListener('change', redraw);
  const buttons = document.querySelectorAll('[data-view]');
  function select(name) {
    active = name;
    const next = officeViewpoint(name, camera.aspect);
    controls.target.copy(next.target);
    camera.position.copy(next.position);
    camera.fov = next.fov;
    camera.updateProjectionMatrix();
    controls.update();
    seatView.hidden = name !== 'tree' && name !== 'seated';
    seatView.querySelector('span').textContent = name === 'seated' ? '外から見る' : '座った目線で見る';
    const location = name === 'seated' ? 'tree' : name;
    for (const b of buttons) b.setAttribute('aria-pressed', String(location === b.dataset.view));
    redraw();
  }
  function zoom(factor) {
    const offset = camera.position.clone().sub(controls.target);
    camera.position.copy(controls.target).addScaledVector(offset, factor);
    controls.update();
  }
  seatView.onclick = () => select(active === 'seated' ? 'tree' : 'seated');
  buttons.forEach(b => b.onclick = () => select(b.dataset.view));
  document.getElementById('reset').onclick = () => select(active);
  document.getElementById('zoom-in').onclick = () => zoom(.8);
  document.getElementById('zoom-out').onclick = () => zoom(1.25);
  const expand = document.getElementById('expand');
  expand.hidden = !document.fullscreenEnabled;
  expand.onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  document.addEventListener('fullscreenchange', () => {
    expand.title = document.fullscreenElement ? '全画面を終了' : '全画面';
    expand.setAttribute('aria-label', expand.title);
  });
  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setDrawingBufferSize(w, h, Math.min(devicePixelRatio, 2, Math.sqrt(3200000 / (w*h))));
    const aspect = w / h;
    const reframe = (camera.aspect < 1) !== (aspect < 1);
    camera.aspect = aspect;
    if (reframe) select(active);
    else {
      camera.updateProjectionMatrix();
      redraw();
    }
  }
  new ResizeObserver(resize).observe(container);
  resize();
  select(active);
}
