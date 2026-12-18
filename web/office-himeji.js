// 姫路駅北口の6階を想定した窓景。外を向いた視線だけをパノラマに投影する。
// 模型の長い窓（+Z）を大手前通りに向け、隣の壁（−X）にはその右側の街並みを続ける。
import * as THREE from 'three';
import { CEILING_HEIGHT_M, underCeiling } from './office-ceiling.js';

const eyeX = -20.9;  // 柱と柱の中央
const eyeZ = 15.5;

export function windowView(k) {
  const position = new THREE.Vector3(eyeX, 1.56 * k, eyeZ);
  return { position, target: position.clone().add(new THREE.Vector3(0, -1.75, 9.5)) };
}

function panorama(path, side, k, invalidate) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      city: { value: null },
      origin: { value: windowView(k).position },
      units: { value: k },
      side: { value: side },
    },
    vertexShader: `
      varying vec3 sight;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        sight = world.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform sampler2D city;
      uniform vec3 origin;
      uniform float units;
      uniform bool side;
      varying vec3 sight;
      void main() {
        // 目線を地上約20mとして、足元の広場は視点移動に追従させ、遠い天守はほぼ動かさない。
        vec3 delta = (cameraPosition - origin) / units;
        vec3 ray = normalize(sight);
        float invDistance = max(1.0 / 1400.0, -ray.y / (20.0 + delta.y));
        ray = normalize(ray + delta * invDistance);
        vec2 facing = side ? vec2(-ray.z, -ray.x) : vec2(-ray.x, ray.z);
        float azimuth = atan(facing.x, max(facing.y, 0.0001));
        float elevation = asin(clamp(ray.y, -1.0, 1.0));

        // 同じ方向を向いた複数の窓にも、地平線をそろえて連続した景色を映す。
        float x = 0.39 * azimuth;
        if (abs(x) > 0.38) x = sign(x) * (0.38 + 0.12 * tanh((abs(x) - 0.38) / 0.12));
        float u = 0.50 + x;
        float v = 0.71 + elevation * 1.17;
        // 窓に近寄って真下や真上を見ても、画像の端で線状に引き伸ばさない。
        if (v < 0.14) v = 0.14 * exp((v - 0.14) / 0.14);
        if (v > 0.90) v = 1.0 - 0.10 * exp((0.90 - v) / 0.10);
        gl_FragColor = texture2D(city, vec2(u, v));
        #include <colorspace_fragment>
      }`,
  });
  let state = 'idle', pending;
  function load() {
    if (state === 'ready') return;
    if (state === 'loading') return pending;
    state = 'loading';
    pending = new THREE.TextureLoader().loadAsync(path).then((texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      material.uniforms.city.value = texture;
      state = 'ready';
      invalidate();
    }, () => { state = 'failed'; invalidate(); });
    return pending;
  }
  return { material, load, get state() { return state; } };
}

export function createWindowView(scene, model, k, invalidate) {
  const north = panorama('/static/himeji-north.webp', false, k, invalidate);
  const east = panorama('/static/himeji-east.webp', true, k, invalidate);
  // ガラスの外側にだけ片面の板を置く。元の窓枠・室内の仕切りには触れない。
  const panes = [];
  for (const name of ['mat_wall_32', 'mat_wall_33', 'mat_wall_34']) {
    const glass = model.getObjectByName(name);
    if (!glass) continue;
    const bounds = new THREE.Box3().setFromObject(glass);
    bounds.max.y = CEILING_HEIGHT_M * k;
    const size = bounds.getSize(new THREE.Vector3());
    const front = size.x > size.z;
    const city = front ? north : east;
    const view = new THREE.Mesh(new THREE.PlaneGeometry(front ? size.x : size.z, size.y), city.material);
    bounds.getCenter(view.position);
    if (front) view.position.z = bounds.max.z + 0.01;
    else view.position.x = bounds.min.x - 0.01;
    view.rotation.y = front ? Math.PI : Math.PI / 2;
    view.visible = false;
    view.renderOrder = 1;
    scene.add(view);
    panes.push({ glass, view, bounds, city, opacity: glass.material.opacity });
  }

  // 俯瞰だけなら画像の転送もテクスチャの確保も不要。初めて視野に入る方向だけ読み込む。
  const frustum = new THREE.Frustum(), matrix = new THREE.Matrix4();
  function update(camera, loading = null) {
    const inside = model.visible && underCeiling(camera.position, k);
    if (inside && (loading || north.state === 'idle' || east.state === 'idle')) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
    for (const { glass, view, city, bounds, opacity } of panes) {
      const facing = city === north ? camera.position.z < bounds.min.z : camera.position.x > bounds.max.x;
      const visible = inside && facing && glass.visible;
      if (visible && (loading || city.state === 'idle') && frustum.intersectsBox(bounds)) {
        const task = city.load();
        if (task) loading?.add(task);
      }
      if (loading) continue; // 撮影準備中は表示中の窓を変えない。
      view.visible = visible && city.state === 'ready';
      glass.material.opacity = inside ? 0.035 : opacity;
    }
  }
  return {
    load() {
      north.load();
      if (east.state === 'failed') east.load();
    },
    async prepare(camera) {
      const loading = new Set();
      update(camera, loading);
      if (!loading.size) return;
      let timer;
      try {
        await Promise.race([Promise.all(loading), new Promise((resolve) => { timer = setTimeout(resolve, 1200); })]);
      } finally {
        clearTimeout(timer);
      }
    },
    update,
    get failed() { return north.state === 'failed'; },
  };
}
