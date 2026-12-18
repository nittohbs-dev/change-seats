// 2つの3D表示と操作バーをまとめて全画面にする。表示を変えても同じカメラと描画先を使う。
function createOfficeStage(stage, { home, admin = false, msg, onSelect }) {
  const nav = el('div', 'floor-nav');
  const options = el('div', 'floor-options');
  options.id = 'office-switch';
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', '表示するオフィス');
  const panels = [...stage.querySelectorAll('.office-view')];
  const views = new Map();
  let latest, received, primary, request = 0;

  function select(mode) {
    // 管理画面で2つ開いても、自動撮影を担当するのは直前に選んでいた1室だけ。
    if (mode !== 'both') primary = mode;
    stage.classList.toggle('is-split', mode === 'both');
    for (const tab of options.children) {
      tab.setAttribute('aria-pressed', String(tab.dataset.office === mode));
    }
    for (const panel of panels) panel.hidden = mode !== 'both' && panel.dataset.floor !== mode;
    onSelect?.(mode);
  }

  // 両室で同じ時刻・同じ全席データを使う。読み込み中に選び直した場合は最新の表示を優先する。
  async function render() {
    const token = ++request;
    await Promise.all(panels.filter(panel => !panel.hidden).map(async panel => {
      const office = panel.dataset.floor;
      if (!views.has(office)) {
        views.set(office, createSeatMap(panel, { office, admin, canAutoCapture: () => primary === office }));
      }
      const view = await views.get(office);
      if (token === request && latest) return view.update(officeMap(latest, office), received, latest);
    }));
  }

  for (const [mode, name] of [['himeji', '姫路'], ['komorebi', 'こもれび'], ['both', '同時表示']]) {
    const button = el('button', null, name);
    button.type = 'button';
    button.dataset.office = mode;
    if (mode === home) button.append(el('span', 'home-tag', '自席'));
    button.addEventListener('click', () => {
      select(mode);
      render().catch(fail(msg));
    });
    options.append(button);
  }
  nav.append(options, createFullscreenButton(stage));
  stage.prepend(nav);
  select(home ?? 'himeji');

  function notify(method, event) {
    for (const view of views.values()) view.then(v => v[method]?.(event));
  }
  return {
    update(all, time) {
      latest = all;
      received = time;
      if (admin) options.hidden = !all.seats.some(s => officeOfSeat(s) === 'komorebi');
      return render();
    },
    refreshTv: () => notify('refreshTv'),
    refreshWorkCounts: () => notify('refreshWorkCounts'),
    clearReel: () => notify('clearReel'),
    socialActivity: event => notify('socialActivity', event),
  };
}

function createFullscreenButton(container) {
  const button = el('button', 'office-btn office-fullscreen');
  button.type = 'button';
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 20 20');
  icon.setAttribute('aria-hidden', 'true');
  const corners = document.createElementNS(icon.namespaceURI, 'path');
  icon.append(corners);
  const label = el('span');
  button.append(icon, label);

  function exit() {
    if (document.fullscreenElement === container) {
      document.exitFullscreen().catch(() => setExpanded(document.fullscreenElement === container));
    } else {
      setExpanded(false);
    }
  }

  // 部屋の切り替えでフォーカス中のボタンが消えても Esc で戻れるようにする。
  function exitOnEscape(e) {
    if (e.key !== 'Escape') return;
    exit();
    button.focus({ preventScroll: true });
  }

  function setExpanded(active) {
    if (active) document.addEventListener('keydown', exitOnEscape);
    else document.removeEventListener('keydown', exitOnEscape);
    container.classList.toggle('is-fullscreen', active);
    label.textContent = active ? '全画面を終了' : '全画面';
    button.setAttribute('aria-label', label.textContent);
    button.title = active ? '全画面を終了（Esc）' : '全画面で表示';
    corners.setAttribute('d', active
      ? 'M2 7h5V2 M13 2v5h5 M18 13h-5v5 M7 18v-5H2'
      : 'M7 2H2v5 M18 7V2h-5 M13 18h5v-5 M2 13v5h5');
  }
  setExpanded(false);

  // ブラウザ側の Esc や全画面終了操作にも追従する。
  const sync = () => {
    const active = document.fullscreenElement === container;
    // ブラウザの応答を待つ間に利用者が全画面を終了した場合、遅れて届いた開始も取り消す。
    if (active && !container.classList.contains('is-fullscreen')) return exit();
    setExpanded(active);
  };
  container.addEventListener('fullscreenchange', sync);
  button.addEventListener('click', async () => {
    if (container.classList.contains('is-fullscreen')) return exit();
    // 許可の応答が保留される環境でも、すぐにブラウザ内で拡大・終了できるようにする。
    setExpanded(true);
    button.focus({ preventScroll: true });
    if (document.fullscreenEnabled) {
      try {
        await container.requestFullscreen();
      } catch { /* 全画面が許可されない環境ではブラウザ内の拡大を保つ */ }
    }
  });
  return button;
}
