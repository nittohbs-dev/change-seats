import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 1単位 = 1m。家具ごとに組み立ててから同じ材質の静止物をまとめる。
export function createKit(model) {
  let seed = 35168;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  const mat = (color, options) => new THREE.MeshStandardMaterial({ color, roughness: .78, ...options });
  function texture(w, h, paint) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    paint(canvas.getContext('2d'), w, h);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 4;
    return map;
  }
  const grain = texture(1024, 512, (ctx, w, h) => {
    ctx.fillStyle = '#faefe0';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 3600; i++) {
      const y = random() * h, x = random() * w - 460;
      ctx.strokeStyle = random() < .52 ? 'rgba(125,72,35,.105)' : 'rgba(255,255,234,.24)';
      ctx.lineWidth = random() ** 4 * 3 + .3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + 100, y + random() * 6, x + 260, y - 4, x + random() * 700, y + 1);
      ctx.stroke();
    }
  });
  function fabric(color, repeats = 1, strength = 80) {
    const map = texture(512, 512, (ctx, w, h) => {
      const pixels = ctx.createImageData(w, h);
      for (let i = 0; i < w * h; i++) {
        const shade = 255 - random() * strength;
        pixels.data.fill(shade, i * 4, i * 4 + 3);
        pixels.data[i * 4 + 3] = 255;
      }
      ctx.putImageData(pixels, 0, 0);
    });
    map.repeat.set(repeats, repeats);
    return mat(color, { map, roughness: 1 });
  }
  const wood = mat(0x997054, { map: grain });
  const oak = mat(0xf4d3a6, { map: grain });
  const black = mat(0x292c31, { roughness: .55 });
  const cream = mat(0xf9f5e9);
  const metal = mat(0xa2a7a9, { metalness: .74, roughness: .3 });
  function group(parent, x, y, z, angle = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = angle;
    parent.add(g);
    return g;
  }
  function mesh(parent, material, geometry, x, y, z) {
    const obj = new THREE.Mesh(geometry, material);
    obj.position.set(x, y, z);
    obj.castShadow = obj.receiveShadow = !material.transparent && !material.isMeshBasicMaterial;
    parent.add(obj);
    return obj;
  }
  function box(p, m, x, y, z, w, h, d, r = 0) {
    return mesh(p, m, r ? new RoundedBoxGeometry(w, h, d, 1, r) : new THREE.BoxGeometry(w, h, d), x, y, z);
  }
  function cyl(p, m, x, y, z, top, bottom, h, n = 24) {
    return mesh(p, m, new THREE.CylinderGeometry(top, bottom, h, n), x, y, z);
  }
  function rod(p, m, start, end, r, rTop = r, n = 8) {
    const a = new THREE.Vector3(...start), b = new THREE.Vector3(...end);
    const mid = a.clone().lerp(b, .5);
    const o = cyl(p, m, mid.x, mid.y, mid.z, rTop, r, a.distanceTo(b), n);
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
    return o;
  }
  const shade = texture(128, 128, ctx => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#311d14');
    g.addColorStop(.5, '#311d1490');
    g.addColorStop(1, '#311d1400');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
  const shades = new Map();
  function shadow(parent, x, z, w, d, opacity = .4, y = .006) {
    if (!shades.has(opacity)) shades.set(opacity, new THREE.MeshBasicMaterial({
      map: shade, transparent: true, depthWrite: false, opacity,
    }));
    const o = mesh(parent, shades.get(opacity), new THREE.PlaneGeometry(w, d), x, y, z);
    o.rotation.x = -Math.PI / 2;
    return o;
  }
  return { THREE, model, group, box, cyl, rod, mesh, mat, wood, oak, black, metal, cream,
    random, shadow, texture, fabric, grain };
}

// 天井や壁など、視点によって隠すものは別々のグループで焼き込む。
export function batch(root) {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const batches = new Map();
  root.traverse(o => {
    if (!o.isMesh || (o.material.transparent && o.material.depthWrite)) return;
    const key = [o.material.id, o.castShadow, o.receiveShadow, o.name].join('/');
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(o);
  });
  for (const meshes of batches.values()) {
    if (meshes.length < 2) continue;
    const parts = meshes.map(o => {
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
      return geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld));
    });
    const first = meshes[0];
    const result = new THREE.Mesh(mergeGeometries(parts), first.material);
    result.name = first.name;
    result.castShadow = first.castShadow;
    result.receiveShadow = first.receiveShadow;
    root.add(result);
    for (const o of meshes) o.removeFromParent();
  }
  function prune(o) {
    for (const child of [...o.children]) {
      if (!child.isGroup) continue;
      prune(child);
      if (!child.children.length) child.removeFromParent();
    }
  }
  prune(root);
}
