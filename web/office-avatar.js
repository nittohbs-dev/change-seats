// 分身の形とコスチューム（バーチャルオフィスと、マイページの見本で同じものを使う）
// 分身：豆のような体（頭と胴が一体）に、出っぱった丸い目・小さな鼻・頭の芽と耳、細長い腕、ふくらんだ脚、平たい足。
// 腰・膝・肩を関節（Group）にして、座る・立つ・歩く・喧嘩を、関節の角度で表す（角度は office-view.js が決める）。
// コスチュームは、体・腕・脚に「少し大きい服の形」を重ねて作る。長さの単位はメートル（× k）

// キャラクターと服は別々に選ぶ。既存のアカウントにはこれまでのぬくもを表示する。
export const AVATARS = [
  { id: 'nukumo', name: 'ぬくも', note: '頭に小さな芽', color: '#8e5cc7' },
  { id: 'komugi', name: 'こむぎ', note: '金色のキツネ', color: '#ef932d' },
  { id: 'shizuku', name: 'しずく', note: '水色の小竜', color: '#26b7ce' },
  { id: 'momone', name: 'ももね', note: '花飾りのウサギ', color: '#f58da6' },
  { id: 'ren', name: 'レン', note: 'スーツ姿の会社員', color: '#324860', model: true },
  // secret：マイページの一覧には出さず、キャラクターコードを入れた人だけが選べる（コードはサーバーだけが知っている）
  { id: 'marin', name: 'マリン', note: '水着の女性', color: '#2f7fd8', model: true, secret: true },
];
export const avatarOf = (id) => AVATARS.find((c) => c.id === id)?.id ?? 'nukumo';
/** 3Dモデル（web/office-ren.js）で描く分身か。服は選べず、モデルの服装で登場する */
export const isModelAvatar = (id) => AVATARS.some((c) => c.id === id && c.model);
export const THIGH = 0.42, SHIN = 0.46;          // 太もも・すねの長さ（m）

/** 選べるコスチューム（id はサーバーに保存する値。サーバーの AccountService.COSTUMES と同じにする） */
export const COSTUMES = [
  { id: 'none', name: 'いつもの', note: 'キャラそのまま' },
  { id: 'suit', name: 'スーツ', note: '紺のスーツに赤いネクタイ' },
  { id: 'chef', name: 'コックさん', note: '白いコック帽とコックコート' },
  { id: 'ninja', name: '忍者', note: '黒装束に赤いはちまき' },
];
export const costumeOf = (id) => (COSTUMES.some((c) => c.id === id) ? id : 'none');

/**
 * 同じキャラクター・服・王冠の分身は部品ごとにまとめて描く。形と材質は組み合わせごとに1組で、
 * 人ごとに持つのはポーズを付けるための関節・部品の位置だけ。
 */
export function createAvatarPool(THREE, k, scene, capacity) {
  const templates = new Map(), batches = new Map();
  function make(costume, avatar = 'nukumo', crowned = false) {
    const key = avatar + ':' + costume + (crowned ? ':crown' : '');
    if (!templates.has(key)) templates.set(key, buildAvatar(THREE, k, costume, avatar, crowned));
    const template = templates.get(key);
    const nodes = new Map();
    function copy(part) {
      const node = new THREE.Object3D().copy(part, false);
      nodes.set(part, node);
      if (part.isMesh) {
        if (!batches.has(part)) {
          const batch = new THREE.InstancedMesh(part.geometry, part.material, capacity);
          batch.castShadow = part.castShadow;
          batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          batch.frustumCulled = false;  // 毎フレーム移動するので、初期位置で描画を省略しない
          batches.set(part, batch);
          scene.add(batch);
        }
        node.batch = batches.get(part);
      }
      for (const child of part.children) node.add(copy(child));
      return node;
    }
    const root = copy(template.root);
    const leg = ({ thigh, knee }) => ({ thigh: nodes.get(thigh), knee: nodes.get(knee) });
    return {
      root, pelvis: nodes.get(template.pelvis), torso: nodes.get(template.torso), top: template.top,
      eyes: nodes.get(template.eyes), lids: nodes.get(template.lids),
      armL: nodes.get(template.armL), armR: nodes.get(template.armR), L: leg(template.L), R: leg(template.R),
    };
  }

  // scene の行列更新後、影を描く前に呼ぶ。外出中の人や閉じた目などは数に入れない。
  function collect(node) {
    const batch = node.batch;
    if (batch) batch.setMatrixAt(batch.count++, node.matrixWorld);
  }
  function sync(figures, scattered) {
    for (const batch of batches.values()) batch.count = 0;
    // 独自の骨格を持つ分身は個別に描画するので、ボーンをたどらない。
    for (const person of figures) if (!person.sync) person.root.traverseVisible(collect);
    // 敗北時のパーツは本人を隠した分だけ、同じ描画枠と材質を使う。
    scattered?.traverseVisible(collect);
    for (const batch of batches.values()) {
      batch.visible = batch.count > 0;
      if (batch.visible) batch.instanceMatrix.needsUpdate = true;
    }
  }
  return { make, sync };
}

