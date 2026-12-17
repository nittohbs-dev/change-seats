// 分身の両手で持つ撮影用の小道具。人物とは別のグループにまとめ、実際の撮影中は一括で隠せる。
const DURATION = 2.4, SHUTTER = 1.2;
function smooth(x) {
  x = Math.max(0, Math.min(1, x));
  return x * x * (3 - 2 * x);
}

// アルミの天板、革張りの胴、繰り出しレンズ、背面モニター。単位はm、レンズの正面は +Z。
// 動かない部分を頂点色つきの1メッシュにまとめ、全員で共用する。
function cameraGeometry(T) {
  const xyz = [], normals = [], colors = [], indices = [];
  const silver = 0xd4d9db, gunmetal = 0x4d5961, leather = 0x1c252d, black = 0x0d141c;
  const paint = new T.Color();
  function part(geo, color, x, y, z) {
    const first = xyz.length / 3;
    geo.translate(x, y, z);
    xyz.push(...geo.attributes.position.array);
    normals.push(...geo.attributes.normal.array);
    paint.setHex(color);
    const count = geo.attributes.position.count;
    for (let i = 0; i < count; i++) colors.push(paint.r, paint.g, paint.b);
    if (geo.index) for (const i of geo.index.array) indices.push(first + i);
    else for (let i = 0; i < count; i++) indices.push(first + i);
    geo.dispose();
  }
  function block(x, y, z, w, h, d, color, radius = 0) {
    if (!radius) return part(new T.BoxGeometry(w, h, d), color, x, y, z);
    const shape = new T.Shape(), a = w / 2, b = h / 2, r = radius;
    shape.moveTo(-a + r, -b);
    shape.lineTo(a - r, -b); shape.quadraticCurveTo(a, -b, a, -b + r);
    shape.lineTo(a, b - r); shape.quadraticCurveTo(a, b, a - r, b);
    shape.lineTo(-a + r, b); shape.quadraticCurveTo(-a, b, -a, b - r);
    shape.lineTo(-a, -b + r); shape.quadraticCurveTo(-a, -b, -a + r, -b);
    const geo = new T.ExtrudeGeometry(shape, {
      depth: d - 0.004, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 1, curveSegments: 3,
    });
    part(geo, color, x, y, z - d / 2 + 0.002);
  }
  function disc(x, y, z, radius, depth, color, top = false) {
    const geo = new T.CylinderGeometry(radius, radius, depth, radius > 0.03 ? 32 : 16);
    if (!top) geo.rotateX(Math.PI / 2);
    part(geo, color, x, y, z);
  }
  block(0, 0, 0, 0.246, 0.139, 0.074, leather, 0.014);
  block(0, 0.057, 0, 0.248, 0.034, 0.078, silver, 0.006);
  block(0, -0.068, 0, 0.244, 0.009, 0.075, silver, 0.003);
  block(-0.095, -0.01, 0.042, 0.049, 0.106, 0.036, gunmetal, 0.011);
  for (let i = 0; i < 5; i++) block(-0.096, -0.048 + 0.018 * i, 0.06, 0.039, 0.005, 0.003, leather);
  disc(-0.088, 0.082, 0.01, 0.021, 0.014, black, true);
  disc(-0.088, 0.09, 0.01, 0.016, 0.008, 0xe45b39, true);
  disc(0.082, 0.081, 0, 0.026, 0.014, gunmetal, true);
  disc(0.082, 0.09, 0, 0.022, 0.004, silver, true);
  block(0, 0.079, -0.008, 0.05, 0.009, 0.046, gunmetal);
  block(0.082, 0.055, 0.041, 0.051, 0.02, 0.006, 0xfff3cf);
  disc(-0.079, 0.055, 0.042, 0.007, 0.007, 0xe44835);
  // 鏡筒の黒と銀のリング、深い青緑のガラスと小さな映り込み。
  function ring(z, radius, depth, color) { disc(0.008, -0.009, z, radius, depth, color); }
  ring(0.046, 0.071, 0.02, silver);
  ring(0.065, 0.067, 0.026, black);
  ring(0.078, 0.068, 0.006, 0xc99448);
  ring(0.092, 0.062, 0.023, leather);
  ring(0.105, 0.063, 0.005, silver);
  ring(0.109, 0.057, 0.007, black);
  ring(0.113, 0.045, 0.003, 0x326476);
  ring(0.115, 0.037, 0.002, 0x142941);
  ring(0.117, 0.022, 0.002, black);
  disc(-0.009, 0.01, 0.119, 0.01, 0.003, 0xc5f6fa);
  disc(0.027, -0.03, 0.119, 0.005, 0.003, 0x66b9c5);
  block(0.015, -0.006, -0.042, 0.168, 0.103, 0.012, black, 0.008);
  block(0.015, -0.006, -0.049, 0.15, 0.085, 0.003, 0x386577);
  block(0.015, -0.029, -0.051, 0.148, 0.037, 0.002, 0x264352);
  for (const s of [-1, 1]) for (const t of [-1, 1]) {
    block(0.015 + s * 0.024, -0.006 + t * 0.012, -0.054, 0.003, 0.011, 0.002, 0x82f4cd);
    block(0.015 + s * 0.019, -0.006 + t * 0.016, -0.054, 0.012, 0.003, 0.002, 0x82f4cd);
  }
  disc(-0.095, -0.012, -0.042, 0.021, 0.01, silver);
  disc(-0.095, -0.012, -0.049, 0.013, 0.006, black);
  const merged = new T.BufferGeometry();
  for (const [key, values] of [['position', xyz], ['normal', normals], ['color', colors]]) {
    merged.setAttribute(key, new T.Float32BufferAttribute(values, 3));
  }
  merged.setIndex(indices);
  return merged;
}

