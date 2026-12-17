import { drawTv, tvComment } from './office-tv-screen.js';

export function displayOrder(posts) {
  const photos = posts.filter(p => p.kind === 'PHOTO');
  const reels = posts.filter(p => p.kind === 'REEL');
  const queues = posts[0]?.kind === 'PHOTO' ? [photos, reels] : [reels, photos];
  const result = [];
  for (let i = 0; i < Math.max(photos.length, reels.length); i++)
    for (const q of queues) if (q[i]) result.push(q[i]);
  return result;
}

function button(caption, click) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = caption;
  b.addEventListener('click', click);
  return b;
}

// 時計での切替は手元の画像だけ。HTTPは入室・再接続・集計完了時と未読の縮小画像だけ。
export function createOfficeTv({ THREE, model, container, fetchTv, invalidate, beforeOpen, active, reducedMotion }) {
  const frame = model.getObjectByName('mat_tv_4');
  if (!fetchTv || !frame) return null;
  const bounds = new THREE.Box3().setFromObject(frame, true);
  const {y, z} = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 810;
  canvas.setAttribute('role', 'img');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(z, y),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
  screen.name = 'office-tv-screen';
  center.x = bounds.max.x + 0.025;
  screen.position.copy(model.worldToLocal(center));
  screen.rotation.y = Math.PI / 2;
  model.add(screen);
  screen.updateMatrixWorld(true);

  let data, posts = [], index = 0, error = false, auto = !reducedMotion.matches;
  let inflight, reloadTimer, nextTimer, pending = false;
  const cache = new Map();
  const sprite = new Image();
  const viewer = document.createElement('dialog');
  viewer.className = 'office-tv-dialog';
  viewer.setAttribute('aria-label', '会議室のテレビ　Instagramの運用結果');
  const panel = document.createElement('div');
  const bar = document.createElement('div');
  const postNumber = document.createElement('span');
  postNumber.className = 'tv-counter';
  bar.className = 'tv-actions';
  panel.className = 'tv-content';
  const close = button('閉じる', () => viewer.close());
  const retry = button('再読み込み', () => refresh());
  const back = button('前へ', () => select(index - 1));
  const next = button('次へ', () => select(index + 1));
  const toggle = button('自動切替', () => { auto = !auto; paint(); schedule(); });
  function choose(kind) {
    const start = posts[index]?.kind === kind ? index + 1 : 0;
    let i = posts.findIndex((p, i) => p.kind === kind && i >= start);
    if (i < 0) i = posts.findIndex(p => p.kind === kind);
    if (i >= 0) select(i);
  }
  const reels = button('リール', () => choose('REEL'));
  const photos = button('写真', () => choose('PHOTO'));
  bar.append(reels, photos, back, postNumber, next, toggle, retry, close);
  panel.append(canvas, bar);
  viewer.append(panel);
  container.append(viewer);
  viewer.addEventListener('click', e => { if (e.target === viewer || e.target === canvas) viewer.close(); });
  viewer.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      select(index + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  function open() {
    if (viewer.open || !active()) return;
    beforeOpen();
    viewer.showModal();
    close.focus();
    if (error) refresh();
  }
  function select(i) {
    if (!posts.length) return;
    index = (i + posts.length) % posts.length;
    auto = false;
    paint();
    schedule();
  }
  function schedule() {
    clearTimeout(nextTimer);
    if (auto && posts.length > 1 && !document.hidden) {
      nextTimer = setTimeout(() => {
        index = (index + 1) % posts.length;
        paint();
        schedule();
      }, 10000);
    }
  }
  function paint() {
    const post = posts[index];
    const url = post?.thumbnailUrl;
    if (url && url === '/api/office/tv/' + post.kind + '/' + post.publishedAt + '.jpg' && !cache.has(url)) {
      const img = new Image();
      cache.set(url, img);
      img.onload = () => { if (posts[index]?.thumbnailUrl === url) paint(); };
      img.onerror = () => cache.set(url, null);
      img.src = url;
    }
    const img = cache.get(url);
    drawTv(canvas, data, post, img?.naturalWidth ? img : null, sprite, error);
    const details = post ? [post.title, '閲覧数 ' + (post.views ?? '未取得'), 'リーチ ' + (post.reach ?? '未取得'),
      'いいね ' + (post.likes ?? '未取得'), 'コメント ' + (post.comments ?? '未取得'),
      '保存 ' + (post.saved ?? '未取得'), 'シェア ' + (post.shares ?? '未取得')] : ['投稿の集計待ち'];
    canvas.setAttribute('aria-label', ['フォロワー ' + (data?.followers ?? '未取得'), ...details, tvComment(post)].join('。'));
    texture.needsUpdate = true;
    invalidate();
    reels.disabled = !posts.some(p => p.kind === 'REEL');
    photos.disabled = !posts.some(p => p.kind === 'PHOTO');
    reels.setAttribute('aria-pressed', String(post?.kind === 'REEL'));
    photos.setAttribute('aria-pressed', String(post?.kind === 'PHOTO'));
    postNumber.textContent = post ? (index + 1) + ' / ' + posts.length : '';
    toggle.textContent = auto ? '自動切替を停止' : '自動切替';
    toggle.setAttribute('aria-pressed', String(auto));
    retry.hidden = !error;
    back.hidden = next.hidden = toggle.hidden = posts.length < 2;
  }

  async function refresh() {
    clearTimeout(reloadTimer);
    pending = true;
    if (document.hidden || inflight) return;
    pending = false;
    inflight = new AbortController();
    const timeout = setTimeout(() => inflight?.abort(), 12000);
    try {
      const board = await fetchTv(inflight.signal);
      if (board?.account !== 'nbstest_y' || !Array.isArray(board.posts) || !Array.isArray(board.history))
        throw new Error('Invalid TV response');
      const selected = posts[index];
      posts = displayOrder(board.posts);
      index = auto ? 0 : Math.max(0, posts.findIndex(p =>
        p.publishedAt === selected?.publishedAt && p.kind === selected.kind));
      data = board;
      error = false;
      for (const [url, value] of cache)
        if (!value || !posts.some(p => p.thumbnailUrl === url)) cache.delete(url);
    } catch {
      error = true;
    } finally {
      inflight = null;
      clearTimeout(timeout);
      paint();
      schedule();
      if (pending) notify();
    }
  }
  function notify() {
    pending = true;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(refresh, 400);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && pending) notify();
    schedule();
  });
  sprite.onload = paint;
  sprite.src = '/static/instagram-avatars.webp';
  paint();
  notify();
  return { screen, open, notify, close: () => { if (viewer.open) viewer.close(); },
    results: () => data ? { ...data, post: posts[index] } : null };
}