/** 王冠の底の中心が原点。マスコットと、頭の骨格があるレンで同じ形を使う。 */
export function buildCrown(THREE) {
  const crown = new THREE.Group();
  crown.name = 'crown';
  const gold = new THREE.MeshStandardMaterial({ color: 0xffc62b, emissive: 0x653700, metalness: 0.3, roughness: 0.28 });
  const ruby = new THREE.MeshStandardMaterial({ color: 0xda123d, roughness: 0.2 });
  const sapphire = new THREE.MeshStandardMaterial({ color: 0x1671d8, roughness: 0.2 });
  const part = (geometry, material, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    crown.add(mesh);
    return mesh;
  };
  // 丸い縁から外側へ開く金の帯。上端だけを5つの山にし、上から見ても厚みを残す。
  const profile = [[0, 0], [0.133, 0], [0.145, 0.007], [0.145, 0.019], [0.136, 0.025],
    [0.149, 0.065], [0.179, 0.17], [0.167, 0.17], [0.137, 0.065], [0.127, 0.025], [0, 0.025]];
  const points = 5, segments = 8;
  const band = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), points * segments);
  const p = band.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) < 0.1) continue;
    const sector = Math.floor(i / profile.length);
    const drop = 1 - Math.abs(2 * (sector % segments) / segments - 1);
    p.setXYZ(i, p.getX(i) * (1 - 0.15 * drop), 0.17 - 0.095 * drop, p.getZ(i) * (1 - 0.15 * drop));
  }
  band.computeVertexNormals();
  part(band, gold, 0, 0, 0);
  part(new THREE.SphereGeometry(0.136, 20, 12), ruby, 0, 0.045, 0).scale.y = 0.48;
  const pearl = new THREE.SphereGeometry(0.019, 10, 8), gem = new THREE.OctahedronGeometry(0.03);
  for (let i = 0; i < points; i++) {
    const angle = i * Math.PI * 2 / points, x = Math.sin(angle), z = Math.cos(angle);
    part(pearl, gold, 0.173 * x, 0.17, 0.173 * z);
    const stone = part(gem, i === 1 || i === 4 ? sapphire : ruby, 0.151 * x, 0.067, 0.151 * z);
    stone.rotation.y = angle;
    stone.scale.set(0.9, 1.22, 0.58);
  }
  return crown;
}

/**
 * 分身を1体作る。costume は COSTUMES、avatar は AVATARS の id。
 * 戻り値：root（置く場所）・pelvis（腰）・torso（体）・L/R（脚の thigh・knee）・armL/armR（肩）・top（頭のてっぺんの高さ。名前を出す高さ）
 */
