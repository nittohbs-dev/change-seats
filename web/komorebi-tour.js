import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { KOMOREBI_SEATS } from './komorebi-layout.js';
import { createKomorebi } from './komorebi-room.js';

// 視点の位置、注視点、縦の画角。入口から木の席を見る高さで開始する。
const seat = KOMOREBI_SEATS.find(s => s.id === 104);
const views = {
  seated: [[seat.x, 1.238, -seat.y], [seat.x + Math.sin(seat.rot), 1.04, -seat.y + Math.cos(seat.rot)], 71],
  tree:   [[-2.10, 1.697, 5.886], [0, 1.222, .6], 63],
  work:   [[7.53, 1.84, 3.13], [4.53, 1.18, -1.36], 54],
  window: [[2.33, 1.71, -2.142], [5.66, 1.352, -5.02], 49],
  booth:  [[-3.646, 1.535, .564], [-5.925, 1.226, 4.48], 58],
  cafe:   [[2.32, 1.74, 2.07], [5.768, 1.11, 4.88], 49],
  plan:   [[4.5, 16.4, 13.6], [0, .46, 0], 48],
};

export function startTour(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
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
  const { model, cutaway } = createKomorebi();
  scene.add(model, light, glow, new THREE.HemisphereLight(0xf5faff, 0xf4eadd, 1.18));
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
    const [eye, target, angle] = views[name];
    controls.target.set(...target);
    camera.position.set(...eye);
    if (name === 'plan' && camera.aspect < 1) {
      camera.position.set(9, 20, 0).sub(controls.target).multiplyScalar(.989/camera.aspect).add(controls.target);
    } else if (name === 'plan' && camera.aspect < 1.25) {
      camera.position.sub(controls.target).multiplyScalar(1.25/camera.aspect).add(controls.target);
    }
    camera.fov = camera.aspect < 1.1 && name !== 'plan'
      ? Math.min(87, angle + (1.1 - camera.aspect)*47) : angle;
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
