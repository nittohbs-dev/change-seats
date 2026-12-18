import { AVATARS } from './office-avatar.js';
import { isWarning, messageFor } from './office-activity.js';
import { drinkCount, reelHandoff } from './office-work-counts.js';

// InstancedMesh の instanceId は着席者の入れ替わりやポーズで変わる。
// 押した瞬間だけ、表示中の各部品の行列と共有メッシュを組み合わせて判定する。
export function onAvatarClick(THREE, canvas, camera, figures, obstacles, open, enabled, tv = null) {
  const ray = new THREE.Raycaster();
  const mesh = new THREE.Mesh();
  let tap, hit;
  function pick(x, y) {
    const box = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((x - box.left) * 2 / box.width - 1, 1 - (y - box.top) * 2 / box.height), camera);
    ray.near = camera.near;
    ray.far = camera.far;
    let seat;
    const hits = [];
    for (const [id, f] of figures) {
      f.root.traverseVisible(node => {
        if (node.batch) {
          mesh.geometry = node.batch.geometry;
          mesh.material = node.batch.material;
          mesh.matrixWorld.copy(node.matrixWorld);
          mesh.raycast(ray, hits);
        } else if (node.isSkinnedMesh) {
          // レンの手足がポーズで動いた後の範囲を使う。
          node.computeBoundingSphere();
          node.raycast(ray, hits);
        }
      });
      for (const h of hits) {
        if (h.distance < ray.far) { ray.far = h.distance; seat = id; }
      }
      hits.length = 0;
    }
    if (tv?.screen.visible) {
      tv.screen.raycast(ray, hits);
      if (hits.length && hits[0].distance < ray.far) {
        ray.far = hits[0].distance;
        seat = 'tv';
      }
      hits.length = 0;
    }
    if (!seat) return;
    // 壁や机の向こうを誤って選択しない。透明なガラス越しなら選べる。
    for (const root of obstacles) {
      root.traverseVisible(o => {
        if (o !== tv?.screen && o.isMesh && !(o.material.transparent && o.material.opacity < 0.5)) o.raycast(ray, hits);
      });
      if (hits.length) return;
    }
    return seat;
  }
  canvas.addEventListener('pointerdown', e => {
    hit = false;
    tap = e.isPrimary && e.button === 0 && enabled() ? e : null;
  });
  function moved(e) {
    if (tap && (tap.pointerId !== e.pointerId || Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > 6)) tap = null;
  }
  canvas.addEventListener('pointermove', moved);
  canvas.addEventListener('pointercancel', () => { tap = null; });
  canvas.addEventListener('pointerup', e => {
    moved(e);
    if (!tap) return;
    tap = null;
    if (!enabled()) return;
    hit = pick(e.clientX, e.clientY);
    if (hit === 'tv') tv.open();
    else if (hit) open(hit);
  });
  canvas.addEventListener('dblclick', e => { if (hit) e.stopImmediatePropagation(); }, true);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function button(cls, label, action) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.onclick = action;
  return b;
}

const day = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' });
const time = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', timeStyle: 'medium', hourCycle: 'h23' });
const actor = id => AVATARS.find(a => a.id === id);
const starts = {
  CAPTURING: 'オフィスの撮影を開始',
  CHECKING: '投稿先の確認を開始', WRITING: '投稿文の作成を開始', CODEX_ANALYZING: 'Codexが写真の分析を開始',
  PREPARING: '写真の準備を開始', PUBLISHING: 'Instagramへの投稿を開始', ANALYZING: '投稿への反応の分析を開始',
};
const reelStarts = {
  REEL_SCRIPT: 'リールの企画と台本作りを開始', REEL_CREATING: 'リールの作成を開始',
  REEL_EDITING: 'リールの編集を開始', REEL_PUBLISHING: 'リールの投稿を開始',
  REEL_ANALYZING: 'リールの反応の分析を開始',
};

export function workEventFor(event, member) {
  return !!event && ((event.seatId === member.deskId && event.avatar === member.character) ||
    (event.partnerSeatId === member.deskId && event.partnerAvatar === member.character));
}

export function workTimeline(result, member) {
  if (!result || result.avatar !== member.character || result.since !== member.since || !Array.isArray(result.items)) return null;
  return result.items.filter(item => item && typeof item.id === 'string' && Number.isSafeInteger(item.at)
    && Number.isFinite(new Date(item.at).getTime()) && messageFor(item.kind, item.delta)).sort((a, b) => b.at - a.at);
}

