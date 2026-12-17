import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayOrder } from '../web/office-tv.js';
import { drawTv, tvComment } from '../web/office-tv-screen.js';

const photo = { kind: 'PHOTO', publishedAt: 11, title: '姫路の空', saved: null, likes: 3, views: 0 };
const reel = { kind: 'REEL', publishedAt: 13, title: '紙を折って宇宙へ', views: 8642, saved: 73, likes: 42 };
const now = Date.UTC(2026, 11, 17, 8, 50);

test('最新の種別から交互に表示し、片方が無くても重複しない', () => {
  const priorReel = { ...reel, publishedAt: 12 };
  const posts = [reel, priorReel, photo];
  assert.deepEqual(displayOrder(posts), [reel, photo, priorReel]);
  assert.deepEqual(posts, [reel, priorReel, photo]);
  assert.deepEqual(displayOrder([photo]), [photo]);
  assert.deepEqual(displayOrder([]), []);
  assert.match(tvComment(reel), /73回/);
  assert.match(tvComment(photo), /3件/);
});

function labels(data, post) {
  const texts = [];
  const mock = new Proxy({
    fillText: s => texts.push(s),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: s => ({ width: s.length * 20 }),
  }, { get: (o, k) => o[k] ?? (() => {}) });
  globalThis.Path2D = class {};
  try {
    drawTv({ width: 1440, height: 810, getContext: () => mock }, data, post, null, null, false);
    return texts;
  } finally {
    delete globalThis.Path2D;
  }
}

test('未取得はダッシュ、実測ゼロは0、フォロワーは前の集計との差分だけ表示', () => {
  const base = { history: [], measuredAt: now, followers: 22, previousFollowers: 25 };
  const texts = labels(base, { ...photo, measuredAt: now });
  for (const s of ['0', '—', '−3', '12/17  17:50']) assert.ok(texts.includes(s));
  assert.ok(!texts.includes('7日間の推移'));
  const history = [{ measuredAt: now - 86400000, followers: 25 }, { measuredAt: now, followers: 22 }];
  const full = labels({ ...base, history }, { ...reel, measuredAt: now });
  for (const s of ['7日間の推移', '8,642', '73']) assert.ok(full.includes(s));
});

test('初回の集計前には投稿・架空の数字を表示しない', () => {
  const waiting = labels({ history: [] }, null);
  assert.ok(waiting.includes('集計待ち'));
  assert.ok(!waiting.includes('0') && !waiting.includes('サンプル'));
  assert.ok(!waiting.some(s => /NaN|undefined/.test(s)));
});