// シャッターの合図は小さな光だけ。部屋の照明や画面の露出には触れない。
function glint(T) {
  const n = 64, rgba = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n * 2 - 1, v = (y + 0.5) / n * 2 - 1;
    const r = Math.hypot(u, v);
    const rays = Math.exp(-22 * Math.min(Math.abs(u), Math.abs(v)));
    const strength = Math.exp(-8 * r * r) + rays * Math.max(0, 1 - r);
    rgba.set([255, 236, 173, 255 * Math.min(1, strength)], (y * n + x) * 4);
  }
  const tex = new T.DataTexture(rgba, n, n);
  tex.magFilter = tex.minFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createPhotographer(THREE, k, group) {
  const pool = [];
  const left = new THREE.Vector3(), right = new THREE.Vector3();
  let geometry, material, spark;
  function make() {
    geometry ??= cameraGeometry(THREE);
    material ??= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.25, roughness: 0.42 });
    spark ??= glint(THREE);
    const body = new THREE.Mesh(geometry, material);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: spark, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
    }));
    glow.position.set(0.081, 0.083, 0.056);
    body.add(glow);
    return { body, glow };
  }

  function pose(f, t, reduced, { body, glow }) {
    const shot = f.remoteShot;
    const end = Math.min(t, (shot?.end ?? DURATION) - t);
    const offset = t - (shot ? shot.flash ?? Infinity : SHUTTER);
    const grip = reduced ? 1 : smooth(end / 0.43);
    const review = shot && !reduced ? smooth((offset - 0.6) / 1.2) * grip : 0;
    const raise = reduced ? 1 : smooth((end - 0.28) / 0.55) * (1 - 0.85 * review);
    const scale = reduced ? 1 : smooth((end - 0.26) / 0.22);
    const seated = THREE.MathUtils.clamp(-f.torso.position.z / (0.05 * k), 0, 1);
    if (shot && !reduced) {
      // 見回して構図を探し、シャッター直前に静止。撮ったらカメラを下げて背面モニターを見る。
      const scanning = smooth(Math.min(end, -offset) / 1.2);
      f.pelvis.rotation.y += Math.sin(t * 1.24) * (0.4 - 0.17 * seated) * scanning;
      f.torso.rotation.x += 0.13 * review;
    }
    // 胸の前でまず両手を合わせる。着席中はノートPCの上を通す。
    const ren = !!f.sync;
    const low = 1.24 + (ren ? 0.34 : 0.41) * seated;
    const high = ren ? 1.84 + 0.06 * seated : 1.76;
    const swing = -(low + (high - low) * raise);
    // レンは着席に応じて肘を曲げるため、両手の間隔が約27cmになるよう肩を内側へ寄せる。
    const inward = ren ? 0.176 + 0.074 * seated + 0.153 * seated * seated : 0.234;
    for (const arm of [f.armL, f.armR]) {
      arm.rotation.x += (swing - arm.rotation.x) * grip;
      arm.rotation.z += ((arm === f.armL ? inward : -inward) - arm.rotation.z) * grip;
    }
    if (!scale) { body.visible = false; return; }
    body.visible = true;

    // レンの手だけはボーンの最新位置が必要。手首から手のひらの中央までの距離はGLBの座標系。
    if (ren) {
      f.sync();
      f.pelvis.getObjectByName('HandL').localToWorld(left.set(-0.005, -0.072, 0.017));
      f.pelvis.getObjectByName('HandR').localToWorld(right.set(0.005, -0.072, 0.017));
    } else {
      f.armL.localToWorld(left.set(0, -0.54 * k, 0));
      f.armR.localToWorld(right.set(0, -0.54 * k, 0));
    }
    // group は office.scene 直下の、変換を持たない専用グループ。
    body.position.lerpVectors(left, right, 0.5);
    f.pelvis.getWorldQuaternion(body.quaternion);
    body.translateY(0.006 * k);
    body.translateZ(0.018 * k);
    body.rotateX(0.13 + 0.26 * (1 - raise));
    body.scale.setScalar(k * scale);
    const pulse = reduced ? 0 : smooth(1 - Math.abs(offset) / (shot ? 0.34 : 0.19));
    glow.visible = pulse > 0;
    if (pulse) {
      glow.material.opacity = 0.86 * pulse;
      glow.scale.setScalar(0.11 + (shot ? 0.58 : 0.09) * pulse);
    }
  }

  let used = 0;
  function update(figures, dt, reduced) {
    let count = 0;
    for (const f of figures.values()) {
      const t = f.shotTime;
      if (!Number.isFinite(t) || t < 0 || t >= (f.remoteShot?.end ?? DURATION) || !f.root.visible || f.battling ||
          f.lids?.visible || f.anger?.visible) continue;
      const rig = pool[count] ??= make();
      if (!rig.body.parent) group.add(rig.body);
      pose(f, t, reduced, rig);
      count++;
    }
    while (used > count) pool[--used].body.removeFromParent();
    used = count;
  }

  function dispose() {
    for (const { body, glow } of pool) {
      body.removeFromParent();
      glow.material.dispose();
    }
    geometry?.dispose();
    material?.dispose();
    spark?.dispose();
    pool.length = used = 0;
    geometry = material = spark = null;
  }
  return { update, dispose };
}
