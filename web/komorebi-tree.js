import { TREE_Z, TREE_ANGLES } from './komorebi-layout.js';

// 一枚ごとに中央で折れた葉。表裏と葉の左右で光の受け方を変える。
export function foliage(kit) {
  const { THREE, random, mat, mesh, rod } = kit;
  const colors = [0x286044, 0x438347, 0x6a9a3e, 0x98b54b, 0x375f2a, 0x648d36];
  const leaves = colors.map(color => mat(color, { side: THREE.DoubleSide, roughness: .65 }));
  const stem = mat(0x567038);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0,0,0, -.34,.08,.42, 0,.17,.47, 0,0,0, 0,.17,.47, .34,.08,.42,
    -.34,.08,.42, 0,-.14,1, 0,.17,.47, 0,.17,.47, 0,-.14,1, .34,.08,.42,
  ], 3));
  geometry.computeVertexNormals();
  function leaf(g, x, y, z, length, yaw, drop, width = 1) {
    const m = leaves[Math.floor(random() * leaves.length)];
    const o = mesh(g, m, geometry.clone(), x, y, z);
    o.rotation.set(drop, yaw, (random() - .5) * 1.42, 'YXZ');
    o.scale.set(length * width, length, length);
  }
  function vine(g, x, y, z, length, size) {
    let a = [x, y, z];
    const count = Math.ceil(length / (size * .48)), phase = random() * 6.28;
    for (let i = 1; i <= count; i++) {
      const b = [x + .042 * Math.sin(phase + i * .57), y - length * i / count, z + .048 * Math.cos(phase + i * .56)];
      rod(g, stem, a, b, .0035, .003, 4);
      leaf(g, ...b, size * (.85 + random() * .5 - .29 * i / count), phase + i * 2.4, .12 + random() * .92);
      a = b;
    }
  }
  function bush(g, x, y, z, radius, count = 32) {
    for (let i = 0; i < count; i++) {
      const t = random(), a = random() * Math.PI * 2;
      leaf(g, x, y, z, radius * (.74 + random() * .48), a, .26 - t * 1.68, .63);
    }
  }
  return { vine, bush };
}