export function buildAvatar(THREE, k, costume = 'none', avatar = 'nukumo', crowned = false) {
  // 普段のレン・マリンは office-ren.js で描く。怪獣戦でパーツが外れる時だけ、スーツ姿・水着姿の玩具にする。
  const toyRen = avatar === 'ren', toyMarin = avatar === 'marin';
  if (toyRen) costume = 'suit';
  if (toyMarin) costume = 'none';
  const character = AVATARS.find((c) => c.id === avatar) ?? AVATARS[0];
  const original = character.id === 'nukumo';
  const root = new THREE.Group();
  const mat = (color, roughness = 0.55, side = THREE.FrontSide) => new THREE.MeshStandardMaterial({ color, roughness, side });
  const body = mat(toyRen ? 0xffc68f : toyMarin ? 0xf2c9a9 : character.color);
  const paws = original || toyRen || toyMarin ? body : mat({ komugi: 0x74402e, shizuku: 0x1976b9, momone: 0xffefd9 }[character.id]);
  const mesh = (parent, geo, material, x, y, z, scale = null) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x * k, y * k, z * k);
    if (scale) m.scale.set(...scale);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const ball = (r, w = 16, h = 12) => new THREE.SphereGeometry(r * k, w, h);
  const pelvis = new THREE.Group();
  root.add(pelvis);

  // 体：下がふくらみ、上が少し細い豆の形（腰の少し下から、高さ約0.9m）。輪郭を曲線にして回転させる
  const outline = new THREE.SplineCurve([
    [0, -0.08], [0.15, -0.065], [0.23, 0.0], [0.26, 0.14], [0.26, 0.28], [0.24, 0.42],
    [0.215, 0.56], [0.2, 0.66], [0.17, 0.75], [0.1, 0.8], [0, 0.815],
  ].map(([r, y]) => new THREE.Vector2(r * k, y * k)));
  const torso = mesh(pelvis, new THREE.LatheGeometry(outline.getPoints(28), 28), body, 0, 0, 0);
  // 顔（正面＝+z）：出っぱった白い目と黒目、小さな鼻
  const eyeWhite = mat(0xffffff, 0.3), pupil = mat(original ? 0x222222 : 0x302039, 0.3);
  const eyes = new THREE.Group(), lids = new THREE.Group();
  eyes.position.y = 0.6 * k;
  lids.position.copy(eyes.position);
  lids.visible = false;
  torso.add(eyes, lids);
  for (const sx of [-1, 1]) {
    mesh(eyes, ball(original ? 0.048 : 0.054), eyeWhite, sx * 0.075, 0, 0.185, [1, 1, 0.75]);
    mesh(eyes, ball(original ? 0.02 : 0.033, 12, 8), pupil, sx * 0.07, 0, 0.222);
    if (!original) mesh(eyes, ball(0.009, 8, 6), eyeWhite, sx * 0.07 - 0.009, 0.012, 0.251);
    // まぶたは丸い顔の表面に沿わせる。
    const lid = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.035, 0, 0.207).multiplyScalar(k),
      new THREE.Vector3(sx * 0.075, -0.017, 0.199).multiplyScalar(k),
      new THREE.Vector3(sx * 0.113, 0, 0.175).multiplyScalar(k),
    ]);
    mesh(lids, new THREE.TubeGeometry(lid, 8, 0.009 * k, 6), pupil, 0, 0, 0);
    if (original) mesh(torso, ball(0.032, 12, 8), body, sx * 0.11, 0.765, 0, [1, 0.8, 0.8]);
  }
  if (original) mesh(torso, ball(0.013, 10, 8), body, 0, 0.52, 0.222);
  if (original && !crowned) {
    const sprout = mat(0x6fbf5a, 0.6);
    const stem = mesh(torso, new THREE.CapsuleGeometry(0.008 * k, 0.07 * k, 4, 6), sprout, 0.01, 0.85, 0);
    stem.rotation.z = -0.3;
    const leaf = mesh(torso, ball(0.035, 12, 8), sprout, 0.045, 0.895, 0, [1, 0.35, 0.6]);
    leaf.rotation.z = 0.5;
  } else if (toyRen) {
    // 丸い髪に左右で長さを変えた前髪を重ねる。顔と一緒に転がるよう、すべて胴体に付ける。
    const hair = mat(0x242131, 0.4);
    mesh(torso, ball(0.226, 24, 16), hair, 0, 0.691, -0.041, [1, 0.81, 0.97]);
    mesh(torso, ball(0.157), hair, -0.057, 0.751, 0.136, [1, 0.41, 0.59]).rotation.z = 0.3;
    mesh(torso, ball(0.097), hair, 0.135, 0.727, 0.12, [1, 0.55, 0.74]).rotation.z = -0.58;
    for (const sx of [-1, 1]) mesh(torso, ball(0.04, 12, 8), body, sx * 0.204, 0.575, 0.02);
    mesh(torso, ball(0.021, 12, 8), body, 0, 0.523, 0.219);
  } else if (toyMarin) {
    // マリンの玩具：茶色の長い髪（前髪を横に流し、背中まで下ろす）。水着は下のコスチュームの所で付ける
    const hair = mat(0x5b3a29, 0.45);
    mesh(torso, ball(0.226, 24, 16), hair, 0, 0.691, -0.041, [1, 0.81, 0.97]);
    mesh(torso, ball(0.157), hair, 0.05, 0.756, 0.13, [1, 0.38, 0.56]).rotation.z = -0.35;
    mesh(torso, ball(0.2, 20, 14), hair, 0, 0.5, -0.15, [1.05, 1.3, 0.45]);
    for (const sx of [-1, 1]) mesh(torso, ball(0.06, 12, 10), hair, sx * 0.19, 0.5, 0.06, [0.6, 1.6, 0.7]);
    mesh(torso, ball(0.021, 12, 8), body, 0, 0.523, 0.219);
  }

  const leg = (sx) => {
    const thigh = new THREE.Group();
    thigh.position.set(sx * k, 0, 0);
    pelvis.add(thigh);
    // 真ん中がふくらんだ太もも・すね（球を縦に伸ばしたもの）、膝の丸い関節、前に伸びた平たい足
    mesh(thigh, ball(0.075), body, 0, -THIGH / 2, 0, [1, THIGH / 2 / 0.075, 1]);
    const knee = new THREE.Group();
    knee.position.set(0, -THIGH * k, 0);
    thigh.add(knee);
    mesh(knee, ball(0.05), body, 0, 0, 0);
    mesh(knee, ball(0.065), body, 0, -SHIN / 2, 0, [1, (SHIN / 2) * 0.92 / 0.065, 1]);
    if (original) mesh(knee, ball(0.07), body, 0, -SHIN - 0.02, 0.05, [0.85, 0.35, 1.5]);
    else if (costume === 'none') mesh(knee, ball(0.07), paws, 0, -SHIN - 0.005, 0.045, [1, 0.64, 1.58]);
    return { thigh, knee };
  };
  const arm = (sx) => {
    // 肩は体の側面の、真ん中より少し上。細長い腕と丸い手を、体の外側に垂らす
    const shoulder = new THREE.Group();
    shoulder.position.set(sx * 0.265 * k, 0.45 * k, 0);
    pelvis.add(shoulder);
    if (!original && costume === 'none') mesh(pelvis, ball(0.046, 12, 8), body, sx * 0.249, 0.45, 0);
    mesh(shoulder, new THREE.CapsuleGeometry(0.032 * k, 0.48 * k, 4, 8), body, 0, -0.27, 0);
    mesh(shoulder, ball(original ? 0.045 : 0.057), paws, 0, -0.54, 0);
    return shoulder;
  };
  const L = leg(-0.11), R = leg(0.11);
  const armL = arm(-1), armR = arm(1);
  const f = { root, pelvis, torso, eyes, lids, L, R, armL, armR, top: 1.08 };
  if (!original && !toyRen && !toyMarin) f.top = addFeatures(character.id, costume, { THREE, k, torso, mesh, ball, mat, body, crowned });

  // ---- コスチューム ----
  const pts = outline.getPoints(120);
  /** 体の、高さ y0〜y1（m）の部分を s 倍に広げた服の形。width（ラジアン）を渡すと、正面のその幅だけの帯になる */
  const shell = (y0, y1, s, material, width = null) => {
    const band = pts.filter((p) => p.y >= y0 * k && p.y <= y1 * k).map((p) => new THREE.Vector2(p.x * s, p.y));
    const geo = width ? new THREE.LatheGeometry(band, 16, -width / 2, width) : new THREE.LatheGeometry(band, 28);
    return mesh(torso, geo, material, 0, 0, 0);
  };
  /** 高さ y（m）での体の半径（m） */
  const radiusAt = (y) => pts.reduce((a, p) => (Math.abs(p.y - y * k) < Math.abs(a.y - y * k) ? p : a)).x / k;
  /** 袖・ズボン・靴：腕と脚に、少し太い同じ形を重ねる */
  const clothe = (cloth, shoe, sleeve = cloth) => {
    for (const s of [armL, armR]) {
      if (!original) mesh(pelvis, ball(0.046, 12, 8), sleeve, Math.sign(s.position.x) * 0.249, 0.45, 0);
      mesh(s, new THREE.CapsuleGeometry(0.041 * k, 0.42 * k, 4, 8), sleeve, 0, -0.24, 0);
    }
    for (const { thigh, knee } of [L, R]) {
      mesh(thigh, ball(0.083), cloth, 0, -THIGH / 2, 0, [1, (THIGH / 2 + 0.01) / 0.083, 1]);
      mesh(knee, ball(0.058), cloth, 0, 0, 0);
      mesh(knee, ball(0.073), cloth, 0, -SHIN / 2, 0, [1, (SHIN / 2) * 0.97 / 0.073, 1]);
      if (original) mesh(knee, ball(0.077), shoe, 0, -SHIN - 0.02, 0.05, [0.85, 0.38, 1.5]);
      else mesh(knee, ball(0.077), shoe, 0, -SHIN - 0.01, 0.045, [0.94, 0.52, 1.5]);
    }
  };
  if (costume === 'suit') {
    // 紺のスーツ：上着（胴）・白いシャツの胸元・赤いネクタイ・袖とズボン・黒い靴
    const navy = mat(0x27324a, 0.6), shirt = mat(0xf4f4f0, 0.5, THREE.DoubleSide), tie = mat(0xc0392b, 0.45, THREE.DoubleSide);
    shell(-0.08, 0.47, 1.035, navy);
    shell(0.2, 0.47, 1.045, shirt, 0.75);
    shell(0.1, 0.46, 1.06, tie, 0.17);
    for (const sx of [-1, 1]) mesh(torso, ball(0.012, 8, 6), mat(0x111111), sx * 0.09, 0.1, radiusAt(0.1) * 1.035 + 0.004);   // 上着のボタン
    clothe(navy, mat(0x161616, 0.35));
  } else if (costume === 'chef') {
    // コックさん：白いコックコート（2列のボタン）・赤いスカーフ・背の高いコック帽・グレーのズボン
    const white = mat(0xf7f6f0, 0.6);
    shell(-0.08, 0.47, 1.035, white);
    shell(0.43, 0.51, 1.07, mat(0xd8343a, 0.5));
    for (const sx of [-1, 1]) for (const y of [0.1, 0.22, 0.34]) {
      const r = radiusAt(y) * 1.035, x = sx * 0.07;
      mesh(torso, ball(0.013, 8, 6), mat(0x9a9a9a, 0.4), x, y, Math.sqrt(r * r - x * x) + 0.004);
    }
    mesh(torso, new THREE.CylinderGeometry(0.15 * k, 0.155 * k, 0.17 * k, 24), white, 0, 0.84, 0);
    mesh(torso, ball(0.2, 20, 14), white, 0, 0.97, 0, [1, 0.62, 1]);
    clothe(mat(0x4d4f55, 0.7), mat(0x161616, 0.35), white);
    f.top = 1.24;
  } else if (costume === 'ninja') {
    // 忍者：黒装束（目のところだけ開いた頭巾）・赤いはちまき（後ろに結び目の端）・帯
    const black = mat(0x22253a, 0.75), red = mat(0xc62f3e, 0.5);
    shell(-0.08, 0.548, 1.03, black);
    shell(0.655, 0.815, 1.04, black);
    shell(0.655, 0.7, 1.06, red);
    for (const sx of [-1, 1]) {
      const tail = mesh(torso, new THREE.BoxGeometry(0.035 * k, 0.17 * k, 0.012 * k), red, sx * 0.035, 0.6, -radiusAt(0.68) * 1.06 - 0.01);
      tail.rotation.z = sx * 0.35;
    }
    shell(0.06, 0.12, 1.05, mat(0x4a3b55, 0.6));
    clothe(black, black);
  } else if (toyMarin) {
    // マリンの玩具の水着：胸の帯と腰の帯（青）
    const suit = mat(0x2f7fd8, 0.5);
    shell(0.3, 0.43, 1.03, suit);
    shell(-0.08, 0.06, 1.03, suit);
  }
  if (crowned) {
    // 髪やコック帽の丸みに少し沈ませ、名札と吹き出しは金の飾りの上に置く。
    const humanToy = toyRen || toyMarin;   // 人の玩具は丸い髪の上に載せる
    const y = humanToy ? 0.827 : costume === 'chef' ? 1.046 : 0.777;
    const crown = buildCrown(THREE);
    crown.scale.setScalar(k);
    crown.position.set(0, y * k, humanToy ? -0.025 * k : 0);
    torso.add(crown);
    f.top = Math.max(f.top, y + 0.34);
  }
  return f;
}

