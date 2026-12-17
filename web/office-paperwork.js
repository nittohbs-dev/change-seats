// 机の上の書類。1段を薄い紙の束として扱い、全席の紙と付箋をそれぞれ一括描画する。
const LEVEL = {
  CAPTURING: 0.18, CHECKING: 0.25, ANALYZING: 0.65, WRITING: 0.6,
  CODEX_ANALYZING: 0.88, PREPARING: 0.9, PUBLISHING: 1,
  REEL_SCRIPT: 0.38, REEL_CREATING: 0.6, REEL_EDITING: 0.82, REEL_PUBLISHING: 1, REEL_ANALYZING: 0.75,
};
const LAYERS = 12;
const LANDING = 0.36, STAGGER = 0.1; // 1束が着地する秒数と、次の束が動き始めるまでの秒数

// 実運用の進行中だけ。完了報告や見本、撮影テスト、普段の仕草には積まない。
export function taskPaperLevel(f) {
  if (f.consulting || f.battling) return 0;
  if (f.notice) return LEVEL[f.notice.kind] ?? 0;
  return f.automationLine && f.automationLine === f.taskLine ? 0.6 : 0;
}

// 1枚のテクスチャに報告書の表と、断面の白・生成りの紙の層をまとめる。
function report(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const c = canvas.getContext('2d');
  function rect(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  rect(0, 0, 512, 512, '#fffef8');
  rect(32, 28, 48, 42, '#146c71');
  rect(42, 48, 8, 12, '#fff');
  rect(54, 40, 8, 20, '#fff');
  rect(66, 35, 6, 25, '#fff');
  c.fillStyle = '#173b54';
  c.font = 'bold 33px sans-serif';
  c.fillText('INSIGHTS', 98, 59);
  rect(388, 39, 88, 15, '#fa866e');
  rect(32, 92, 444, 4, '#91b3b9');
  rect(32, 120, 444, 172, '#e0f1f5');
  ['#199d9a', '#f2b343', '#fa7769'].forEach((color, i) => {
    const p = [0, 0.56, 0.81, 1];
    c.beginPath();
    c.strokeStyle = color;
    c.lineWidth = 27;
    c.arc(128, 206, 49, Math.PI * (2 * p[i] - 0.5), Math.PI * (2 * p[i + 1] - 0.51));
    c.stroke();
  });
  [45, 85, 58, 108, 88, 127].forEach((v, i) => rect(228 + i * 38, 268 - v, 25, v, i === 5 ? '#f28a67' : '#198887'));
  for (let i = 0; i < 5; i++) {
    rect(32, 320 + i * 26, 15, 13, i % 2 ? '#ffab50' : '#239d97');
    rect(63, 320 + i * 26, [360, 285, 410, 320, 244][i], 11, i ? '#98a6b4' : '#465d73');
  }
  rect(0, 464, 512, 48, '#fff6de');
  for (let i = 0; i < 5; i++) rect(0, 466 + i * 9, 512, 3, i === 4 ? '#998872' : '#d3c9b4');
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export function createPaperwork(THREE, k, seats, group) {
  const stacks = new Map();
  const pose = new THREE.Object3D();
  let papers, tabs, palette;
  function batch(geometry, material) {
    const mesh = new THREE.InstancedMesh(geometry, material, seats.size * LAYERS);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  }
  function prepare() {
    const geo = new THREE.BoxGeometry();
    const uv = geo.attributes.uv;
    // BoxGeometry の +Y 面。席の正面が +Z なので、机の手前から読める向きにする。
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      if (Math.floor(i / 4) === 2) uv.setXY(i, 1 - u, 1 - (4 + v * 452) / 512);
      else uv.setXY(i, u, (4 + v * 40) / 512);
    }
    papers = batch(geo, new THREE.MeshStandardMaterial({ map: report(THREE), roughness: 0.92 }));
    tabs = batch(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.82 }));
    palette = [0xff7766, 0x20bda8, 0xffbd30, 0x6198ff].map(v => new THREE.Color(v));
  }

  function draw({ laptop, small, layers }) {
    const w = small ? 0.044 : 0.216, d = small ? 0.122 : 0.278, h = small ? 0.006 : 0.017;
    const x = small ? -0.237 : -0.304, z = small ? -0.073 : 0.031;
    let y = 0.002;
    laptop.updateMatrix();
    for (let i = 0; i < LAYERS; i++) {
      const t = layers[i];
      if (!t) continue;
      const ease = t * t * (3 - 2 * t);
      const slide = 1 - ease;
      const yaw = (small ? Math.PI / 2 : 0) + 0.061 * Math.sin((i + 1) * 4.1);
      const lift = h * (ease * 0.5 + slide * 1.6);
      const px = x + w * (0.027 * Math.sin(i * 7) + slide * 0.083);
      const pz = z + d * (0.018 * Math.cos(i * 5) + (small ? 0 : slide * 0.23));
      const scale = 1 - 0.94 * slide * slide;
      pose.position.set(px, y + lift, pz).multiplyScalar(k);
      pose.rotation.set(0, yaw, 0);
      pose.scale.set(w * scale, h * ease, d * scale).multiplyScalar(k);
      pose.updateMatrix();
      papers.setMatrixAt(papers.count++, pose.matrix.premultiply(laptop.matrix));
      // 横に少しだけはみ出す色見出し。段ごとに奥行きをずらす。
      const tx = -0.505 * w * scale, tz = (i % 4 - 1.5) * d * 0.22 * scale;
      pose.position.set(px + Math.cos(yaw) * tx + Math.sin(yaw) * tz, y + lift + h * 0.39 * ease,
        pz - Math.sin(yaw) * tx + Math.cos(yaw) * tz).multiplyScalar(k);
      pose.scale.set(w * 0.17 * scale, h * 0.27 * ease, d * 0.16 * scale).multiplyScalar(k);
      pose.updateMatrix();
      tabs.setColorAt(tabs.count, palette[i % palette.length]);
      tabs.setMatrixAt(tabs.count++, pose.matrix.premultiply(laptop.matrix));
      y += h * ease;
    }
  }

  function update(figures, dt, reducedMotion) {
    let dirty = false;
    for (const [id, s] of stacks) {
      if (figures.get(id)?.laptop !== s.laptop || !s.laptop.visible) {
        stacks.delete(id);
        dirty = true;
      }
    }
    for (const [id, f] of figures) {
      if (!f.laptop?.visible) continue;
      const goal = Math.round(taskPaperLevel(f) * LAYERS);
      let s = stacks.get(id);
      if (!s && !goal) continue;
      if (!s) {
        s = { laptop: f.laptop, small: seats.get(id).group === 'L', layers: new Float64Array(LAYERS) };
        stacks.set(id, s);
      }
      // 下から積み、上から片付ける。直前の束との時間差を保ち、低FPSでも一斉に動き出さないようにする。
      const step = reducedMotion ? 1 : dt / LANDING, gap = STAGGER / LANDING;
      const layers = s.layers;
      for (let i = 0; i < goal; i++) {
        const below = layers[i - 1] ?? 1, v = layers[i];
        if (v === 1) continue;
        const ceiling = below === 1 ? 1 : Math.max(0, below - gap);
        layers[i] = Math.min(ceiling, v + step);
        if (v !== layers[i]) dirty = true;
      }
      for (let i = LAYERS - 1; i >= goal; i--) {
        const above = layers[i + 1] ?? 0, v = layers[i];
        if (v === 0) continue;
        const floor = above === 0 ? 0 : Math.min(1, above + gap);
        layers[i] = Math.max(floor, v - step);
        if (v !== layers[i]) dirty = true;
      }
      if (!goal && !s.layers[0]) stacks.delete(id);
    }
    if (!dirty) return;
    if (!papers) prepare();
    papers.count = tabs.count = 0;
    for (const s of stacks.values()) draw(s);
    papers.visible = tabs.visible = papers.count > 0;
    papers.instanceMatrix.needsUpdate = tabs.instanceMatrix.needsUpdate = true;
    if (tabs.count) tabs.instanceColor.needsUpdate = true;
  }

  function dispose() {
    stacks.clear();
    for (const mesh of [papers, tabs]) {
      if (!mesh) continue;
      mesh.removeFromParent();
      mesh.material.map?.dispose();
      mesh.material.dispose();
      mesh.geometry.dispose();
      mesh.dispose();
    }
    papers = tabs = null;
  }
  return { update, dispose };
}