export function buildTree(kit, plants) {
  const { THREE, model, mat, random, group, rod, box, cyl, mesh, grain, black, shadow, fabric } = kit;
  const root = group(model, 0, 0, TREE_Z);
  const maple = mat(0xe3b57e, { map: grain });
  const timber = mat(0xcd9453, { map: grain });
  const honey = mat(0xf2c087, { map: grain });
  const brass = mat(0xd9a459, { metalness: .45, roughness: .32 });
  const upholstery = fabric(0xeeeae1, 1.5, 52);
  const leather = mat(0xba773c, { roughness: .55 });
  const piping = mat(0xa36237);
  const charcoal = mat(0x363535);
  const top = mat(0x333538, { roughness: .6 });
  const rug = fabric(0x45577e, 6, 194);
  const pendant = mat(0xffdea0, { emissive: 0xffa03a, emissiveIntensity: .91 });
  const plastic = mat(0x222428);
  const lid = mat(0x393c3e, { metalness: .24, roughness: .58 });
  const paper = mat(0xa6ad9c);
  const octagon = (m, y, r, height) => {
    const piece = cyl(root, m, 0, y, 0, r, r, height, 8);
    piece.rotation.y = Math.PI / 8;
    return piece;
  };
  octagon(rug, .009, 3.26, .018).castShadow = false;
  shadow(root, 0, 0, 4.45, 4.45, .55, .023);
  octagon(charcoal, .075, 1.45, .12);
  octagon(upholstery, .234, 1.55, .32);
  octagon(upholstery, .412, 1.605, .076);
  octagon(upholstery, .888, 1.01, .96);
  octagon(charcoal, 1.37, .94, .024);
  octagon(charcoal, 2.27, .473, 2.12);
  octagon(black, 3.138, 1.68, .079);
  octagon(maple, 3.31, 1.74, .125);

  for (const [i, angle] of TREE_ANGLES.entries()) {
    const g = group(root, 0, 0, 0, angle);
    // 8面のクッションを木の中心から外向きに並べる。
    box(g, upholstery, 0, .906, .917, .766, .91, .104, .046).rotation.x = -.055;
    const table = box(g, top, 0, .731, 1.987, .921, .048, .838, .023);
    table.name = 'table-tree';
    cyl(g, black, 0, .377, 2.036, .041, .048, .669);
    cyl(g, black, 0, .041, 2.036, .212, .239, .037, 40);
    shadow(g, 0, 2.036, 1.19, 1.08, .53, .021);

    // 交互に外付けディスプレイを設け、キーボードやノートPCの手元を空ける。
    if (i % 2 === 0) {
      const screen = group(g, .042, .757, 2.174, .086);
      box(screen, plastic, 0, .009, 0, .267, .018, .183, .008);
      box(screen, lid, 0, .163, 0, .068, .31, .044, .007);
      box(screen, lid, 0, .319, -.027, .561, .34, .045, .013);
      box(screen, plastic, 0, .323, -.052, .531, .299, .008);
      box(screen, black, 0, .296, .005, .256, .17, .03, .007);
      for (let j = -5; j <= 5; j++) box(screen, plastic, j*.018, .353, .02, .007, .028, .004);
      rod(screen, black, [.041,.249,.026], [.168,0,.065], .004);
      rod(screen, black, [.168,0,.065], [.306,0,-.032], .004);
    } else {
      const book = group(g, -.301, .759, 1.91, -.115);
      box(book, paper, 0, .008, 0, .164, .02, .227, .007);
      rod(book, black, [-.031,.024,.087], [.013,.024,-.063], .006);
    }

    // 対面は細い黒脚・キャメルの丸椅子。曲面の背もたれに沿って縫い目を入れる。
    const guest = group(g, 0, 0, 2.707, (i % 3 - 1) * .108);
    shadow(guest, 0, 0, 1, .83, .46, .023);
    cyl(guest, piping, 0, .395, 0, .245, .227, .042, 40);
    cyl(guest, leather, 0, .435, 0, .235, .247, .056, 40);
    cyl(guest, leather, 0, .47, 0, .212, .235, .016, 40);
    for (const s of [-1, 1]) {
      for (const z of [-1, 1]) rod(guest, black, [s*.208, .019, z*.184], [s*.157, .4, z*.128], .012, .017);
      rod(guest, black, [s*.16, .33, .123], [s*.186, .728, .174], .012);
    }
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-.216,.729,.128), new THREE.Vector3(-.13,.736,.202),
      new THREE.Vector3(0,.738,.226), new THREE.Vector3(.13,.736,.202), new THREE.Vector3(.216,.729,.128),
    ]);
    const back = new THREE.TubeGeometry(curve, 14, .046, 12);
    back.scale(1, 1.45, 1).translate(0, -.33, 0);
    mesh(guest, leather, back, 0, 0, 0);

    for (const s of [-1, 1]) {
      mesh(guest, leather, new THREE.SphereGeometry(.046, 12, 8), s*.216, .727, .128).scale.y = 1.45;
    }
    // 中央の柱を木の支柱で囲み、上に向かって扇状に広げる。
    for (const s of [-1, 0, 1]) {
      const pole = group(g, 0, 0, 0, s * .218);
      const spread = s ? 1.09 : .87;
      const lean = group(pole, 0, 1.35, .65 + .083 * s);
      lean.rotation.x = Math.atan2(spread - .65, 1.76);
      box(lean, s ? honey : timber, 0, .917, 0, .062, 1.836, .062, .005);
    }
    box(g, maple, 0, 3.205, 1.602, 1.354, .347, .079, .008);
    box(g, timber, 0, 3.042, 1.558, 1.313, .022, .047);
    for (let j = 0; j < 8; j++) {
      const x = (j - 3.5) * .145 + random() * .047;
      const z = 1.266 + random() * .132;
      plants.bush(g, x, 2.973, z - .062, .158 + random() * .066, 22);
      const long = j === 0 || j === 6 || (i + j) % 5 === 0;
      plants.vine(g, x, 3.025, z + .045, (long ? .863 : .32) + random() * .335, .083 + random() * .036);
      plants.vine(g, x - .054, 3.025, z - .068, .35 + random() * .42, .089);
    }
    const y = 2.696 - (i % 2) * .153;
    cyl(g, black, .054, (y + 3.14) / 2, 1.24, .008, .008, 3.14 - y, 8);
    cyl(g, brass, .054, y, 1.24, .047, .055, .112);
    mesh(g, pendant, new THREE.SphereGeometry(.071, 16, 12), .054, y - .11, 1.24);
  }
}