function report(row, seatId) {
  const content = el('div', 'ow-report');
  if (row.photo === true && /^[a-zA-Z0-9-]+$/.test(row.id)) {
    const img = el('img');
    img.alt = 'Instagramに投稿したオフィスの写真';
    const zoom = button('ow-zoom', '', () => {
      const zoomed = zoom.classList.toggle('expanded');
      zoom.setAttribute('aria-label', zoomed ? '写真を縮小' : '写真を拡大');
    });
    zoom.setAttribute('aria-label', '写真を拡大');
    img.onerror = () => zoom.replaceWith(el('small', 'ow-muted', '写真を読み込めませんでした'));
    img.src = '/api/seats/' + seatId + '/work/' + row.id + '/photo.jpg';
    zoom.append(img);
    content.append(zoom);
  }
  if (row.observation) content.append(el('b', '', 'Codexの写真分析'), el('p', '', row.observation));
  if (row.caption) content.append(el('b', 'ow-caption', '投稿した文章'), el('p', '', row.caption));
  if (row.guidance) content.append(el('b', '', '原稿作成の方針'), el('p', '', row.guidance));
  if (row.instruction) {
    const instruction = el('details', 'ow-instruction');
    instruction.append(el('summary', '', 'Codexへの指示'), el('p', '', row.instruction));
    content.append(instruction);
  }
  return content;
}

function profile(p, mbti) {
  const article = el('div', 'ow-person');
  const dl = el('dl');
  dl.append(el('dt', '', '現状の個人の課題'), el('dd', '', p.issue || '（未入力）'),
    el('dt', '', '課題解決にむけて取り組んでいること'), el('dd', '', p.effort || '（未入力）'));
  article.append(el('div', 'name', p.name || '（名前なし）'), mbti, dl);
  return article;
}