/** 胴体に付ける耳・ひれ・しっぽ。共通の関節を使うので、眠る時や着せ替えでも同じように動く。 */
function addFeatures(id, costume, { THREE, k, torso, mesh, ball, mat, body, crowned }) {
  const cream = mat(0xfff1d4), cocoa = mat(0x4a2730);
  const plain = costume === 'none', headwear = costume === 'chef' || crowned, ninja = costume === 'ninja';
  const oval = (color, x, y, z, w, h, d, tilt = 0) => {
    const o = mesh(torso, ball(w, 16, 12), color, x, y, z, [1, h / w, d / w]);
    o.rotation.z = tilt;
    return o;
  };
  // 先細りの耳・しっぽは、太さと高さを指定した曲面で作る。
  const tapered = (color, profile, x, y, z, depth, tilt) => {
    const points = profile.map(([r, h]) => new THREE.Vector2(r * k, h * k));
    const o = mesh(torso, new THREE.LatheGeometry(points, 16), color, x, y, z, [1, 1, depth]);
    o.rotation.z = tilt;
    return o;
  };
  if (plain) {
    const belly = id === 'shizuku' ? mat(0xc8faec) : cream;
    mesh(torso, ball(0.169, 32, 24), belly, 0, 0.207, 0.204, [1, 1.41, 0.51]);
  }

  if (id === 'komugi') {
    // こむぎ：黒い耳先と白い口元、先が白い大きなしっぽ。
    const inner = mat(0xffc180);
    for (const s of [-1, 1]) {
      const x = s * (headwear ? 0.17 : 0.125), tilt = -s * (headwear ? 0.64 : 0.34);
      tapered(body, [[0, -0.06], [0.072, -0.02], [0.094, 0.035], [0.08, 0.095], [0.041, 0.17], [0, 0.2]],
        x, 0.725, 0, 0.66, tilt);
      tapered(cocoa, [[0.052, 0.15], [0.028, 0.201], [0.014, 0.22], [0, 0.224]],
        x, 0.725, 0, 0.66, tilt);
      tapered(inner, [[0, -0.015], [0.051, 0.011], [0.045, 0.048], [0, 0.126]],
        x + s * 0.014, 0.751, 0.051, 0.27, tilt);
      if (!ninja) oval(cream, s * 0.052, 0.504, 0.198, 0.088, 0.049, 0.046, s * 0.23);
    }
    if (!ninja) oval(cocoa, 0, 0.537, 0.24, 0.034, 0.023, 0.022);
    if (plain) {
      for (const s of [-1, 1]) oval(cream, s * 0.078, 0.398, 0.203, 0.107, 0.056, 0.047, s * 0.48);
    }
    const plume = [[0, -0.04], [0.056, 0], [0.105, 0.1], [0.118, 0.17], [0.105, 0.245]];
    tapered(body, plume, -0.105, 0.06, -0.22, 0.85, 0.79);
    tapered(cream, [[0.105, 0.245], [0.084, 0.302], [0.045, 0.36], [0, 0.415]],
      -0.105, 0.06, -0.22, 0.85, 0.79);
    return 1.1;
  }

  if (id === 'shizuku') {
    // しずく：水かきのような両耳と額のしずく。後ろからも青い背びれが見える。
    const blue = mat(0x1976b9), mint = mat(0xa0f5e0), gold = mat(0xffbc4d);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        oval(i === 1 ? body : blue, s * 0.226, 0.565 + 0.066 * i, -0.015,
          0.053, 0.117 - 0.009 * (2 - i), 0.04, -s * (1.7 - 0.37 * i));
      }
      oval(gold, s * 0.128, 0.787, -0.021, 0.044, 0.115, 0.046, -s * (headwear ? 1.05 : 0.54));
      for (let j = 0; j < 2; j++) {
        oval(mint, s * (0.132 + j * 0.031), 0.554 + j * 0.023, 0.17 - j * 0.044,
          0.015, 0.014, 0.014);
      }
      if (!ninja) oval(blue, s * 0.037, 0.518, 0.219, 0.012, 0.01, 0.009);
    }
    if (!headwear) tapered(blue, [[0, 0], [0.07, 0.048], [0.078, 0.108], [0.053, 0.173], [0, 0.25]],
      0, 0.739, -0.035, 1, 0).rotation.x = -0.48;
    if (costume !== 'chef' && !ninja) oval(mint, 0, 0.719, 0.179, 0.027, 0.044, 0.021);
    for (let i = 0; i < 3; i++) {
      oval(blue, 0, 0.66 - i * 0.16, -0.18 - i * 0.034, 0.042, 0.103, 0.094).rotation.x = -0.5;
    }
    if (plain) for (const y of [-0.08, 0.025, 0.124]) {
      const points = [-0.122, -0.061, 0, 0.061, 0.122].map((x) => {
        const yy = y + x * x * 1.8;
        const z = 0.204 + 0.086 * Math.sqrt(1 - (x / 0.169) ** 2 - (yy / 0.238) ** 2);
        return new THREE.Vector3(x, 0.207 + yy, z).multiplyScalar(k);
      });
      mesh(torso, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 12, 0.007 * k, 5), mint, 0, 0, 0);
    }
    return 1.12;
  }

  // ももね：片耳を寝かせたウサギ。コック帽や王冠をかぶる時は耳を横へ開く。
  const pink = mat(0xffced4), rose = mat(0xdc506e), honey = mat(0xffb632);
  for (const s of [-1, 1]) {
    const tilt = s < 0 ? (headwear ? 0.86 : 0.16) : (headwear ? -1.03 : -0.73);
    const x = s * 0.098 - Math.sin(tilt) * 0.12, y = 0.747 + Math.cos(tilt) * 0.12;
    oval(body, x, y, -0.008, 0.072, 0.195, 0.061, tilt);
    oval(pink, x, y + 0.01, 0.034, 0.043, 0.144, 0.024, tilt);
    if (!ninja) oval(rose, s * 0.133, 0.525, 0.17, 0.041, 0.022, 0.017).rotation.y = s * 0.66;
  }
  if (!ninja) oval(cocoa, 0, 0.523, 0.224, 0.023, 0.016, 0.013);
  const x = headwear ? 0.189 : 0.148;
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5;
    oval(cream, x - 0.041 * Math.sin(angle), 0.77 + 0.041 * Math.cos(angle), 0.105, 0.03, 0.041, 0.019, angle);
  }
  oval(honey, x, 0.77, 0.125, 0.03, 0.03, 0.021);
  oval(cream, 0, 0.112, -0.281, 0.105, 0.102, 0.092);
  return 1.21;
}
