// 南側のガラスブースとカフェ。正面は -Z、天井は俯瞰時に中が見えるよう外周だけ残す。
export function buildLounge(kit) {
  const { THREE, model, group, box, cyl, mat, wood, oak, black, metal, cream, shadow } = kit;
  const frame = mat(0x292c2e, { metalness: 0.44, roughness: 0.43 });
  const carpet = mat(0x4b5051, { roughness: 1 });
  const fabric = mat(0xd9d8ce, { roughness: 1 });
  const leather = mat(0xb66b35, { roughness: 0.65 });
  const glass = mat(0xbadae5, { transparent: true, opacity: 0.12, depthWrite: false });
  const frost = mat(0xe4f1f0, { transparent: true, opacity: 0.41, depthWrite: false });
  const lamp = mat(0xfff7dd, { emissive: 0xffe8bc, emissiveIntensity: 0.8 });
  const screen = mat(0x17222b, { roughness: 0.22 });
  const green = mat(0x80bfa6, { emissive: 0x3ba279, emissiveIntensity: 0.5 });

  // 電話ブースの目隠し。ガラス自体の影で内部が暗くならないようにする。
  function pane(parent, x, z, width, frosted) {
    function sheet(material, bottom, top) {
      const mesh = box(parent, material, x, (bottom + top) / 2, z, width, top - bottom, 0.012);
      mesh.castShadow = mesh.receiveShadow = false;
    }
    if (frosted) {
      sheet(glass, 0.08, 0.91);
      sheet(frost, 0.91, 1.61);
      sheet(glass, 1.61, 2.35);
    } else sheet(glass, 0.08, 2.35);
  }

  function pedestal(parent, x, z, y, radius) {
    cyl(parent, frame, x, y + 0.014, z, radius, radius, 0.028, 32);
    cyl(parent, black, x, y + 0.35, z, 0.038, 0.044, 0.68);
    cyl(parent, frame, x, y + 0.69, z, 0.14, 0.1, 0.025);
  }

  function booth(center, first) {
    const pod = group(model, center, 0, 4.65);
    shadow(model, center, 4.65, 2.62, 2.65);
    box(pod, black, 0, 0.034, 0, 2.36, 0.068, 2.43, 0.012);
    box(pod, carpet, 0, 0.071, 0, 2.27, 0.012, 2.33);
    for (const side of [-1, 1]) {
      // 側面の支柱・天井枠・埋め込み照明
      for (const end of [-1, 1]) box(pod, frame, side * 1.15, 1.21, end * 1.18, 0.06, 2.42, 0.06);
      box(pod, frame, side * 1.09, 2.385, 0, 0.18, 0.09, 2.42);
      box(pod, frame, 0, 2.385, side * 1.105, 2.03, 0.09, 0.21);
      box(pod, lamp, 0, 2.338, side * 1.08, 1.35, 0.008, 0.046);
      // 机を挟む二つのソファ。背もたれは奥に向かってわずかに傾ける。
      box(pod, frame, side * 0.84, 0.21, 0.15, 0.52, 0.26, 1.87, 0.015);
      box(pod, fabric, side * 0.82, 0.42, 0.15, 0.59, 0.19, 1.94, 0.048);
      box(pod, fabric, side * 1.025, 0.774, 0.15, 0.14, 0.57, 1.94, 0.045).rotation.z = -side * 0.09;
      box(pod, frame, side * 0.49, 1.21, -1.18, 0.05, 2.32, 0.058);
      pane(pod, side * 0.818, -1.18, 0.606, true);
    }
    // 2室の間だけ吸音壁。外側と背面は見通せるガラスにする。
    pane(group(pod, first ? -1.15 : 1.15, 0, 0, Math.PI / 2), 0, 0, 2.3, true);
    if (first) {
      box(pod, cream, 1.19, 1.21, 0, 0.064, 2.32, 2.3);
      box(pod, metal, 1.19, 1.21, -1.21, 0.026, 2.42, 0.01);
    }
    box(pod, cream, 0, 0.425, 1.18, 2.24, 0.7, 0.05);
    box(pod, frame, 0, 0.78, 1.18, 2.24, 0.025, 0.05);
    box(pod, glass, 0, 1.57, 1.18, 2.24, 1.55, 0.012).castShadow = false;
    pane(pod, 0, -1.18, 0.93, false);
    box(pod, frame, -0.45, 0.98, -1.22, 0.055, 0.25, 0.04, 0.009);
    box(pod, metal, -0.39, 0.99, -1.258, 0.166, 0.026, 0.035, 0.008);
    box(pod, green, -0.566, 1.52, -1.198, 0.064, 0.087, 0.012, 0.005);
    // 丸い脚の天板とモニター、手前の会議用マイク
    pedestal(pod, 0, 0.42, 0.077, 0.31);
    box(pod, oak, 0, 0.793, 0.42, 0.99, 0.042, 1.19, 0.02);
    box(pod, black, 0, 0.824, 0.76, 0.29, 0.02, 0.2, 0.009);
    box(pod, frame, 0, 0.97, 0.76, 0.065, 0.3, 0.044);
    box(pod, black, 0, 1.13, 0.73, 0.57, 0.34, 0.045, 0.012);
    box(pod, screen, 0, 1.134, 0.705, 0.54, 0.303, 0.007);
    cyl(pod, black, 0, 0.835, 0.23, 0.066, 0.076, 0.042);
    cyl(pod, green, 0, 0.857, 0.23, 0.025, 0.025, 0.004);
  }
  booth(-6.95, true);
  booth(-4.57, false);

  // カフェの連続ベンチと、窓側の小さな対面席
  const cafe = group(model, 5.87, 0, 4.57);
  box(cafe, carpet, 0, 0.009, 0, 5.1, 0.018, 2.72);
  shadow(cafe, -0.89, 0.98, 3.5, 0.98, 0.55, 0.021);
  box(cafe, wood, -0.89, 0.201, 0.99, 3.15, 0.35, 0.63, 0.018);
  box(cafe, wood, -0.89, 0.71, 1.29, 3.15, 0.89, 0.095, 0.019);
  for (const x of [-1.94, -0.89, 0.16]) {
    box(cafe, leather, x, 0.405, 0.956, 1.048, 0.111, 0.716, 0.027);
    box(cafe, leather, x, 0.801, 1.145, 1.048, 0.698, 0.116, 0.026).rotation.x = 0.095;
    shadow(cafe, x, 0.16, 1.03, 0.91, 0.42, 0.021);
    pedestal(cafe, x, 0.16, 0.018, 0.238);
    box(cafe, frame, x, 0.73, 0.16, 0.76, 0.036, 0.676, 0.016);
  }

  const ink = mat(0x33363b, { side: THREE.DoubleSide });
  const back = new THREE.CylinderGeometry(0.25, 0.24, 0.275, 16, 1, true, -1.18, 2.36);
  function chair(x, z, yaw) {
    const seat = group(cafe, x, 0.018, z, yaw);
    shadow(seat, 0, 0, 0.78, 0.68, 0.54, 0.003);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const leg = cyl(seat, frame, side * 0.163, 0.211, end * 0.16, 0.014, 0.012, 0.42, 8);
        leg.rotation.set(-end * 0.105, 0, side * 0.105);
      }
      cyl(seat, frame, side * 0.188, 0.555, 0.147, 0.012, 0.012, 0.295, 8);
    }
    cyl(seat, wood, 0, 0.42, 0, 0.229, 0.226, 0.023);
    cyl(seat, ink, 0, 0.445, 0, 0.221, 0.224, 0.036);
    const rest = new THREE.Mesh(back, ink);
    rest.position.set(0, 0.726, 0.011);
    rest.castShadow = rest.receiveShadow = true;
    seat.add(rest);
  }
  const windowX = 1.675;
  shadow(cafe, windowX, 0, 1.22, 1.07, 0.5, 0.021);
  pedestal(cafe, windowX, 0, 0.018, 0.265);
  cyl(cafe, frame, windowX, 0.73, 0, 0.45, 0.446, 0.037, 48);
  chair(windowX, -0.781, Math.PI - 0.12);
  chair(windowX + 0.053, 0.767, -0.21);

  const coffee = mat(0x502c1c);
  const handle = new THREE.TorusGeometry(0.029, 0.006, 6, 16);
  function cup(x, z, yaw) {
    const mug = group(cafe, x, 0.75, z, yaw);
    cyl(mug, cream, 0, 0.048, 0, 0.043, 0.036, 0.096);
    cyl(mug, coffee, 0, 0.0965, 0, 0.038, 0.038, 0.001);
    const loop = new THREE.Mesh(handle, cream);
    loop.position.set(0.046, 0.05, 0);
    mug.add(loop);
  }
  cup(-1.72, 0.29, 0.35);
  cup(1.52, 0.13, Math.PI);
}