// 実運用のログだけを表示。撮影テスト、模擬投稿や画面上の当番の演出は履歴に混ぜない。
export function openOfficePanel(panel, member, { fetchWork, fetchPerson }, close, now, reelFor, refreshCounts) {
  const { deskId } = member;
  const who = actor(member.character);
  const exit = button('close', '×', close);
  exit.setAttribute('aria-label', '閉じる');
  const main = el('div', 'ow-main');
  const mbti = el('div', 'ow-mbti');
  const code = el('b');
  mbti.append('MBTI', code);
  mbti.setAttribute('aria-live', 'polite');
  const notice = el('div', 'ow-notice');
  notice.setAttribute('role', 'status');
  const reel = el('div', 'ow-reel');
  reel.setAttribute('role', 'status');
  const history = button('', '業務履歴', () => select(true));
  const person = button('', 'プロフィール', () => select(false));
  const refresh = button('ow-refresh', '更新', () => {
    refreshCounts?.();
    load();
  });
  const tabs = el('div', 'ow-tabs');
  const head = el('div', 'ow-head');
  const count = el('small');
  function refreshCount() {
    const tasks = member.completedToday;
    count.textContent = tasks == null ? 'Instagram 運用' : `本日 ${tasks}件完了　エナドリ ${drinkCount(tasks)}本`;
  }
  panel.classList.toggle('office-work', !!fetchWork);
  if (fetchWork) {
    const avatar = el('i', 'ig-avatar');
    avatar.style.backgroundPositionX = AVATARS.indexOf(who) * 100 / (AVATARS.length - 1) + '%';
    const title = el('div');
    refreshCount();
    title.append(el('b', '', who.name), count);
    head.append(avatar, title, exit);
    tabs.append(history, person, refresh);
    panel.replaceChildren(head, tabs, reel, notice, main);
  } else panel.replaceChildren(exit, notice, main);

  let request, updateTimer, statusTimer, reelTimer, disposed = false;
  let showingWork;
  // 座席情報の更新時はプロフィールを再取得せず、選んだ分身のMBTIだけを更新する。
  function refreshMbti() {
    if (showingWork) return;
    const value = member.personality?.code;
    const text = value || '未設定';
    if (code.textContent === text) return;
    code.textContent = text;
    code.classList.toggle('unset', !value);
  }
  // 前の担当者の履歴には次の人の工程は入らない。現在の担当だけはSSEの状態に合わせる。
  function refreshReel() {
    clearTimeout(reelTimer);
    const current = showingWork && reelFor?.(member, now());
    const text = current?.text || '';
    if (reel.textContent !== text) reel.textContent = text;
    if (current) reelTimer = setTimeout(refreshReel, Math.max(1, current.until - now()));
  }
  function timeline(items) {
    clearTimeout(statusTimer);
    if (!items.length) {
      const empty = el('div', 'ow-empty');
      empty.append(el('b', '', '業務履歴はまだありません'),
        el('p', '', who.name + 'が投稿や分析を担当すると、ここに記録が残ります。'));
      main.replaceChildren(empty);
      return;
    }
    // 通知が続いても同じ写真は取り直さず、利用者が開いた詳細を維持する。
    const reports = new Map([...main.querySelectorAll('.ow-detail')].map(d => [d.dataset.id, d]));
    const list = el('div', 'ow-timeline');
    let date;
    let firstReport = true;
    for (const item of items) {
      const d = day.format(item.at);
      if (d !== date) {
        const header = el('div', 'ow-day', d);
        if (!date) header.append(el('small', '', '過去30日・最新60件まで'));
        list.append(header);
        date = d;
      }
      const entry = el('div', 'ow-entry');
      const label = starts[item.kind] || reelStarts[item.kind] || messageFor(item.kind, item.delta);
      const text = el('div', 'ow-text', label);
      const shared = item.kind === 'PHOTO_USED' || item.kind === 'DRAFT_USED';
      if (item.partnerAvatar && actor(item.partnerAvatar))
        text.append(el('small', 'ow-muted', shared ? '投稿担当　' + actor(item.partnerAvatar).name :
          actor(item.partnerAvatar).name + 'と共同で担当'));
      entry.append(el('time', '', time.format(item.at)), text);
      if (isWarning(item.kind)) entry.classList.add('warning');
      const expires = item.at + ({ CAPTURING: 30000, CHECKING: 10000, WRITING: 185000, CODEX_ANALYZING: 185000 }[item.kind] ?? 120000) - now();
      if (item === items[0] && starts[item.kind] && expires > 0) {
        entry.classList.add('active');
        text.firstChild.textContent = messageFor(item.kind, item.delta);
        statusTimer = setTimeout(() => {
          text.firstChild.textContent = label;
          entry.classList.remove('active');
        }, expires);
      }
      list.append(entry);
      if ((!shared && item.kind !== 'PUBLISHED') ||
          !(item.photo || item.caption || item.observation || item.instruction || item.guidance)) continue;
      // 最新の成果物だけを開く。過去の写真は各行を開いたときに初めて取得する。
      if (reports.has(item.id)) {
        list.append(reports.get(item.id));
        firstReport = false;
        continue;
      }
      const detail = el('details', 'ow-detail');
      detail.dataset.id = item.id;
      detail.append(el('summary', '', '投稿とCodexの処理内容'));
      const ensureReport = () => {
        if (detail.open && !detail.querySelector('.ow-report')) detail.append(report(item, deskId));
      };
      detail.open = firstReport;
      firstReport = false;
      ensureReport();
      detail.ontoggle = () => {
        if (!panel.contains(detail)) return;
        ensureReport();
      };
      list.append(detail);
    }
    main.replaceChildren(list);
  }

  function select(work) {
    if (showingWork === work) return;
    showingWork = work;
    refreshReel();
    clearTimeout(updateTimer);
    clearTimeout(statusTimer);
    refresh.hidden = !work;
    history.setAttribute('aria-pressed', work);
    person.setAttribute('aria-pressed', !work);
    main.replaceChildren();
    main.scrollTop = 0;
    load();
  }

  async function load() {
    if (disposed) return;
    clearTimeout(updateTimer);
    request?.abort();
    const { signal } = request = new AbortController();
    refresh.disabled = true;
    notice.textContent = main.firstChild ? '' : '読み込み中…';
    try {
      const data = await (showingWork ? fetchWork : fetchPerson)(deskId, signal);
      if (signal.aborted) return;
      notice.textContent = '';
      if (!showingWork) {
        refreshMbti();
        return main.replaceChildren(profile(data, mbti));
      }
      const items = workTimeline(data, member);
      if (!items) {
        main.replaceChildren();
        notice.textContent = '座席の情報が変わりました。分身を選び直してください。';
        return;
      }
      timeline(items);
    } catch (err) {
      if (signal.aborted) return;
      if (['EMPTY', 'IG-NOT-FOUND', 'AUTH'].includes(err?.error)) main.replaceChildren();
      notice.textContent = showingWork ? '業務履歴を取得できませんでした。「更新」で再試行できます。'
        : err?.message || 'プロフィールを取得できませんでした';
    } finally {
      if (!signal.aborted) refresh.disabled = false;
    }
  }
  select(!!fetchWork);

  // 再表示時に一度だけ取得し直す。閉じたときや別タブ表示中は通信しない。
  function refreshHistory() {
    if (!showingWork || document.hidden) return;
    clearTimeout(updateTimer);
    updateTimer = setTimeout(load, 250);
  }
  if (fetchWork) document.addEventListener('visibilitychange', refreshHistory);
  return {
    refreshCount,
    refreshMbti,
    refreshReel,
    notify(event) {
      refreshReel();
      if (workEventFor(event, member) || reelHandoff(event?.kind)) refreshHistory();
    },
    dispose() {
      document.removeEventListener('visibilitychange', refreshHistory);
      disposed = true;
      request?.abort();
      clearTimeout(updateTimer);
      clearTimeout(statusTimer);
      clearTimeout(reelTimer);
    },
  };
}
