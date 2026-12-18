// 全画面で使う共通処理
const E06 = '通信に失敗しました。もう一度お試しください';
const POLL_MS = 30000;

// サーバー（Java版）があればそこへ、なければ（Vercelなど）ブラウザ内のデモ版バックエンドで動く。
// 判定は /api/ping で行い、結果が出るまで api() は待つ。
const backendReady = (async () => {
  // 通信障害のときにデモ用パスワード画面を表示しない。静的配信の 404 のみデモ扱い。
  try {
    const r = await fetch('/api/ping', { cache: 'no-store' });
    if (r.status !== 404) {
      const info = await r.json();
      if (!r.ok || !info.ok) throw new Error();
      return { server: true, lineWorksEnabled: info.lineWorksEnabled === true };
    }
  } catch { throw new Error(E06); }
  await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/static/demo-backend.js';
    s.onload = resolve;
    s.onerror = reject;
    document.head.append(s);
  });
  await window.demoBackend.init();
  // 権限のない画面なら移動する。移動が終わるまで、この画面の処理は止めておく。
  if (window.demoBackend.guard()) await new Promise(() => {});
  window.demoBackend.decorate();
  return { server: false, lineWorksEnabled: false };
})();

/** APIを呼ぶ。失敗時は {error, message} を持つ例外を投げる。 */
async function api(url, opts = {}) {
  return (await backendReady).server ? serverApi(url, opts) : demoApi(url, opts);
}

async function demoApi(url, { method = 'GET', data } = {}) {
  const f = {};
  if (data) {
    const entries = data instanceof FormData ? [...data.entries()] : Object.entries(data);
    for (const [k, v] of entries) f[k] = String(v).trim();
  }
  try {
    return window.demoBackend.handle(url, method, f);
  } catch (e) {
    if (e && e.error) throw e;
    console.error(e);
    throw { error: 'E-06', message: E06 };
  }
}

/** CSRF 対策のトークン。サーバーが Cookie（XSRF-TOKEN）に入れたものを、書き込みの呼び出しでヘッダーに付けて返す */
function csrfToken() {
  const m = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : '';
}

async function serverApi(url, { method = 'GET', data, signal } = {}) {
  let res;
  try {
    const headers = {};
    const binary = data instanceof Blob;
    if (data) headers['Content-Type'] = binary ? data.type : 'application/x-www-form-urlencoded';
    if (method !== 'GET') headers['X-XSRF-TOKEN'] = csrfToken();
    res = await fetch('/api' + url, {
      method,
      headers,
      signal,
      body: binary ? data : data ? new URLSearchParams(data) : undefined,
    });
  } catch {
    throw { error: 'E-06', message: E06 };
  }
  let body;
  try { body = await res.json(); } catch { throw { error: 'E-06', message: E06 }; }
  if (!res.ok) {
    if (body.error === 'AUTH') location.href = '/';
    throw body;
  }
  return body;
}

/**
 * 全員の画面の同期：サーバーが「席の状況などが変わった」と知らせてきたら（SSE）、すぐ refresh を呼ぶ。
 * 通知が届かない場合に備えて、30秒ごとにも呼ぶ。サーバーのないデモ版では、同じブラウザの別タブの変更に反応する。
 */
function watchSeatMap(refresh, viewReady) {
  let timer = null;
  const refreshVisible = () => { if (!document.hidden) refresh(); };
  const soon = () => { clearTimeout(timer); timer = setTimeout(refreshVisible, 150); };   // 続けて届いた通知はまとめる
  setInterval(refreshVisible, POLL_MS);
  document.addEventListener('visibilitychange', soon);
  backendReady.then(({ server }) => {
    if (server) {
      const es = new EventSource('/api/events');   // 切れたらブラウザが自動で再接続し、再接続のたびに最新を取り直す
      es.addEventListener('changed', soon);
      // 切断中に終了したリールの表示を残さない。進行中の工程は接続時に同じSSEで届く。
      if (viewReady) {
        let opened = false;
        es.addEventListener('open', async () => {
          const view = await viewReady;
          view.clearReel?.();
          if (opened) {
            view.refreshTv?.();
            view.refreshWorkCounts?.();
          }
          opened = true;
        });
        es.addEventListener('instagram-tv', async () => (await viewReady).refreshTv?.());
      }
      // 座席の再取得はせず、同じ接続で担当キャラに進捗だけを渡す。
      if (viewReady) es.addEventListener('office-social', async (event) => {
        let data;
        try { data = JSON.parse(event.data); } catch { return; }
        (await viewReady).socialActivity?.(data);
      });
      es.onerror = () => { if (es.readyState === EventSource.CLOSED) es.close(); };   // ログインが切れていたら、あきらめる
    } else {
      window.addEventListener('storage', (e) => { if (e.key === 'seat-demo-v4') soon(); });
    }
  });
}

