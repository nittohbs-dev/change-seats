import { DESK_X, DESK_Z, WINDOW_X, KOMOREBI_SEATS } from './komorebi-layout.js';

export function buildWorkspaces(kit, plants) {
  const { THREE, box, rod, cyl, group, mat, model, black, oak, metal, cream, shadow, fabric, random, wood } = kit;
  const meshBack = fabric(0x4b5155, 1, 110);
  const felt = fabric(0x485a77, 1.8, 120);
  const ivory = mat(0xe7e8e5);
  const off = mat(0x192128, { roughness: .26, metalness: .18 });
  const active = mat(0x9adeac, { emissive: 0x50ab81 });
  const leafPot = mat(0xab653c);
  const books = [0xfcf0d7, 0xb96541, 0x607478, 0xd2ae66, 0x99b5af, 0x405169, 0xc4bdb5, 0xfdfaf8].map(c => mat(c));
  function plant(p, x, y, z, r) {
    cyl(p, cream, x, y + r * .55, z, r, r * .76, r * 1.1);
    cyl(p, leafPot, x, y + r * 1.105, z, r * .9, r * .9, .01);
    plants.bush(p, x, y + r * 1.07, z, r * 1.9);
  }

  // 背もたれとキャスター、跳ね上げ式のひじ掛け。
  function chair(g) {
    shadow(g, 0, 0, 1.16, 1.05, .57);
    cyl(g, metal, 0, .257, 0, .035, .045, .28);
    cyl(g, black, 0, .16, 0, .053, .058, .21);
    for (let i = 0; i < 5; i++) {
      const foot = group(g, 0, 0, 0, i * Math.PI * .4);
      rod(foot, black, [0,.156,0], [0,.085,.314], .037, .02);
      cyl(foot, black, 0, .048, .3, .045, .045, .051, 12).rotation.z = Math.PI / 2;
    }
    box(g, black, 0, .37, 0, .49, .086, .46, .042);
    box(g, meshBack, 0, .421, .015, .532, .079, .481, .039);
    const back = group(g, 0, .45, -.246);
    back.rotation.x = -.149;
    box(back, black, 0, .317, 0, .523, .593, .069, .034);
    box(back, meshBack, 0, .32, 0, .458, .513, .079, .034);
    box(back, black, 0, .178, -.05, .079, .45, .039, .012);
    box(back, black, 0, .216, -.052, .46, .053, .042, .012);
    for (const s of [-1, 1]) {
      rod(g, black, [s*.217,.36,-.05], [s*.29,.612,-.05], .025);
      box(g, black, s*.29, .628, -.011, .064, .039, .319, .019);
    }
  }
  function monitor(g, id) {
    const base = group(g, 0, .748, .914, (id % 3 - 1) * .115);
    box(base, black, 0, .012, 0, .262, .021, .21, .009);
    box(base, black, 0, .148, 0, .068, .273, .054, .008);
    box(base, black, 0, .337, -.052, .629, .377, .048, .014);
    box(base, off, 0, .343, -.078, .603, .336, .007);
    box(base, black, 0, .331, -.011, .249, .211, .051, .021);
    box(base, active, -.256, .161, -.077, .013, .004, .004);
    if (id % 3 === 1) plant(g, -.558, .749, .806, .092);
    if (id % 3 === 0) {
      box(g, books[5], .467, .763, .555, .192, .026, .259, .008).rotation.y = -.28;
      rod(g, ivory, [.429,.781,.484], [.482,.781,.61], .007);
    }
  }
  for (const side of [-1, 1]) {
    const g = group(model, side * DESK_X, 0, DESK_Z);
    box(g, oak, 0, .714, 0, 1.5, .068, 4.59, .014).name = 'table-desk';
    box(g, metal, 0, .749, 0, .09, .005, 4.37);
    box(g, black, 0, .597, 0, .27, .112, 4.35);
    for (const s of [-1, 1]) {
      box(g, ivory, 0, .35, 2.201*s, 1.353, .692, .077);
      box(g, metal, 0, .055, 2.201*s, 1.42, .066, .099);
      shadow(g, 0, s*1.36, 2.9, 3.43, .321);
    }
    const w = group(model, side * (WINDOW_X[0] + WINDOW_X[1]) / 2, 0, -5.45);
    box(w, oak, 0, .72, 0, 3.36, .056, .67, .013).name = 'table-window';
    for (const x of [-1.67, 0, 1.67]) {
      box(w, felt, x, 1.012, .09, .085, 1.174, 1.196, .039);
      box(w, oak, x, .36, 0, .076, .72, .657);
    }
    shadow(w, 0, .03, 4.51, 1.37);
    plant(model, side * 7.86, 0, -5.26, .335);
    plant(model, side * 3.03, 0, -5.43, .289);
  }
  for (const s of KOMOREBI_SEATS) {
    if (s.group === 'tree') continue;
    const base = group(model, s.x, 0, -s.y, s.rot);
    chair(group(base, 0, 0, 0, (s.id % 5 - 2) * .093));
    if (s.group === 'desk') monitor(base, s.id);
  }

  // 一番奥の壁面書架。セルごとに本の高さ、余白、鉢を変える。
  const shelf = group(model, 0, 0, -5.746);
  box(shelf, wood, 0, 1.479, -.167, 5.225, 2.947, .046);
  for (let row = 0; row <= 5; row++) box(shelf, oak, 0, .66 + .46*row, 0, 5.25, .042, .406);
  for (let col = 0; col <= 8; col++) {
    box(shelf, oak, (col - 4)*.65, 1.798, 0, .037, 2.321, .41);
    if (col === 8) break;
    const x = (col - 3.5) * .65;
    box(shelf, oak, x, .34, .013, .642, .632, .411);
    box(shelf, wood, x, .538, .226, .125, .018, .016);
    for (let row = 0; row < 5; row++) {
      const y = .681 + row * .46;
      if ((col * 3 + row) % 7 === 0) { plant(shelf, x, y, .04, .093); continue; }
      if ((col - row + 13) % 4 === 0) {
        for (let j = 0; j < 4; j++) {
          box(shelf, books[(col + j) % 8], x - .064, y + .022 + j*.044, .045, .29, .043, .217).rotation.y = random() * .2;
        }
        continue;
      }
      const count = Math.floor(random() * 6 + 4);
      for (let i = 0; i < count; i++) {
        const h = .222 + random() * .145;
        const bx = x - .241 + i * .052;
        box(shelf, books[Math.floor(random()*8)], bx, y + h/2, .06, .05, h, .204);
        box(shelf, cream, bx, y + h*.78, .163, .046, .012, .003);
      }
    }
  }
  // 黒いロッカーにウォールナットの天板。執務席の横に緑を添える。
  const locker = group(model, -8.25, 0, -.45, Math.PI / 2);
  box(locker, wood, 0, .61, 0, 5.367, 1.22, .578);
  for (let i = 0; i < 11; i++) {
    const x = (i-5)*.478;
    box(locker, black, x, .63, .297, .473, 1.11, .025);
    box(locker, metal, x-.15, .73, .321, .062, .102, .015);
    box(locker, black, x-.15, .73, .331, .044, .084, .014);
    if (i % 3 === 0) plant(locker, x, 1.22, 0, .127);
  }
}
