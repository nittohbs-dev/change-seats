import * as THREE from 'three';
import { CEILING_HEIGHT_M } from './office-ceiling.js';
import { createKit, batch } from './komorebi-kit.js';
import { buildTree, foliage } from './komorebi-tree.js';
import { buildWorkspaces } from './komorebi-desks.js';
import { buildLounge } from './komorebi-lounge.js';

// 窓の外の架空の街。白い日よけ越しに遠景がほんのり透ける。
function skyline({ texture, random }) {
  return texture(2048, 512, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#b6ddef');
    sky.addColorStop(.64, '#f8f8f3');
    sky.addColorStop(1, '#fffbee');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    for (let j = 0; j < 2; j++) {
      for (let x = 0; x < w; x += 37) {
        const y = 282 + j * 25 + Math.sin(x*.013 + j) * 26 + random()*61;
        ctx.fillStyle = j ? '#c7d7dc' : '#dde4e8';
        ctx.fillRect(x, y, 40, h-y);
        ctx.fillStyle = '#f2f6f6';
        for (let k = y + 5; k < h; k += 9) ctx.fillRect(x + 2, k, 32, 4);
      }
    }
    for (let j = 0; j < 850; j++) {
      const x = random()*w, y = 418 + Math.sin(x*.007)*23 + random()*82;
      ctx.fillStyle = ['#bbceac','#abc5b0','#d0dbbb'][j%3];
      ctx.beginPath();
      ctx.arc(x, y, 8 + random()*22, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function buildRoom(kit) {
  const { model, group, box, cyl, mesh, mat, cream, metal, oak, black, texture, fabric, grain } = kit;
  const floor = box(model, mat(0xd2c8bb), 0, -.124, 0, 17.4, .228, 12.21, .043);
  floor.castShadow = false;
  const tile = fabric(0xd8d6ce, 19, 39);
  box(model, tile, 0, -.0115, 0, 17.22, .023, 12.02).castShadow = false;
  for (const x of [-5.52, 5.52]) {
    box(model, fabric(0x91938e, 4, 96), x, .002, -.56, 3.67, .004, 4.89).castShadow = false;
  }
  const walls = [];
  const stone = fabric(0xe7e4db, 4, 27);
  const outside = new THREE.MeshBasicMaterial({ map: skyline(kit) });
  const light = new THREE.MeshBasicMaterial({ color: 0xfffef3 });
  const blind = mat(0xf0f5f5, { emissive: 0x5f6972, transparent: true, opacity: .52, depthWrite: false });
  const slats = mat(0xe6eae5, { emissive: 0x3a403e });
  function wall(x, z, yaw, width) {
    const face = group(model, x, 0, z, yaw);
    const normal = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    walls.push({ face, normal });
    box(face, stone, 0, .17, -.074, width, .34, .132);
    box(face, metal, 0, .058, 0, width, .115, .022);
    box(face, stone, 0, 3.261, -.074, width, .33, .132);
    return face;
  }
  function windows(g, x, width, n) {
    const w = width / n;
    mesh(g, outside, new THREE.PlaneGeometry(width, 2.837), x, 1.718, -.095);
    box(g, cream, x, .324, -.022, width, .053, .183);
    for (let i = 0; i <= n; i++) {
      const start = x - width/2 + w*i;
      box(g, cream, start, 1.719, -.04, .067, 2.836, .116);
      if (i === n) break;
      const length = [1.04, 1.7, .66, .95, .48, 1.88][i % 6];
      box(g, blind, start + w/2, 3.086-length/2, .052, w-.028, length, .016);
      box(g, slats, start + w/2, 3.09-length, .052, w-.028, .027, .029);
      box(g, cream, start + w/2, 3.088, .018, w-.012, .087, .091);
    }
  }
  // 床材の細い目地。手前の木の席を横切らないよう床すれすれに置く。
  const joint = mat(0xc5c3bc);
  for (let i = -7; i <= 7; i++) box(model, joint, i*1.2, .0003, 0, .004, .0005, 12).castShadow = false;
  for (let i = -9; i <= 9; i++) box(model, joint, 0, .0003, i*.6, 17.16, .0005, .004).castShadow = false;
  const north = wall(0, -6, 0, 17.29);
  box(north, stone, 0, 1.71, -.081, 6.8, 2.84, .125);
  for (const s of [-1, 1]) {
    windows(north, s*6, 5.2, 4);
    box(north, oak, s*3.087, 1.7, .025, .614, 3.4, .175);
  }
  const east = wall(8.6, 0, -Math.PI/2, 12);
  windows(east, 0, 12, 9);
  const west = wall(-8.6, 0, Math.PI/2, 12);
  box(west, stone, 0, 1.722, -.074, 12, 2.844, .13);
  for (let i = -2; i <= 2; i++) {
    const art = group(west, i * 1.17, 2.121, .015);
    box(art, oak, 0, 0, 0, .764, .954, .043);
    box(art, cream, 0, 0, .023, .696, .89, .009);
    const ink = mat([0x528174,0xd3aaa0,0xb98154,0x586f76,0xa0ac88][i+2]);
    cyl(art, ink, 0, i*.053, .03, .241, .241, .01, 40).rotation.x = Math.PI/2;
  }
  const south = wall(0, 6, Math.PI, 17.29);
  box(south, stone, 0, 1.719, -.076, 17.29, 2.843, .13);
  box(south, mat(0xa37553, { map: grain }), -5.83, 1.69, .002, 5.44, 3.34, .064);
  const sign = texture(1024, 256, ctx => {
    ctx.fillStyle = '#fbefde';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.fillStyle = '#31594b';
    ctx.font = '500 104px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('K O M O R E B I', 512, 160);
  });
  // 両開きの入口と、上部のルームサイン。
  box(south, mat(0xffffff, { map: sign }), 0, 2.875, .034, 2.394, .597, .08);
  const doorGlass = mat(0x9baeb2, { roughness: .28, metalness: .35 });
  box(south, black, 0, 1.234, .033, 2.503, 2.47, .046);
  for (const s of [-1, 1]) {
    box(south, doorGlass, s*.618, 1.256, .064, 1.173, 2.328, .024);
    box(south, stone, s*.618, 1.29, .081, 1.17, .507, .013);
    cyl(south, metal, s*.106, 1.139, .159, .019, .019, .713);
    for (const y of [.838, 1.44]) box(south, metal, s*.106, y, .105, .026, .028, .108);
  }
  box(model, fabric(0x74877c, 2), 0, .004, 5.441, 2.487, .008, 1.093).castShadow = false;
  for (const s of [-1, 1]) for (let i = 0; i < 15; i++) {
    box(south, oak, s * (1.646 + i * .094), 1.705, .02, .064, 3.395, .094);
  }
  // カフェの壁に付けた球形のブラケット灯。
  const globe = new THREE.MeshBasicMaterial({ color: 0xfff1c8 });
  for (const x of [-4.15, -6.52]) {
    cyl(south, black, x, 2.07, .064, .116, .116, .084, 24).rotation.x = Math.PI / 2;
    mesh(south, globe, new THREE.SphereGeometry(.128, 24, 12), x, 2.07, .185);
    const lamp = new THREE.PointLight(0xffaf5b, .65, 1.6);
    lamp.position.set(x, 2.07, .309);
    south.add(lamp);
  }
  const clock = group(east, -.663, 2.45, .149, -Math.PI / 2);
  box(east, oak, -.663, 1.702, .061, 1.02, 3.394, .22);
  for (const [r, m, x] of [[.197, metal, .044], [.178, cream, .074]]) {
    cyl(clock, m, x, 0, 0, r, r, .027, 40).rotation.z = Math.PI / 2;
  }
  for (let j = 0; j < 12; j++) {
    const a = j * Math.PI / 6;
    box(clock, black, .089, Math.sin(a)*.151, Math.cos(a)*.151, .006, .012, .012);
  }
  box(clock, black, .094, .024, -.043, .01, .013, .105).rotation.x = .55;
  box(clock, black, .095, .039, .054, .01, .013, .14).rotation.x = -.65;

  const ceiling = group(model, 0, CEILING_HEIGHT_M, 0);
  const panel = mat(0xebeeed, { emissive: 0x757a7d });
  const grid = mat(0xd3d1ca, { emissive: 0x494949 });
  box(ceiling, panel, 0, .059, 0, 17.23, .105, 12.04);
  for (let i = -14; i <= 14; i++) box(ceiling, grid, i*.6, 0, 0, .01, .015, 12.04);
  for (let i = -10; i <= 10; i++) box(ceiling, grid, 0, 0, i*.6, 17.23, .015, .01);
  for (let i = -4; i <= 4; i++) for (let j = -2; j <= 2; j++) {
    if (!i && !j) continue;
    box(ceiling, light, i*1.8, -.011, j*2.4 + .3, 1.163, .025, .535);
  }
  // 隠す壁や天井からの影が残らないよう、採光を遮るのは室内の家具だけにする。
  for (const part of [ceiling, ...walls.map(w => w.face)]) {
    model.remove(part);
    part.traverse(o => { o.castShadow = false; });
    batch(part);
  }
  return { floor, walls, ceiling };
}

export function createKomorebi() {
  const model = new THREE.Group();
  const kit = createKit(model);
  const { walls, ceiling, floor } = buildRoom(kit);
  const plants = foliage(kit);
  buildTree(kit, plants);
  buildWorkspaces(kit, plants);
  buildLounge(kit);
  batch(model);
  model.add(ceiling, ...walls.map(w => w.face));
  function cutaway(camera) {
    ceiling.visible = camera.position.y < CEILING_HEIGHT_M && Math.abs(camera.position.x) < 8.6 && Math.abs(camera.position.z) < 6;
    for (const { face, normal } of walls) {
      face.visible = normal.dot(camera.position) > normal.dot(face.position);
    }
  }
  return { model, floor, cutaway };
}