// 出勤後は実際に割り当てられた席で表示するオフィスを判断する。
function officeOfSeat(seat) {
  return seat.id >= 101 && seat.id <= 124 ? 'komorebi' : 'himeji';
}

function officeMap(data, office) {
  const seats = data.seats.filter(s => officeOfSeat(s) === office);
  if (office === 'komorebi') return { seats, office, now: data.now };
  return { ...data, seats, office };
}

// 自分の席を確認してから該当するオフィスを一度だけ読み込む。更新時は同じ視点を維持する。
function watchMySeat(createView, msg) {
  let latest = 0, activeOffice, start;
  const viewReady = new Promise(resolve => { start = resolve; }).then(mine => createView(activeOffice, mine));
  async function refresh() {
    const request = ++latest;
    try {
      const data = await api('/seat-map?office=all');
      if (request !== latest) return;
      const mine = data.seats.find(s => s.state === 'mine');
      if (!mine) {
        alert('0時になったため、自動で帰社しました。');
        return logoutAndGoHome();
      }
      const office = officeOfSeat(mine);
      // 別タブで勤務場所を変更したら、新しいオフィスの座席図や3Dモデルを読み直す。
      if (activeOffice && activeOffice !== office) return location.reload();
      const receivedAt = Date.now();
      if (!activeOffice) {
        activeOffice = office;
        start(mine);
      }
      const view = await viewReady;
      if (request !== latest) return;
      view.update(officeMap(data, office), receivedAt);
      showMsg(msg, '');
    } catch (err) { if (request === latest) fail(msg)(err); }
  }
  refresh();
  watchSeatMap(refresh, viewReady);
}

function showMsg(el, text, kind = 'error') {
  el.textContent = text || '';
  el.className = 'msg ' + kind;
}

function fail(el) {
  return (e) => showMsg(el, e && e.message ? e.message : E06);
}

/**
 * 3Dの座席配置図を container に作る（office-view.js を読み込む）。
 * 戻り値の update(seatMap) に /api/seat-map の結果を渡すと、着席者の模型と名前が更新される。
 * 分身や名前を押すと、実運用の業務履歴とプロフィールを確認できる。
 */
async function createSeatMap(container, { admin = false, office = 'himeji' } = {}) {
  container.replaceChildren(el('div', 'office-loading', '座席配置図を読み込み中…'));
  try {
    const { createOfficeView } = await import('/static/office-view.js');
    const { server } = await backendReady;
    const fetchPerson = (id, signal) => api(`/seats/${id}/person`, { signal });
    if (office === 'komorebi') return await createOfficeView(container, { office, fetchPerson });
    return await createOfficeView(container, {
      // 管理画面だけが当日分の撮影と運用状況の確認を行う。公開はサーバーの定期処理に任せる。
      instagram: admin && server ? {
        preview: () => api('/admin/instagram'),
        automation: () => api('/admin/instagram/automation'),
        photo: (info, jpeg) => api('/admin/instagram/photo?' + new URLSearchParams(info),
          { method: 'POST', data: jpeg }),
        verify: (data) => api('/admin/instagram/verify', { method: 'POST', data }),
        posts: () => api('/admin/instagram/posts'),
      } : null,
      fetchPerson,
      fetchWork: server ? (id, signal) => api(`/seats/${id}/work`, { signal }) : null,
      fetchWorkCounts: server ? signal => api('/office/work-counts', { signal }) : null,
      fetchTv: server ? signal => api('/office/tv', { signal }) : null,
      startKaiju: () => api('/kaiju', { method: 'POST' }),   // 怪獣ボタン（押せる人にだけ、ボタンが出る）
    });
  } catch (e) {
    console.error(e);
    container.replaceChildren(el('div', 'office-loading', '座席配置図を表示できませんでした（3D表示に対応したブラウザで開いてください）'));
    return { update() {} };
  }
}

/**
 * 真上から見た2Dの座席配置図を container に作る（office-map2d.js を読み込む）。
 * 戻り値の update(seatMap) に /api/seat-map の結果を渡すと、席の状態が描き直される。
 */
async function createSeatMap2d(container) {
  container.replaceChildren(el('div', 'office-loading', '座席配置図を読み込み中…'));
  try {
    const { createOfficeMap2d } = await import('/static/office-map2d.js');
    return await createOfficeMap2d(container);
  } catch (e) {
    console.error(e);
    container.replaceChildren(el('div', 'office-loading', '座席配置図を表示できませんでした'));
    return { update() {} };
  }
}

/** textContentで入れるので、利用者の入力がHTMLとして解釈されることはない */
function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

async function logoutAndGoHome() {
  try { await api('/logout', { method: 'POST' }); } catch { /* 画面は移動する */ }
  location.href = '/';
}
