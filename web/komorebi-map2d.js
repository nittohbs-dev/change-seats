import { KOMOREBI_SEATS, DESK_X, DESK_Z, TREE_Z, TREE_ANGLES, WINDOW_X } from './komorebi-layout.js';

// 3Dと同じメートル単位。ベンチの8席は中心を囲み、丸椅子は来客用。
export const komorebiPlan = {
  bounds: { x0: -8.65, x1: 8.65, y0: -6.05, y1: 6.05 },
  seats: KOMOREBI_SEATS,
  radius: .423,
};

export function drawKomorebi(ctx, sc) {
  const { x0, y1 } = komorebiPlan.bounds;
  ctx.save();
  ctx.setTransform(sc, 0, 0, sc, -x0*sc, y1*sc);
  function box(x, z, w, d, color, r = .067) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x-w/2, z-d/2, w, d, r);
    ctx.fill();
  }
  function dot(x, z, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, z, r, 0, Math.PI*2); ctx.fill();
  }
  function label(text, x, z, color = '#685d4d') {
    ctx.fillStyle = color;
    ctx.font = 'bold .44px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x, z);
  }
  function plant(x, z) {
    dot(x, z, .29, '#689a78'); dot(x-.13, z-.12, .17, '#96bb77');
  }
  box(0, 0, 17.3, 12.1, '#f7f4ea');
  box(0, -5.91, 17.3, .22, '#adcfda');
  box(8.52, 0, .22, 12, '#adcfda');
  box(0, -5.66, 5, .66, '#e1c19b');
  for (let i = -11; i <= 11; i++) box(i*.204, -5.68, .14, .39, ['#bd8665','#829d95','#fff7ef'][(i+12)%3]);
  box(-8.22, -.45, .52, 5.37, '#8b8a83');
  for (const s of [-1, 1]) {
    const x = s * DESK_X;
    box(x, DESK_Z, 3.65, 4.9, '#e4e7e1', .2);
    box(x, DESK_Z, 1.36, 4.58, '#e2bc91', .11);
    box(x, DESK_Z, 1.24, 4.46, '#f2d5af', .08);
    label('執務席', x, 2.43);
    box(s*5.355, -5.48, 3.36, .58, '#e7c399');
    for (const wx of WINDOW_X) box(s*wx, -4.85, 1.54, 1.05, '#e3eae9');
    label('窓際', s*5.355, -3.81);
    plant(s*3.07,-5.45); plant(s*7.87,-5.44);
  }
  ctx.save();
  ctx.translate(0, TREE_Z);
  ctx.fillStyle = '#d9e3ea';
  ctx.beginPath();
  for (const a of TREE_ANGLES) ctx.lineTo(3.28*Math.sin(a+Math.PI/8),3.28*Math.cos(a+Math.PI/8));
  ctx.fill();
  dot(0, 0, 1.58, '#fffdf7');
  for (const a of TREE_ANGLES) {
    ctx.save(); ctx.rotate(a);
    box(0, 2.057, .98, .67, '#5e6869', .1);
    dot(0, 2.71, .231, '#c68857');
    plant(.46, 0);
    ctx.restore();
  }
  dot(0,0,.697,'#416d55');
  label('木の席', 0, 0, '#fff');
  ctx.restore();
  for (const x of [-6.94, -4.57]) {
    box(x, 4.65, 2.28, 2.42, '#81908e', .12);
    box(x, 4.65, 2.09, 2.23, '#e2eceb');
    box(x, 4.65, 1.17, 1.24, '#e8caa8');
    label('個室', x, 4.65);
  }
  box(5.85, 4.57, 5.06, 2.73, '#e9dfd4', .16);
  box(4.98, 5.46, 3.15, .67, '#c98f5a');
  for (const x of [3.93,4.98,6.03]) box(x,4.59,.75,.61,'#7e746b');
  dot(7.55,4.57,.43,'#7e746b');
  label('カフェ', 4.98, 3.78);
  label('入口', 0, 5.45);
  ctx.restore();
}
