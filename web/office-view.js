// オフィスの3D座席配置図（Three.js）
// - こもれびは komorebi-tour.js の模型と視点を使い、分身は割り当てられた自席で働く
// - 姫路は office.glb（Blenderの office.blend から書き出し）を表示する
// - 席の位置・向き・座面の高さは office-seats.json（同じく書き出し）を使う
// - 着席者の分身が決まったルートを歩いて席に戻る。分身か名前を押すと業務履歴・プロフィールを表示する
//   動きは office-nav.js が「サーバーの時刻」から計算するので、全端末で同じ動きになる
// - 左下のボタンで別の部屋へ移れる（yogibo部屋：yogibo.blend のランニングマシン ＋ Meshy_AI_Office_T_Pose_Running.glb の走る人）
// - ドラッグで回転、右ドラッグ／2本指で移動、ホイール／ピンチで拡大縮小。ボタンと矢印キーでも操作できる
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OfficeNav, speechAt, hash32, FIGHT_S, FIGHT_PHASES, KAIJU, ZOMBIE, teamWins } from '/static/office-nav.js';
import { LINES, FIGHT_LINES, ANGRY_LINES, KAIJU_LINES, RELIEF_LINES, ZOMBIE_LINES, HIDE_LINES, CAUGHT_LINES, SAFE_LINES, FIGHTER_LINES } from '/static/office-lines.js';
import { createKaiju } from '/static/office-kaiju.js';
import { createZombieHorde } from '/static/office-zombies.js';
import { battlePose, createStarMagic } from '/static/office-battle.js';
import { createCollapse } from '/static/office-collapse.js';
import { createScatter } from '/static/office-scatter.js';
import { createAvatarPool, costumeOf, avatarOf, isModelAvatar } from '/static/office-avatar.js';
import { visitPose, visitLine } from '/static/office-visits.js';
import { createLaptops } from '/static/office-laptop.js';
import { createPaperwork } from '/static/office-paperwork.js';
import { createDeskDrinks } from '/static/office-drinks.js';
import { watchWorkCounts } from '/static/office-work-counts.js';
import { createPhotographer } from '/static/office-camera.js';
import { clearPrint, photograph, updateShot } from '/static/office-shutter.js';
import { createDiscussion } from '/static/office-discussion.js';
import { createGrandpaVisit, grandpaReactions, yieldToGrandpa } from '/static/office-grandpa.js';
import { createRoutine } from '/static/office-routine.js';
import { personalityOf, walkingLine } from '/static/office-mbti.js';
import { createExchange } from './office-exchange.js';
import { addHimejiCeiling } from './office-ceiling.js';
import { createWindowView, windowView } from '/static/office-himeji.js';
import { createInstagramTask } from '/static/office-instagram.js';
import { openOfficePanel, onAvatarClick } from '/static/office-work.js';
import { createOfficeTv } from '/static/office-tv.js';

// 家具の色（モデルにマテリアルがないので、名前の種類で塗り分ける）
const COLORS = {
  chair: 0x4b5563, lounge_chair: 0x8a95a5, table: 0xf4efe6, side_table: 0xe2d3bd,
  sofa: 0x9db4c4, copier: 0xe7e9ec, wall: 0xfbf8f2, floor: 0xeee4d6,
  treadmill: 0x5b6573,
};
// 走る人の色。元の Meshy_AI_Office_T_Pose_Running.glb はマテリアルなし（ビューアでは明るいグレーに見える）なので、同じ見た目にする
const RUNNER_COLOR = 0xd9d9d9;

// 移れる部屋の一覧。部屋を増やす時はここに足す（load は初めて開いた時に1回だけ呼ぶ）
const ROOMS = [
  { id: 'office', label: '姫路オフィス', button: 'オフィスに戻る' },
  { id: 'yogibo', label: 'yogibo部屋', button: 'yogibo部屋', load: loadYogibo },
];

/**
 * container に3Dの座席配置図を作る。
 * opts.fetchPerson(seatId) … 名前を押した時にプロフィールを取得する関数（{name, issue, effort} を返す）
 * opts.fetchWork(seatId, signal) … 署名済みの実運用の履歴だけを取得する。デモ版は省略。
 * opts.fetchWorkCounts(signal) … 出勤中の分身の当日完了件数を取得する。デモ版は省略。
 * opts.deskPhoto … バックグラウンド撮影専用。座席のスナップショットを受け取り、JPEGのBlobを返す。
 * 戻り値の update(seatMap) に /api/seat-map の結果を渡すと、着席者の模型を更新する。
 */
export async function createOfficeView(container, opts = {}) {
  container.classList.add('office-view');
  container.replaceChildren();

  // ---- 描画の土台（全部屋で共有） ----
  const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 2000);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  // 金属（椅子の脚・昇降部のクロムなど）が映り込む景色。明るい部屋を計算で作るので、ダウンロードは増えない
  const komorebi = opts.office === 'komorebi' ? await import('./komorebi-tour.js') : null;
  if (!komorebi) roomEnv = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const labels = new CSS2DRenderer();
  labels.domElement.className = 'office-labels';
  container.append(renderer.domElement, labels.domElement);
  const clock = new THREE.Clock();

  // ---- オフィスの読み込み ----
  const { office, officeModel, seatData, layoutData } = komorebi
    ? komorebi.createKomorebiOffice(renderer) : await loadHimeji();

  // Blender の座標（Z上）→ Three.js の座標（Y上）。座面の高さは椅子の底からの高さ
  const seats = new Map(seatData.seats.map((s) => [s.id, {
    ...s,
    pos: new THREE.Vector3(s.x, s.z - s.floor, -s.y),
  }]));

  // ---- 部屋の管理 ----
  const rooms = new Map([['office', office]]);
  let room = office;   // 表示中の部屋

  // ---- 視点の操作 ----
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.screenSpacePanning = false;        // 移動は床に沿って
  controls.maxPolarAngle = Math.PI * 0.47;    // 床の下には回り込まない
  controls.zoomToCursor = true;

  /** 部屋の大きさに合わせて、視点の範囲・カメラの描画範囲を設定する */
  function fitRoom(r) {
    camera.fov = 45;
    controls.minDistance = komorebi ? .64 : r.span * 0.08;
    controls.maxDistance = r.span * (komorebi ? 5 : 3);
    camera.near = r.span * 0.005;
    camera.far = r.span * 30;
    camera.updateProjectionMatrix();
  }
  // 部屋全体が画面の横幅に収まる距離（縦長のスマホ画面では遠くなる）
  const fitDistance = (r, base) => {
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distance = (r.span * 0.66) / (halfH * Math.max(camera.aspect, 0.3));
    return Math.min(controls.maxDistance, Math.max(base, distance));
  };
  let myDesk = null, split = false;
  function homeView(r = room) {
    if (komorebi) {
      if (split) return komorebi.officeViewpoint('entrance', camera.aspect);
      return myDesk ? komorebi.deskViewpoint(myDesk, camera.aspect) : komorebi.officeViewpoint('tree', camera.aspect);
    }
    // オフィスは南西の上から見る（2D平面図と同じく、北が奥）。yogibo部屋は北西の上から
    return {
      target: r.center.clone(),
      position: r.center.clone().add(new THREE.Vector3(-0.4, 0.7, r.id === 'office' ? 0.72 : -0.72).setLength(fitDistance(r, r.span * 1.08))),
      fov: 45,
    };
  }
  // 真上から見る。2D平面図と同じく、北（+y）が画面の上
  const topView = (r = room) => ({
    target: r.center.clone(),
    fov: 45,
    position: r.center.clone().add(new THREE.Vector3(0, 1, 0.02).setLength(fitDistance(r, r.span * 1.15))),
  });

  // なめらかに視点を移す
  let flight = null;
  let framedAt = null, priorView = null, beforeTask = null;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let placed = false;   // 最初の視点を置いたか（画面の大きさが決まってから置く）
  function flyTo({ target, position, fov }, ms = 600) {
    if (fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    beforeTask = null;
    priorView = null;    // 視点を手動で変えたら、対戦後もその視点を維持
    flight = {
      t0: performance.now(), ms,
      fromT: controls.target.clone(), toT: target,
      fromP: camera.position.clone(), toP: position,
    };
  }
  function jumpTo({ target, position, fov }) {
    if (fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    flight = null;
    controls.target.copy(target);
    camera.position.copy(position);
  }
  function zoom(factor) {
    const dir = camera.position.clone().sub(controls.target);
    const dist = THREE.MathUtils.clamp(dir.length() * factor, controls.minDistance, controls.maxDistance);
    flyTo({ target: controls.target.clone(), position: controls.target.clone().add(dir.setLength(dist)) }, 250);
  }
  function pan(dx, dz) {
    // 画面の向きに合わせて、床の上を前後左右に動かす
    const fwd = controls.target.clone().sub(camera.position).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
    const step = camera.position.distanceTo(controls.target) * 0.15;
    const move = right.multiplyScalar(dx * step).add(fwd.multiplyScalar(dz * step));
    flyTo({ target: controls.target.clone().add(move), position: camera.position.clone().add(move) }, 250);
  }

  // 操作ボタン（右上：ズームなど、右下：移動の矢印）
  const button = (label, title, fn, cls = 'office-btn') => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', fn);
    return b;
  };
  const toolbar = el('div', 'office-toolbar');
  toolbar.append(
    button('＋', 'ズームイン', () => zoom(0.7)),
    button('－', 'ズームアウト', () => zoom(1.4)),
    button('上', '真上から見る', () => { leaveWindow(); leaveMeeting(); flyTo(topView()); }),
    button('⟲', '最初の視点に戻す', () => { leaveWindow(); leaveMeeting(); flyTo(homeView()); }),
  );
  const pad = el('div', 'office-pad');
  for (const [label, title, dx, dz, area] of [
    ['▲', '奥へ移動', 0, 1, 'up'], ['◀', '左へ移動', -1, 0, 'left'],
    ['▶', '右へ移動', 1, 0, 'right'], ['▼', '手前へ移動', 0, -1, 'down'],
  ]) {
    const b = button(label, title, () => pan(dx, dz));
    b.style.gridArea = area;
    pad.append(b);
  }
  // 左上：今いる部屋の名前、左下：別の部屋へ移るボタン
  const roomName = el('div', 'office-room-name', office.label);
  const roomBar = el('div', 'office-rooms');
  // 通常のカメラ操作でも外窓の景色は見える。窓際ボタンは城が正面に来る位置への近道。
  let beforeWindow = null;
  let beforeMeeting = null;
  // 常駐版の撮影はテレビを作らずに先に capture で戻る。
  let tv = null;
  const meetingBtn = button('会議室へ', '会議室のテレビを見る', toggleMeeting, 'office-room-btn tv-room');
  const zoomTvBtn = button('TVを拡大', 'Instagramの運用結果を拡大', () => tv?.open(), 'office-room-btn tv-room');
  zoomTvBtn.hidden = true;
  function meetingLens() {
    camera.zoom = beforeMeeting ? Math.min(1, camera.aspect / 1.76) : 1;
    camera.updateProjectionMatrix();
  }
  function leaveMeeting() {
    if (!beforeMeeting) return;
    beforeMeeting = null;
    meetingLens();
    roomName.textContent = room.label;
    meetingBtn.textContent = '会議室へ';
    meetingBtn.setAttribute('aria-label', meetingBtn.title = '会議室のテレビを見る');
    zoomTvBtn.hidden = true;
    container.classList.remove('at-meeting');
  }
  function toggleMeeting() {
    camera.fov = 45; camera.updateProjectionMatrix();
    if (!result.hidden || switching || room !== office) return;
    closeProfile();
    instagram.minimize();
    let destination = beforeMeeting;
    if (destination) leaveMeeting();
    else {
      beforeMeeting = beforeWindow ?? beforeTask ?? { target: controls.target.clone(), position: camera.position.clone() };
      leaveWindow();
      // テレビの正面、会議に使う両端の椅子と机が画角に入る位置。
      const distance = 18.3;
      destination = { target: new THREE.Vector3(-9, 7.45, -28.86),
        position: new THREE.Vector3(-9 + distance, 7.45 + distance * .1, -28.2) };
      meetingBtn.textContent = '戻る';
      meetingBtn.setAttribute('aria-label', meetingBtn.title = '会議室に来る前の視点に戻す');
      zoomTvBtn.hidden = false;
      container.classList.add('at-meeting');
      roomName.textContent = '会議室';
      meetingLens();
    }
    if (reducedMotion.matches) { beforeTask = priorView = null; jumpTo(destination); invalidate(); }
    else flyTo(destination, 850);
  }
  const windowTitle = '6階の窓から姫路城を見る（イメージ）';
  const windowBtn = button('窓際へ', windowTitle, toggleWindow, 'office-window-btn');
  function leaveWindow() {
    if (!beforeWindow) return;
    beforeWindow = null;
    container.classList.remove('at-window');
    roomName.classList.remove('load-error');
    roomName.textContent = room.label;
    windowBtn.textContent = '窓際へ';
    windowBtn.title = windowTitle;
    windowBtn.setAttribute('aria-label', windowTitle);
  }
  function toggleWindow() {
    camera.fov = 45; camera.updateProjectionMatrix();
    closeProfile();
    leaveMeeting();
    const destination = beforeWindow ?? windowView(k);
    if (beforeWindow) leaveWindow();
    else {
      windows.load();
      beforeWindow = beforeTask ?? { target: controls.target.clone(), position: camera.position.clone() };
      container.classList.add('at-window');
      roomName.textContent = '姫路駅北口・6階（イメージ）';
      windowBtn.textContent = '元の視点へ';
      windowBtn.title = '窓際に来る前の視点に戻す';
      windowBtn.setAttribute('aria-label', windowBtn.title);
    }
    if (reducedMotion.matches) {
      beforeTask = priorView = null;
      jumpTo(destination);
      invalidate();
    } else flyTo(destination, 850);
  }
  const hint = el('div', 'office-hint', (opts.fetchWork ? 'キャラを押すと業務履歴を表示　' : '') +
    'ドラッグ：回転　右ドラッグ／2本指：移動　ホイール／ピンチ：拡大縮小　ダブルクリック：その場所へ移動');
  // 対戦の案内と結果は全員に、怪獣ボタンは権限がある人にだけ見せる。
  const result = el('div', 'office-battle');
  result.setAttribute('role', 'status');
  result.hidden = true;
  let summoning = false;
  const kaijuBtn = el('button', 'office-kaiju-btn', '怪獣ボタン');
  kaijuBtn.type = 'button';
  kaijuBtn.hidden = true;
  kaijuBtn.addEventListener('click', async () => {
    if (summoning || !opts.startKaiju || !confirm('モリザウルスを呼びますか？\n出勤中の全員が星の杖で戦います。負けるとオフィスが砕け、ランダムに選ばれた分身はおもちゃのようにバラバラに、ほかの分身は画面外に吹き飛びます！\nオフィスと分身は敗北から1分後に元に戻ります。次に呼べるのは対戦開始から4分後です。')) return;
    summoning = true;
    kaijuBtn.disabled = true;
    try {
      const r = await opts.startKaiju();
      if (typeof r?.kaiju === 'number') { kaijuAt = r.kaiju; if (typeof r.now === 'number') clockOffset = r.now - Date.now(); }
    } catch (e) {
      alert(e?.message || '怪獣を呼べませんでした');
    }
    summoning = false;
    invalidate();
  });
  container.append(toolbar, pad, roomName, roomBar, kaijuBtn, result, hint);

  function focusKomorebi(view) {
    closeProfile();
    jumpTo(view);
    invalidate();
  }
  function renderRoomButtons() {
    if (komorebi) {
      container.classList.add('komorebi-view');
      const nav = [];
      if (myDesk) nav.push(button('自席', '自分の席へ戻る', () =>
        focusKomorebi(komorebi.deskViewpoint(myDesk, camera.aspect)), 'office-room-btn mine'));
      for (const [key, label] of [['tree', '木の席'], ['plan', '全体'], ['work', '執務席'],
          ['window', '窓際'], ['booth', '個室'], ['cafe', 'カフェ']]) {
        nav.push(button(label, label + 'を見る', () => focusKomorebi(
          komorebi.officeViewpoint(key, camera.aspect)), 'office-room-btn'));
      }
      roomBar.replaceChildren(...nav);
      return;
    }
    roomBar.replaceChildren(...ROOMS.filter((r) => r.id !== room.id).map((r) =>
      button(r.button, r.label + 'へ移動', () => switchRoom(r.id), 'office-room-btn')));
    if (room === office) {
      windowBtn.disabled = false;
      roomBar.append(button('室内', '室内から天井と執務席を見る', () => {
        leaveWindow();
        leaveMeeting();
        closeProfile();
        instagram?.minimize();
        jumpTo({ position: new THREE.Vector3(-1.9, 8.65, -1.6), target: new THREE.Vector3(-18, 9.4, 14), fov: 72 });
        invalidate();
      }, 'office-room-btn'), windowBtn);
      if (opts.fetchTv) {
        meetingBtn.disabled = zoomTvBtn.disabled = false;
        roomBar.append(meetingBtn, zoomTvBtn);
      }
    }
  }

  let switching = false;
  async function switchRoom(id) {
    if (komorebi || switching || id === room.id) return;
    leaveMeeting();
    tv?.close();
    switching = true;
    roomBar.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      if (!rooms.has(id)) {
        const def = ROOMS.find((r) => r.id === id);
        roomName.textContent = def.label + '（読み込み中…）';
        rooms.set(id, buildRoom(def, await def.load()));
      }
      closeProfile();
      leaveWindow();
      // 名前ラベルは表示中の部屋の分しか更新されないので、離れる部屋のラベルは隠しておく
      room.scene.traverse((o) => { if (o.isCSS2DObject) o.element.style.display = 'none'; });
      room = rooms.get(id);
      beforeTask = null;
      instagram.update(room === office, true);
      framedAt = priorView = null;
      result.hidden = true;
      kaijuBtn.hidden = room !== office || !canKaiju;
      invalidate();
      fitRoom(room);
      jumpTo(homeView());
    } catch (e) {
      console.error(e);
      alert('部屋を表示できませんでした');
    } finally {
      roomName.textContent = room.label;
      switching = false;
      renderRoomButtons();
    }
  }
  renderRoomButtons();

  // 矢印キーでも移動（図にフォーカスがある時だけ。入力欄の操作を邪魔しない）
  container.tabIndex = 0;
  container.addEventListener('keydown', (e) => {
    if (e.target.closest('.ig-job')) return;
    if (e.key === 'Escape' && panelSeat != null) closeProfile();
    if (e.target.closest('.office-profile')) return;
    const k = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (k) { e.preventDefault(); pan(...k); }
    if (e.key === '+' || e.key === ';') zoom(0.7);
    if (e.key === '-') zoom(1.4);
  });

  // ダブルクリックした床の位置へ視点の中心を移す
  const raycaster = new THREE.Raycaster();
  renderer.domElement.addEventListener('dblclick', (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = raycaster.intersectObject(room.floor)[0];
    if (!hit) return;
    const move = hit.point.clone().setY(0).sub(controls.target);
    flyTo({ target: controls.target.clone().add(move), position: camera.position.clone().add(move).lerp(hit.point, 0.35) });
  });

  // ---- 業務履歴・プロフィール（オフィスのみ） ----
  const panel = el('div', 'office-profile');
  panel.hidden = true;
  container.append(panel);
  let panelSeat = null;
  let openPanel = null;
  function closeProfile() {
    openPanel?.dispose();
    openPanel = null;
    panel.replaceChildren();
    panel.hidden = true;
    panelSeat = null;
    for (const f of actors.values()) f.label.element.classList.remove('selected');
  }
  function openProfile(seatId) {
    const member = actors.get(seatId);
    if (!member || !member.root.visible || room !== office || switching) return;
    instagram?.minimize();
    leaveMeeting();
    leaveWindow();
    closeProfile();
    panelSeat = seatId;
    member.label.element.classList.add('selected');
    panel.hidden = false;
    openPanel = openOfficePanel(panel, member, opts, closeProfile, () => Date.now() + clockOffset,
      instagram?.reelFor, workCounts?.notify);
    if (member.exchanging || member.guest) return;
    if (komorebi) {
      jumpTo(komorebi.deskViewpoint(seats.get(seatId), camera.aspect));
      invalidate();
      return;
    }
    // 押した人に視点を寄せる
    const at = member.root.position;
    const off = camera.position.clone().sub(controls.target);
    const dist = Math.min(off.length(), office.span * 0.35);
    const target = at.clone().setY(0);
    if (opts.fetchWork && container.clientWidth > 650) {
      // 左側のカードの分だけ、分身が右寄りに見えるようにする。
      target.y = 0.9 * k;
      const shift = dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * panel.offsetWidth / container.clientHeight;
      target.addScaledVector(new THREE.Vector3(off.z, 0, -off.x).normalize(), -shift);
    }
    flyTo({ target, position: target.clone().add(off.setLength(dist)) });
  }

  // ---- 分身（オフィスの着席者） ----
  // 大きさは事務椅子に合わせる（座面＝床から約0.45m）
  const officeSeat = [...seats.values()].find((s) => s.type === 'chair') ?? [...seats.values()][0];
  const k = officeSeat.pos.y / 0.45;   // 1m あたりの大きさ
  if (!komorebi) office.cutaway = addHimejiCeiling(THREE, office.scene, officeModel, layoutData.tables, k);
  const windows = komorebi ? null : createWindowView(office.scene, officeModel, k, invalidate);
  const nav = komorebi ? null : new OfficeNav(layoutData, seatData, { unitsPerMeter: k });
  const laptops = createLaptops(officeModel, seats, k);
  const laptopGroup = new THREE.Group();
  office.scene.add(laptopGroup);
  const paperwork = createPaperwork(THREE, k, seats, laptopGroup);
  const cameraProps = new THREE.Group();
  office.scene.add(cameraProps);
  const photographer = createPhotographer(THREE, k, cameraProps);
  let collapse = null, scattered = null, closeUp = false;
  const kaiju = komorebi ? null : createKaiju({ scene: office.scene, k });
  const horde = komorebi ? null : createZombieHorde(THREE, k, office.scene, nav);
  // 交流中も業務・撮影の担当、PC、完了件数は自席に紐付く。訪問者は描画とプロフィールだけに加える。
  const figures = new Map(), actors = new Map();
  const exchange = opts.deskPhoto ? null : createExchange(komorebi ? 'komorebi' : 'himeji', nav, seats, k);
  const drinks = createDeskDrinks(THREE, k, seats, laptopGroup);
  const workCounts = watchWorkCounts(figures, opts.fetchWorkCounts, () => Date.now() + clockOffset, () => {
    drinks.update(figures);
    openPanel?.refreshCount();
    invalidate();
  });
  // 会議のカメラ移動は手元のデモに限定。実際の通知で閲覧者の視点を動かさない。
  const discussion = komorebi ? null : createDiscussion({
    model: officeModel, tvResults: () => tv?.results(),
    showMeeting: show => tv?.showMeeting(show),
    THREE, k, scene: office.scene, nav, figures, posesAt: now => nav.poses(now, seatedList, kaijuAt, zombie),
    camera(phase, center, place) {
      if (phase === 'restore') return restoreTaskView();
      if (room !== office || !result.hidden || beforeWindow || (phase !== 'out' && !beforeTask)) return;
      const previous = beforeTask ?? { target: controls.target.clone(), position: camera.position.clone() };
      const chat = phase === 'talk';
      const target = new THREE.Vector3(center.x, k * 0.92, -center.y);
      if (!chat) target.lerp(office.center, 0.45);
      const off = chat ? new THREE.Vector3(-1, place ? 3.95 : 1.1, 0.12) : new THREE.Vector3(-0.45, 1.45, 0.72);
      off.setLength(k * (chat ? (place ? 3.35 : 4.8) : 12.2) / Math.min(1, Math.max(0.4, camera.aspect)));
      const view = { target, position: target.clone().add(off) };
      if (reducedMotion.matches) jumpTo(view);
      else flyTo(view, 1100);
      beforeTask = previous;
    },
  });
  function restoreTaskView() {
    if (!beforeTask || beforeWindow || room !== office || !result.hidden) return;
    const previous = beforeTask;
    beforeTask = null;
    if (reducedMotion.matches) jumpTo(previous);
    else flyTo(previous);
  }
  const instagram = opts.deskPhoto ? null : createInstagramTask(container, figures, opts.instagram, (member, endTour = false) => {
    if (endTour) return restoreTaskView();
    closeProfile();
    if (!member || room !== office || !result.hidden || beforeWindow) return;
    // 連続して依頼した場合も、直近の依頼のタイマーだけが視点を戻す。
    const previous = beforeTask ? { ...beforeTask } : { target: controls.target.clone(), position: camera.position.clone() };
    const wide = container.clientWidth > 700;
    if (komorebi && !member.exchanging) {
      const view = komorebi.deskViewpoint(seats.get(member.deskId), camera.aspect);
      jumpTo(view);
      invalidate();
      beforeTask = previous;
      return;
    }
    const panelOpen = !container.querySelector('.ig-card').hidden;
    const distance = (wide ? 3.25 : panelOpen ? 5.45 : 4.5) * k;
    // A列の端には背の高い棚がある。隣の通路が見える側から机を見下ろす。
    const side = member.deskId === 4 ? -0.55 : wide ? 1.02 : 0.68;
    // ラウンジは正面に壁と相席のPCがあるので、横から小さな天板を映す。
    const lounge = seats.get(member.deskId)?.group === 'L';
    const off = lounge ? new THREE.Vector3(-1, 1.65, 0.45) : new THREE.Vector3(side, 1.15, 1);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), member.root.rotation.y);
    off.setLength(distance);
    // 担当の分身が左側の進捗カードに隠れないよう、少し右に映す。
    const target = member.root.position.clone().setY((wide || !panelOpen ? 0.94 : -0.13) * k);
    if (wide && panelOpen) {
      const right = new THREE.Vector3(off.z, 0, -off.x).normalize();
      target.addScaledVector(right, -Math.min(1.2, 620 / container.clientHeight) * k);
    } else if (!panelOpen) {
      target.addScaledVector(new THREE.Vector3(off.z, 0, -off.x).normalize(), -0.27 * k);
    }
    const view = { target, position: target.clone().add(off) };
    if (reducedMotion.matches) jumpTo(view);
    else flyTo(view);
    beforeTask = previous;
    if (!member.tourLine) setTimeout(() => { if (beforeTask === previous) restoreTaskView(); },
      member.remoteShot?.preview ? 12500 : 9000);
  }, member => photograph(member, capture), discussion, () => Date.now() + clockOffset);
  const people = new THREE.Group();    // 名前を描く時は、家具を含む部屋全体をたどらず分身だけをたどる
  office.scene.add(people);
  const avatars = createAvatarPool(THREE, k, office.scene, seats.size + 1);
  let magic = null, battleTime = null, won = false;
  const routine = komorebi ? null : createRoutine(figures, discussion);
  const guestTag = new CSS2DObject(el('div', 'grandpa-label', 'おじいちゃん'));
  guestTag.center.set(0.5, 1);
  guestTag.renderOrder = 1;
  const screenUp = new THREE.Vector3();
  let guestHead;
  const visitGrandpa = komorebi ? null : createGrandpaVisit(nav, async () => {
    const { loadGrandpa } = await import('/static/office-grandpa-model.js');
    const visitor = await loadGrandpa(THREE, k);
    // 分身や座席の名簿には入れず、手動で撮る公開用の写真からも外す。
    guestHead = visitor.head;
    cameraProps.add(visitor.root);
    return visitor;
  });
  office.scene.onBeforeRender = () => {
    avatars.sync(actors.values(), scattered?.root);
    magic?.(figures, battleTime, won, camera);
  };

  // 通常のカメラや画面の大きさを変えず、分身の現在の視線で3D部分だけを1枚撮る。
  async function capture(member, shot = null) {
    const size = 1080;
    const lens = new THREE.PerspectiveCamera(shot?.fov ?? 73, 1, 0.025 * k, camera.far);
    function aim() {
      if (!running || switching || room !== office || !result.hidden || renderer.getContext().isContextLost() ||
          !member || ![...figures.values()].includes(member) || !member.root.visible ||
          member.lids.visible || member.anger.visible || member.battling) {
        throw new Error('今はこの分身の視点で撮影できません。');
      }
      if (shot) {
        lens.position.copy(shot.position);
        lens.lookAt(shot.target);
        return;
      }
      const forward = member.eyes.getWorldDirection(new THREE.Vector3());
      member.eyes.getWorldPosition(lens.position);
      // レンは頭のボーンの目元、それ以外は胴の中心から瞳のある手前へ。
      if (!member.sync) lens.position.addScaledVector(forward, 0.215 * k);
      forward.y -= 0.16;
      lens.lookAt(forward.add(lens.position));
    }
    aim();
    await windows?.prepare(lens);
    aim(); // 窓の読み込み中に移動した場合も撮影時点の視線を使う。
    const target = new THREE.WebGLRenderTarget(size, size, {
      colorSpace: THREE.SRGBColorSpace, samples: Math.min(4, renderer.capabilities.maxSamples),
    });
    const previous = renderer.getRenderTarget(), propsVisible = cameraProps.visible;
    // 社内の運用実績が公開写真に写り込まないよう、撮影中だけ表示面を外す。
    const tvVisible = tv?.screen.visible;
    const pixels = new Uint8Array(size * size * 4);
    try {
      // GPUの読み出しを待つ前に本人と窓景を戻す。名前・吹き出し・操作UIは描かない。
      try {
        member.root.visible = false;
        if (tv) tv.screen.visible = false;
        cameraProps.visible = false;
        windows?.update(lens);
        office.cutaway(lens);
        renderer.setRenderTarget(target);
        renderer.shadowMap.needsUpdate = true;
        renderer.render(office.scene, lens);
      } finally {
        member.root.visible = true;
        if (tv) tv.screen.visible = tvVisible;
        cameraProps.visible = propsVisible;
        renderer.setRenderTarget(previous);
        windows?.update(camera);
        office.cutaway(camera);
        avatars.sync(actors.values(), scattered?.root);
        invalidate();
      }
      await renderer.readRenderTargetPixelsAsync(target, 0, 0, size, size, pixels);
    } finally {
      target.dispose();
    }
    if (!pixels.some(Boolean)) throw new Error('撮影画像を取得できませんでした。');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    // WebGL は下から上へ並ぶ。全画素のコピーをもう1つ作らず、同じバッファで上下を入れ替える。
    const stride = size * 4;
    const row = new Uint8Array(stride);
    for (let y = 0; y < Math.floor(size / 2); y++) {
      const top = y * stride, bottom = (size - 1 - y) * stride;
      row.set(pixels.subarray(top, top + stride));
      pixels.copyWithin(top, bottom, bottom + stride);
      pixels.set(row, bottom);
    }
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), size, size), 0, 0);
    try {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.93));
      if (!blob?.size || blob.type !== 'image/jpeg') throw new Error('JPEGに変換できませんでした。');
      return blob;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  const shout = new CSS2DObject(el('div', 'monster-line', 'やられた〜！'));
  shout.visible = false;
  shout.position.set(KAIJU.X + 26, 31, -KAIJU.Y + 5);
  people.add(shout);
  let seatedList = [];                 // 着席中の席 [{id, since}]
  let warmed = false;                  // 道の先読みが終わったか
  let clockOffset = 0;                 // サーバーの時刻 − この端末の時刻（全端末で同じ動きにするため）
  let kaijuAt = null;                  // 怪獣ボタンが押された時刻（サーバーの時刻）。暴れていなければ null
  // ゾンビ襲来 { at: 開始時刻（サーバーの時刻）, roster: 気づいた時の名簿 }。なければ null。
  // 襲来中は会議・相談を止めて名簿が変わるので、きっかけの喧嘩が消えないよう、気づいた時のものを終わるまで使う。
  let zombie = null;
  let canKaiju = false;                // この人が怪獣ボタンを押せるか

  const STAND_HIP = 0.93 * k;                    // 立った時の腰の高さ
  const THIGH = 0.42 * k, SHIN = 0.46 * k;
  const CHAIR_HIP = officeSeat.pos.y + 0.07 * k;  // 事務椅子に座った時の腰の高さ

  /**
   * 座った時の、腰の高さと、太もも・膝の角度。事務椅子と同じ高さなら、太ももを水平・すねを垂直にする。
   * ソファのように座面が低い席は、足を前の床につくように、2本の骨の長さから角度を計算する（膝が腰より上がる）。
   */
  function sitPose(seat) {
    const hip = seat.pos.y + 0.07 * k;
    if (Math.abs(hip - CHAIR_HIP) < 0.1 * k) return { hip, thigh: Math.PI / 2, knee: Math.PI / 2 };
    const reach = 0.62 * k;                        // 腰から足先までの前への距離
    const D = Math.hypot(reach, hip);
    const cosKnee = (THIGH * THIGH + SHIN * SHIN - D * D) / (2 * THIGH * SHIN);
    const knee = Math.PI - Math.acos(Math.max(-1, Math.min(1, cosKnee)));
    const beta = Math.acos(Math.max(-1, Math.min(1, (THIGH * THIGH + D * D - SHIN * SHIN) / (2 * THIGH * D))));
    return { hip, thigh: Math.atan2(reach, hip) + beta, knee };
  }
  const ease = (t) => t * t * (3 - 2 * t);

  /**
   * 分身（形とコスチュームは office-avatar.js）に、頭上の名前・吹き出し・喧嘩の演出を付けて、オフィスに置く
   */
  function makeAvatar(mine, seat, costume, character, crowned) {
    const sit = sitPose(seat);
    // 3Dモデルの分身は、読み込むまで代役（レンはスーツのぬくも、マリンは水着姿の玩具）で表示する
    const avatar = character === 'ren' ? avatars.make('suit', 'nukumo', crowned) : avatars.make(costume, character, crowned);
    const { root, pelvis, top } = avatar;

    // 頭上の名前（押すとプロフィール）。芽（コック帽）の上に出す
    const tag = el('button', 'person-label' + (mine ? ' mine' : ''));
    tag.type = 'button';
    const label = new CSS2DObject(tag);
    label.position.set(0, top * k, 0);
    pelvis.add(label);
    if (room !== office) tag.style.display = 'none';

    // 頭上の吹き出し（名前の上。クリックは通す）。外側は描画ライブラリが位置を決め、内側を名前の上に浮かせる
    const speechWrap = el('div', 'speech-wrap');
    // 遠目でも名札を王冠に重ねない。吹き出しも同じだけ上げる。
    if (crowned) tag.style.marginTop = speechWrap.style.marginTop = '-13px';
    const speech = el('div', 'speech');
    speechWrap.append(speech);
    const bubble = new CSS2DObject(speechWrap);
    bubble.position.copy(label.position);
    pelvis.add(bubble);
    if (room !== office) speechWrap.style.display = 'none';

    // 喧嘩の演出：頭の横の怒りマークと、2人の間の土煙（土煙は勝った方の前に1つだけ出す）
    const anger = new CSS2DObject(el('div', 'anger-mark'));
    anger.element.append(el('span', null, '💢'));
    // 向きを変えても画面上の同じ側に出す。頭の中央を基準にして、横のずれは CSS で付ける。
    anger.position.set(0, 0.72 * k, 0);
    anger.renderOrder = 1;
    anger.visible = false;
    pelvis.add(anger);
    const dustEl = el('div', 'fight-dust');
    for (let i = 0; i < 5; i++) dustEl.append(el('span'));
    dustEl.append(el('b', null, '★'), el('b', null, '★'));
    const dust = new CSS2DObject(dustEl);
    dust.position.set(0, 0.12 * k, 0.28 * k);                   // 正面（+z）の、つかみ合っている2人の足元（体は隠さない）
    dust.visible = false;
    root.add(dust);

    people.add(root);
    return { ...avatar, label, bubble, speech, anger, dust, said: null, mine, costume, character, crowned, yaw: null, sit };
  }

  // 3Dモデルの分身（レン・マリン）は、着席した時にだけモデルを読み込む。待っている間も名前と動きは代役で表示する。
  const makers = new Map();
  let loadingModels = false, retryModelsAt = 0;
  async function dressModels() {
    if (loadingModels || performance.now() < retryModelsAt) return;
    loadingModels = true;
    try {
      const model = await import('/static/office-ren.js');
      // 読み込み中に退席や着替えがあっても、今の分身だけを差し替える。
      const poses = komorebi ? null : opts.deskPhoto ? nav.sitting(seatedList) : nav.poses(Date.now() + clockOffset, seatedList, kaijuAt, zombie);
      for (const [id, f] of actors) {
        if (!isModelAvatar(f.character) || f.sync) continue;
        if (!makers.has(f.character)) {
          const character = f.character, template = await model.loadModel(character);
          makers.set(character, (crowned) => model.makeModel(THREE, k, character, template, crowned));
        }
        if (actors.get(id) !== f) continue;
        const avatar = makers.get(f.character)(f.crowned);
        people.remove(f.root);
        avatar.pelvis.add(f.label, f.bubble, f.anger);
        avatar.root.add(f.dust);
        if (f.ball) avatar.root.add(f.ball);
        Object.assign(f, avatar);
        people.add(f.root);
        if (f.guest) f.root.visible = false;
        else applyPose(f, f.deskPose ?? poses.get(id), 0);
        f.sync();
      }
      invalidate();
    } catch (err) {
      console.warn('3Dモデルの分身を読み込めなかったため、代役で表示します。', err);
      retryModelsAt = performance.now() + 15000;  // 次の座席更新で再試行する
    } finally {
      loadingModels = false;
    }
  }

  /** 話しているセリフに合わせて、吹き出しを出す・消す（変わった時だけ DOM を触る） */
  function applySpeech(f, id, nowMs, pose, murmur) {
    let key = null, text = '';
    // 喧嘩中：2人の吹き出しが重ならないよう、勝つ方 → 負ける方の順に言い合う（喧嘩ごとの番号 key と席IDから決めるので、全端末で同じ）
    const myTurn = pose?.state === 'fight' && (pose.role === 'win' ? pose.t >= 0.3 && pose.t < 2.3 : pose.t >= 2.3 && pose.t < FIGHT_PHASES.throw);
    const film = f.notice?.film && !f.tvMeeting && pose?.activity !== 'report';
    const shot = !film && f.remoteShot?.line;
    const job = film ? f.notice.text : f.consulting ? f.meetingLine : shot || f.notice?.text || f.tourLine || f.taskLine || f.routine?.line;
    if (pose?.line != null) {
      text = pose.line;
      if (text) key = 'exchange:' + text;
    } else if (murmur != null) {
      text = murmur;
      if (text) key = 'murmur:' + text;
    } else if (job && !pose?.kaiju && !pose?.zombie && pose?.state !== 'fight' && !pose?.hidden && !pose?.angry) {
      const thought = f.personality && job === f.routine?.line;
      key = (thought ? 'thought:' : film ? 'ig:film:' : shot ? 'ig:shot:' : 'ig:') + (f.notice?.tone || 'work') + ':' + job;
      text = job;
    } else if (myTurn) {
      const i = hash32(pose.key, id) % FIGHT_LINES.length;
      key = 'f' + i; text = FIGHT_LINES[i];
    } else if (pose?.kaiju && kaijuAt != null) {
      // 集合中と帰り道に掛け声を出す。対戦中は魔法や表情が見えるように空けておく。
      const sec = (nowMs - kaijuAt) / 1000, slot = Math.floor(sec / 4);
      if (pose.relieved) {
        if (hash32(slot, id, 5) % 3 === 0) { const i = hash32(kaijuAt % 1000003, id, 7) % RELIEF_LINES.length; key = 'r' + i; text = RELIEF_LINES[i]; }
      } else if (pose.state === 'walk' && sec - slot * 4 < 2.5 && hash32(slot, id, 9) % Math.ceil(figures.size / 3) === 0) {
        const i = hash32(kaijuAt % 1000003, id, slot) % KAIJU_LINES.length;
        key = 'k' + slot + ':' + i; text = KAIJU_LINES[i];
      }
    } else if (pose?.zombie && zombie) {
      // 襲来の直後は、きっかけの喧嘩をした2人が一言ずつ。逃げる間・隠れている間は少人数ずつ叫び、つかまった時と助かったあとにも一言
      const sec = (nowMs - zombie.at) / 1000, slot = Math.floor(sec / 3.5), seed = zombie.at % 1000003;
      const early = sec - slot * 3.5 < 2.3;
      const pick = (kind, lines, salt) => {
        const i = hash32(seed, id, salt) % lines.length;
        key = kind + i; text = lines[i];
      };
      const fighter = zombie.fighters?.indexOf(id) ?? -1;
      if (sec < 3.6 && fighter >= 0 && pose.state !== 'zdown') { key = 'zf' + fighter; text = FIGHTER_LINES[fighter % FIGHTER_LINES.length]; }
      else if (pose.state === 'zdown') { if (pose.t < 2.4 && !pose.rise) pick('zc', CAUGHT_LINES, 3); }
      else if (pose.relieved) { if (hash32(slot, id, 5) % 3 === 0) pick('zs', SAFE_LINES, 7); }
      else if (pose.panic || pose.alarm) {
        if (early && hash32(slot, id, 9) % Math.ceil(figures.size / 4) === 0) pick('zr' + slot + ':', ZOMBIE_LINES, slot);
      } else if (pose.state === 'cower' && !pose.rise && early && hash32(slot, id, 13) % 4 === 0) pick('zh' + slot + ':', HIDE_LINES, slot + 1);
    } else if (pose?.angry && (pose.rt ?? 0) < 3) {
      const i = hash32(pose.key ?? 0, id, 3) % ANGRY_LINES.length;
      key = 'a' + i; text = ANGRY_LINES[i];
    } else if (!f.consulting && (pose?.state === 'visit' || pose?.outing)) {
      text = visitLine(pose, f.personality);
      if (text) key = text;
    } else if (!f.consulting && !f.routine && pose?.state !== 'fight') {
      const line = speechAt(nowMs, id, LINES.length, f.personality?.social);
      if (line >= 0) {
        text = walkingLine(f.personality, line, LINES[line]);
        key = 'n' + text;
      }
    }
    if (key === f.said) return;
    f.said = key;
    const working = key?.startsWith('ig:') ?? false;
    const whisper = key?.startsWith('murmur:') ?? false;
    f.bubble.renderOrder = f.label.renderOrder = working ? (film ? 4 : shot ? 3 : 2) : whisper ? 1 : 0;
    f.speech.classList.toggle('exchange', !!key?.startsWith('exchange:'));
    f.speech.classList.toggle('from-guest', !!f.guest);
    f.speech.classList.toggle('murmur', whisper);
    f.speech.classList.toggle('thought', key?.startsWith('thought:') ?? false);
    f.speech.classList.toggle('working', working);
    f.speech.classList.toggle('reel', working && !!film);
    f.speech.classList.toggle('recording', working && !!film && f.notice.ongoing);
    f.speech.classList.toggle('photographing', working && !!shot);
    f.speech.classList.toggle('discussion', working && !film && !!f.consulting);
    f.speech.classList.toggle('reaction', working && (f.notice?.tone === 'heart' || text.includes('♥')));
    f.speech.classList.toggle('warning', working && f.notice?.tone === 'warn');
    f.label.element.classList.toggle('working', working);
    if (key) f.speech.textContent = text;
    f.speech.classList.toggle('on', !!key);
  }

  /** その時刻の姿（office-nav.js の poses の1人分）を、関節の角度に反映する */
  function applyPose(f, pose, dt) {
    f.battling = pose.state === 'battle';
    f.label.visible = true;
    // 姫路を俯瞰したときに、向かい合う2人の名札を左右に分ける。
    if (!komorebi) {
      const facing = pose.talking ? Math.sign(Math.sin(pose.yaw) * camera.matrixWorld.elements[0]) : 0;
      f.label.center.x = .5 + facing * .42;
    }
    // 外出中も座席・ノートPCは残す。名前と吹き出しは root と一緒に隠れる。
    f.root.visible = !pose.hidden && !(f.battling && scattered?.toys.has(pose.seatId));
    if (!f.root.visible) { f.yaw = null; return; }
    if (f.ball) f.ball.visible = false;
    f.eyes.visible = true;
    f.lids.visible = false;
    f.label.position.set(0, f.top * k, 0);
    f.bubble.position.copy(f.label.position);
    f.anger.visible = pose.state === 'fight' || !!pose.angry;
    f.dust.visible = pose.state === 'fight' && pose.role === 'win' && pose.t >= 0.4 && pose.t < FIGHT_PHASES.down + 0.3;
    f.pelvis.rotation.set(0, 0, 0);
    f.torso.rotation.x = 0;
    f.armL.rotation.z = f.armR.rotation.z = 0;
    if (pose.state === 'fight') { fightPose(f, pose, dt); return; }
    if (pose.state === 'cower' || pose.state === 'zdown') { victimPose(f, pose, dt); return; }
    const e = pose.state === 'sit' ? 0 : pose.state === 'standup' || pose.state === 'sitdown' ? ease(pose.t) : 1;
    const walking = pose.state === 'walk';
    const ph = pose.phase;
    f.root.position.set(pose.x, 0, -pose.y);
    // 向き：座っている時は席の向き、歩いている間は進行方向へなめらかに回る
    if (f.yaw == null || pose.state === 'sit' || pose.state === 'standup' || pose.state === 'sitdown') f.yaw = pose.yaw;
    else {
      let d = pose.yaw - f.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      f.yaw += Math.sign(d) * Math.min(Math.abs(d), 8 * dt);
    }
    f.root.rotation.y = f.yaw;
    f.pelvis.position.set(0, f.sit.hip + (STAND_HIP - f.sit.hip) * e + (walking ? 0.02 * k * Math.cos(2 * ph) : 0), 0);
    f.torso.position.z = -0.05 * k * (1 - e);
    const sw = walking ? Math.sin(ph) : 0;
    const bendL = walking ? 0.12 + 0.9 * Math.max(0, Math.cos(ph)) : 0;
    const bendR = walking ? 0.12 + 0.9 * Math.max(0, -Math.cos(ph)) : 0;
    f.L.thigh.rotation.x = -f.sit.thigh * (1 - e) - sw * 0.6;
    f.R.thigh.rotation.x = -f.sit.thigh * (1 - e) + sw * 0.6;
    f.L.thigh.position.z = f.R.thigh.position.z = 0.05 * k * (1 - e);
    f.L.knee.rotation.x = f.sit.knee * (1 - e) + bendL;
    f.R.knee.rotation.x = f.sit.knee * (1 - e) + bendR;
    const swing = pose.angry ? 0.95 : 0.5;            // 怒っている時は、腕を大きく振ってずんずん歩く
    f.armL.rotation.x = -0.6 * (1 - e) + sw * swing;
    f.armR.rotation.x = -0.6 * (1 - e) - sw * swing;
    if (pose.state === 'visit') {
      visitPose(f, pose, k);
      // 見本の俯瞰カメラでは名札をテーブルの奥側に寄せ、耳や手元に重ねない。
      if (pose.activity === 'telecube' && f.consulting && discussion.testing()) {
        const edge = Math.min(pose.t, pose.duration - pose.t);
        const lift = ease(THREE.MathUtils.clamp((edge - 1.7) / 0.8, 0, 1)) * 0.42 * k;
        f.label.position.x = f.bubble.position.x = Math.cos(f.yaw) * lift;
      }
      return;
    }
    if (pose.angry && walking) f.pelvis.rotation.x = 0.1;
    if (pose.panic && walking) {
      // ゾンビから逃げる：両腕を上げてばたばたさせ、前のめりに走る
      f.armL.rotation.x = -2.55 + sw * 0.5;
      f.armR.rotation.x = -2.55 - sw * 0.5;
      f.armL.rotation.z = -0.35;
      f.armR.rotation.z = 0.35;
      f.pelvis.rotation.x = 0.14;
    } else if (pose.alarm) {
      // ゾンビに気づいた瞬間：びくっとして両手を上げる
      f.armL.rotation.x = f.armR.rotation.x = -0.9;
      f.armL.rotation.z = -0.55;
      f.armR.rotation.z = 0.55;
    }
    if (pose.talking && !reducedMotion.matches) {
      // 訪問先では、話す側が手を添え、聞く側がうなずく。
      if (pose.line) {
        f.armR.rotation.x = -1.04 + .18 * Math.sin(pose.t * 4);
        f.armR.rotation.z = -.28;
        f.torso.rotation.x = .04;
      } else f.torso.rotation.x = .095 * Math.max(0, Math.sin(pose.t * 3.1));
    } else if (pose.listening != null) {
      f.torso.rotation.x = 0.06 + 0.12 * Math.max(0, Math.sin(pose.listening * 3.4));
      f.armL.rotation.x = f.armR.rotation.x = -1.15;
    } else if (f.typing && f.laptop?.visible && e < 1) typePose(f, 1 - e);
    if (f.battling) battlePose(f, pose, k, camera, reducedMotion.matches);
  }

  /**
   * 座っている間は、ノートパソコンで仕事をする：両手をキーボードに置いて、左右の指で交互に打つ。
   * 9秒のうち約2.5秒は手を止めて、少し身を乗り出して画面を読む（始まる時刻は人ごとにずらす）。w は座っている度合い（立ち上がる途中は 1→0）
   */
  function typePose(f, w) {
    const T = f.typing, t = (Date.now() + clockOffset) / 1000 + f.typeShift;
    const check = reducedMotion.matches ? 0 : f.routine?.read ?? 0;
    const reading = f.routine ? check > 0.1 : !f.taskLine && !f.tourLine && !f.notice && t % 9 > 6.5;
    const tapL = reading ? 0 : Math.max(0, Math.sin(t * 17)) * 0.07;
    const tapR = reading ? 0 : Math.max(0, Math.sin(t * 17 + 2.1)) * 0.07;
    const mix = (from, to) => from + (to - from) * w;
    f.armL.rotation.x = mix(f.armL.rotation.x, T.aL + tapL);
    f.armR.rotation.x = mix(f.armR.rotation.x, T.aR + tapR);
    f.armL.rotation.z = mix(f.armL.rotation.z, T.bL);
    f.armR.rotation.z = mix(f.armR.rotation.z, T.bR);
    f.torso.rotation.x = w * (reading ? 0.09 : 0.04);
    if (check) {
      f.pelvis.rotation.y = -0.17 * check;
      f.armR.rotation.x -= 0.14 * check;
      f.armR.rotation.z -= 0.12 * check;
      f.torso.rotation.x += 0.045 * check * (1 + Math.sin(t * 3));
    }
  }

  /**
   * 喧嘩（取っ組み合い）の姿勢。pose.t は喧嘩の経過秒（FIGHT_PHASES の区切り）、pose.role は win / lose。
   * 寄る → 両腕で相手の肩をつかみ、前かがみで踏ん張って揺れる → 投げ：負けた方は尻もち、勝った方は両腕を上げる → 負けた方が立ち上がる
   */
  function fightPose(f, pose, dt) {
    const P = FIGHT_PHASES, t = pose.t, lose = pose.role === 'lose';
    f.root.position.set(pose.x, 0, -pose.y);
    let d = pose.yaw - (f.yaw ?? pose.yaw);
    d = Math.atan2(Math.sin(d), Math.cos(d));
    f.yaw = (f.yaw ?? pose.yaw) + Math.sign(d) * Math.min(Math.abs(d), 10 * dt);
    f.root.rotation.y = f.yaw;
    // つかみ合い（g: 0→1）
    const g = t < P.throw ? ease(Math.min(1, t / P.grip)) : 1;
    let hip = STAND_HIP - 0.04 * k * g, lean = 0.3 * g, bend = 0.3 * g, armX = -1.35 * g, armZ = 0;
    let wobble = t < P.throw ? Math.sin(t * 11) * 0.07 * g : 0;
    let thigh = -lean - bend, knee = 2 * bend;
    if (t >= P.throw) {
      const r = ease(Math.min(1, (t - P.throw) / (P.down - P.throw)));   // 投げ（0→1）
      if (lose) {
        // 尻もち（p: 0→1→0。最後に立ち上がる）
        const p = t < P.getUp ? r : 1 - ease((t - P.getUp) / (FIGHT_S - P.getUp));
        lean = 0.3 * (1 - r) - 0.45 * p;
        hip = STAND_HIP - 0.04 * k * (1 - r) + (0.14 * k - STAND_HIP) * p;
        thigh = -lean - 0.3 * (1 - r) - 1.5 * p;
        knee = 0.6 * (1 - r) + 0.15 * p;
        armX = -1.35 * (1 - r) + 0.7 * p + (t >= P.down && t < P.getUp ? Math.sin(t * 14) * 0.35 : 0);   // 床で手をばたばた
        armZ = 0.3 * p;
      } else {
        // 勝った方：両腕を上げて胸を張り、最後に下ろす
        const up = t < P.getUp + 0.3 ? r : 1 - ease((t - P.getUp - 0.3) / (FIGHT_S - P.getUp - 0.3));
        lean = 0.3 * (1 - r) - 0.12 * up;
        hip = STAND_HIP - 0.04 * k * (1 - r);
        thigh = -lean - 0.3 * (1 - r);
        knee = 0.6 * (1 - r);
        armX = -1.35 * (1 - r) - 2.8 * up;
        armZ = 0.25 * up;
      }
      wobble = 0;
    }
    f.pelvis.position.set(0, hip, 0);
    f.pelvis.rotation.set(lean, 0, wobble);
    f.torso.position.z = 0;
    f.L.thigh.rotation.x = f.R.thigh.rotation.x = thigh;
    f.L.thigh.position.z = f.R.thigh.position.z = 0;
    f.L.knee.rotation.x = f.R.knee.rotation.x = knee;
    f.armL.rotation.x = f.armR.rotation.x = armX;
    f.armL.rotation.z = -armZ;
    f.armR.rotation.z = armZ;
  }

  // ゾンビ襲来の、逃げ場所での姿勢（腰の高さ・前への傾き・太もも・膝・腕を上げる角度・腕を内へ寄せる角度）
  const VICTIM = {
    stand: { hip: STAND_HIP, lean: 0, thigh: 0, knee: 0, armX: 0, armZ: 0 },
    cower: { hip: 0.44 * k, lean: 0.42, thigh: -1.77, knee: 2.25, armX: -3.1, armZ: 0.4 },   // しゃがんで頭を抱える
    down: { hip: 0.14 * k, lean: -0.62, thigh: -0.88, knee: 0.2, armX: 1.0, armZ: -0.35 },   // 尻もちをついて、のけぞる
  };
  const mixVictim = (a, b, w) => Object.fromEntries(Object.keys(a).map((key) => [key, a[key] + (b[key] - a[key]) * w]));

  /**
   * ゾンビ襲来の、逃げ場所での姿勢。cower：しゃがんで頭を抱えて震える。zdown：つかまって尻もちをつき、目を回す。
   * pose.t は、しゃがんでから・倒れてからの秒。pose.rise（0〜1）は、ゾンビが消えたあと立ち上がる途中。
   */
  function victimPose(f, pose, dt) {
    f.root.position.set(pose.x, 0, -pose.y);
    let d = pose.yaw - (f.yaw ?? pose.yaw);
    d = Math.atan2(Math.sin(d), Math.cos(d));
    f.yaw = (f.yaw ?? pose.yaw) + Math.sign(d) * Math.min(Math.abs(d), 8 * dt);
    f.root.rotation.y = f.yaw;
    const down = pose.state === 'zdown', rising = pose.rise > 0;
    let p = mixVictim(VICTIM.stand, VICTIM.cower, ease(Math.min(1, down ? 1 : pose.t / 0.35)));
    if (down) p = mixVictim(p, VICTIM.down, ease(Math.min(1, pose.t / 0.45)));
    p = mixVictim(p, VICTIM.stand, ease(Math.min(1, pose.rise)));
    // しゃがんでいる間は小刻みに震え、倒れている間は時々ぴくっと動く
    const shiver = !down && !rising ? Math.sin(pose.t * 47) * 0.035 : 0;
    const twitch = down && !rising && pose.t > 1 && pose.t % 2.7 < 0.3 ? Math.sin(pose.t * 55) * 0.18 : 0;
    f.pelvis.position.set(0, p.hip, 0);
    f.pelvis.rotation.set(p.lean, 0, shiver);
    f.torso.position.z = 0;
    f.L.thigh.rotation.x = f.R.thigh.rotation.x = p.thigh;
    f.L.thigh.position.z = f.R.thigh.position.z = 0;
    f.L.knee.rotation.x = f.R.knee.rotation.x = p.knee;
    f.armL.rotation.x = p.armX + twitch;
    f.armR.rotation.x = p.armX - twitch;
    f.armL.rotation.z = p.armZ;
    f.armR.rotation.z = -p.armZ;
    f.lids.visible = down && pose.rise < 0.5;
  }

  function removePerson(id) {
    const f = actors.get(id);
    if (!f) return;
    clearPrint(f);
    people.remove(f.root);
    f.laptop?.removeFromParent();   // 形と色は全員で共有しているので、捨てない
    f.label.element.remove();
    f.bubble.element.remove();
    f.anger.element.remove();
    f.dust.element.remove();
    f.dispose?.();  // レンは共有メッシュを外して、本人の骨格だけを解放する
    f.root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    actors.delete(id);
    figures.delete(id);
    if (panelSeat === id) closeProfile();
  }

  // 3Dモデルの分身は服を選べない（レンはスーツ、マリンは水着）。選んだ服が変わっても作り直さない
  const outfit = (s) => s.avatar === 'ren' ? 'suit' : isModelAvatar(s.avatar) ? 'none' : costumeOf(s.costume);

  function addActor(s, seat) {
    const id = s.id;
    const f = makeAvatar(s.state === 'mine', seat, outfit(s), avatarOf(s.avatar), s.crowned === true);
    f.since = s.since ?? 0;
    f.deskId = id;
    f.label.element.addEventListener('click', (e) => { e.stopPropagation(); openProfile(id); });
    f.label.element.addEventListener('pointerdown', (e) => e.stopPropagation());
    actors.set(id, f);
    return f;
  }

  let guest;
  function updateVisitor(frame, dt, now) {
    const s = frame?.guest;
    if (guest && (!s || guest.deskId !== s.id || guest.since !== (s.since ?? 0) || guest.costume !== outfit(s)
        || guest.character !== avatarOf(s.avatar) || guest.mine !== (s.state === 'mine'))) {
      removePerson(guest.deskId);
      guest = null;
    }
    if (!s) return;
    if (!guest) {
      guest = addActor(s, officeSeat);
      guest.guest = true;
      guest.label.element.classList.add('guest');
      if (isModelAvatar(guest.character)) dressModels();
    }
    if (guest.source !== s) {
      guest.source = s;
      guest.personality = personalityOf(s.mbti, s.mbtiVariant);
      const name = (guest.mine ? '自分：' : '') + (s.name || s.initial || '');
      guest.label.element.textContent = name + (komorebi ? '・姫路から' : '・こもれびから');
      guest.label.element.setAttribute('aria-label', name + 'のプロフィールを表示');
    }
    if (!frame.visitor || beforeMeeting) {
      guest.root.visible = false;
      guest.yaw = null;
      if (panelSeat === s.id) closeProfile();
      return;
    }
    applyPose(guest, frame.visitor, dt);
    applySpeech(guest, s.id, now, frame.visitor);
    guest.sync?.();
  }

  /** /api/seat-map の結果で、着席者の分身と名前を更新する（別の部屋を表示中でも更新しておく） */
  function update(data, receivedAt = Date.now(), allOffices = data) {
    exchange?.setRoster(allOffices);
    invalidate();
    if (typeof data?.now === 'number') clockOffset = data.now - receivedAt;
    if (komorebi) {
      const desk = seats.get(data.seats.find(s => s.state === 'mine')?.id) ?? null;
      if (myDesk !== desk) {
        myDesk = desk;
        renderRoomButtons();
        if (placed) focusKomorebi(homeView());
      }
    }
    if (!komorebi && data && 'kaiju' in data) kaijuAt = typeof data.kaiju === 'number' ? data.kaiju : null;
    if (!komorebi && data && 'canKaiju' in data) canKaiju = !!data.canKaiju;
    kaijuBtn.hidden = room !== office || !canKaiju;
    const now = new Map((data?.seats ?? []).filter((s) => s.state !== 'free').map((s) => [s.id, s]));
    seatedList = [...now.values()].map((s) => ({ id: s.id, since: s.since ?? 0, fixed: s.crowned === true }));
    for (const id of [...figures.keys()]) {
      // 分身や服が変わった場合も、ほかの席はそのままで本人だけ作り直す
      const s = now.get(id), f = figures.get(id);
      if (!s || f.since !== (s.since ?? 0) || f.mine !== (s.state === 'mine') || f.costume !== outfit(s) ||
          f.character !== avatarOf(s.avatar) || f.crowned !== (s.crowned === true)) removePerson(id);
    }
    let needsModel = false;
    for (const [id, s] of now) {
      if (!seats.has(id)) continue;
      if (!figures.has(id)) {
        const f = addActor(s, seats.get(id));
        // 席が決まったら、その席の机にノートパソコンを置く（立って歩いている間も、机に置いたまま）
        f.laptop = laptops.make(id);
        if (f.laptop) laptopGroup.add(f.laptop);
        f.typing = laptops.arms(id, f.sit.hip);
        f.typeShift = (hash32(id, 11) % 900) / 100;
        figures.set(id, f);
        warmed = false;
        const seat = seats.get(id);
        const pose = { x: seat.x, y: seat.y, yaw: seat.rot, state: 'sit', t: 0, phase: 0 };
        if (komorebi) f.deskPose = pose;
        applyPose(f, pose, 0);
      }
      const person = figures.get(id);
      person.personality = personalityOf(s.mbti, s.mbtiVariant);
      if (isModelAvatar(person.character) && !person.sync) needsModel = true;
      const tag = person.label.element;
      const name = (s.state === 'mine' ? '自分：' : '') + (s.name || s.initial || '');
      if (tag.textContent !== name) {
        tag.textContent = name;
        tag.setAttribute('aria-label', (s.name || '着席者') + (opts.fetchWork ? 'の業務履歴とプロフィールを表示' : 'のプロフィールを表示'));
      }
    }
    openPanel?.refreshMbti();
    workCounts?.sync();
    instagram?.refreshRoster();
    if (needsModel) return dressModels();
  }

  // ---- 大きさの追従と描画 ----
  let inView = false, hasSize = false, running = false;
  let dirty = true, cameraMoving = false, nextFrame = 0, nextShadow = 0;
  function invalidate() {
    dirty = true;
    nextFrame = nextShadow = 0;
  }
  // 管理画面の別タブや画面外では GPU への命令も分身の計算も止める。
  // 再表示時の分身の位置は、停止中のフレームを追いかけずサーバー時刻から求め直す。
  function syncLoop() {
    const visible = hasSize && inView && !document.hidden;
    if (visible === running) return;
    running = visible;
    if (running) {
      invalidate();
      clock.start();
    }
    renderer.setAnimationLoop(running ? drawFrame : null);
  }
  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    hasSize = !!(w && h);
    syncLoop();
    if (!hasSize) return;
    // 分割で横幅が変わっても初期視点なら全体を収め直す。手動で動かした視点は維持する。
    const home = homeView();
    const atHome = !flight && camera.position.distanceToSquared(home.position) < 1e-6
      && controls.target.distanceToSquared(home.target) < 1e-6;
    camera.aspect = w / h;
    meetingLens();
    // 3Dの描画は両室の合計で約250万画素まで。名前は常に等倍。
    split = !!container.closest('.is-split');
    const pixels = split ? 1250000 : 2500000;
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(pixels / (w * h)));
    renderer.setDrawingBufferSize(w, h, ratio);
    labels.setSize(w, h);
    if (!placed || atHome) jumpTo(homeView());
    placed = true;
    if (priorView) jumpTo(closeUp ? scattered.view(camera.aspect) : battleView());
    invalidate();
  }
  fitRoom(office);
  if (opts.deskPhoto) {
    // 常駐版だけで構図を探す。通常の3D画面の読み込みや描画には影響させない。
    // レンの読込失敗時は代役で公開しない。氏名・プロフィール・操作UIは撮影に使わない。
    const { seatId, avatar, seats: roster } = opts.deskPhoto;
    await update({ seats: roster });
    const member = figures.get(seatId);
    if (!member || member.character !== avatar || figures.size !== roster.length ||
        [...figures.values()].some(f => isModelAvatar(f.character) && !f.sync)) throw new Error('撮影対象を確認できません。');
    running = true;
    const { composeOfficePhoto } = komorebi
      ? await import('/static/komorebi-photo.js') : await import('/static/office-photo-frame.js');
    const shot = composeOfficePhoto({ THREE, k, nav, seatedList, figures, applyPose, officeModel,
      laptopGroup, scene: office.scene, photo: opts.deskPhoto });
    return capture(member, shot);
  }
  jumpTo({ target: office.center.clone(), position: office.center.clone().add(new THREE.Vector3(0, office.span, -office.span)) });
  if (!komorebi) tv = createOfficeTv({
    THREE, model: officeModel, container, fetchTv: opts.fetchTv, invalidate, reducedMotion,
    onMeeting: record => discussion.receiveMeeting(record, Date.now() + clockOffset),
    beforeOpen() { closeProfile(); instagram.minimize(); },
    active: () => room === office && !switching && result.hidden,
  });
  onAvatarClick(THREE, renderer.domElement, camera, actors, [officeModel, laptopGroup], openProfile,
    () => room === office && !switching && result.hidden, tv);
  new ResizeObserver(resize).observe(container);
  new IntersectionObserver((entries) => {
    inView = entries.at(-1).isIntersecting;
    syncLoop();
  }).observe(container);
  document.addEventListener('visibilitychange', syncLoop);

  // 視点を操作している間は滑らかに、眺めている間は毎秒30枚。無人の静止画は描き直さない。
  controls.addEventListener('change', () => { cameraMoving = true; });
  function drawFrame(now) {
    const moving = flight || cameraMoving;
    const animate = room !== office || figures.size || kaijuAt != null;
    if (!dirty && !moving && !animate) return;
    if (!dirty && !moving && now + 1 < nextFrame) return;
    nextFrame = moving ? now : Math.max(nextFrame + 1000 / 30, now + 1000 / 60);
    const dt = Math.min(clock.getDelta(), 0.1);
    if (flight) {
      const t = Math.min(1, (performance.now() - flight.t0) / flight.ms);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      controls.target.lerpVectors(flight.fromT, flight.toT, e);
      camera.position.lerpVectors(flight.fromP, flight.toP, e);
      if (t === 1) flight = null;
    }
    room.mixers?.forEach((m) => m.update(dt));   // 部屋のアニメーション（yogibo部屋の走る人・踊る人）
    const nowMs = Date.now() + clockOffset;
    const shake = room === office ? updateOffice(dt, nowMs) : 0;
    // 瓦礫が静止してから復旧までは残り秒数が変わる時だけ描く。視点操作と席の更新には即座に応答する。
    if (!moving && room === office && collapse?.debris.parent && nowMs - kaijuAt >= KAIJU.RETURN_S * 1000) {
      nextFrame = now + 1000 - (nowMs - kaijuAt) % 1000;
    }
    cameraMoving = false;   // 慣性で動き続ける時は update 中に再度 change が届く
    // 室内から見上げる視点だけ水平より上を向ける。床の下まで回り込まない範囲に留める。
    controls.maxPolarAngle = controls.target.y > 0 && room === office
      ? Math.acos(THREE.MathUtils.clamp((.08 * k - controls.target.y) / camera.position.distanceTo(controls.target), -.87, 0))
      : Math.PI * .47;
    controls.update();
    // 光源は固定。影は視点を動かしても変わらないので、本体とは別の頻度で更新する。
    if (dirty || (animate && now >= nextShadow)) {
      renderer.shadowMap.needsUpdate = true;
      nextShadow = now + 1000 / 15 - 1;
    }
    dirty = false;
    // 登場・決着の瞬間だけ画面を揺らす（描く時だけずらして、すぐ戻す）
    const jolt = shake > 0 ? new THREE.Vector3(Math.sin(nowMs * 0.09), Math.sin(nowMs * 0.13), Math.cos(nowMs * 0.07)).multiplyScalar(shake * 0.25 * k) : null;
    if (jolt) camera.position.add(jolt);
    // 室内と俯瞰で壁の高さが切り替わったら、影もそのフレームで更新する。
    if (room === office && office.cutaway(camera)) renderer.shadowMap.needsUpdate = true;
    if (!komorebi && room === office) {
      windows.update(camera);
      if (beforeWindow && windows.failed && !switching && !roomName.classList.contains('load-error')) {
        roomName.textContent = '窓の景色を読み込めませんでした';
        roomName.classList.add('load-error');
      }
    }
    renderer.render(room.scene, camera);
    if (room === office && guestTag.parent) {
      // 描画時の頭の中心から、画面の上方向へ頭の半径ぶん離す。真上から見ても顔に重ならない。
      guestTag.position.set(0, 0.10, 0.025).applyMatrix4(guestHead.matrixWorld)
        .addScaledVector(screenUp.setFromMatrixColumn(camera.matrixWorld, 1), 0.16 * k);
    }
    if (room === office && (figures.size || shout.visible)) {
      if (komorebi) komorebi.arrangeLabels(camera, actors, labels.getSize());
      labels.render(people, camera);
    }
    if (jolt) camera.position.sub(jolt);
  }

  // 北の窓の外にいる怪獣と、メインフロアの全員を一緒に収める。
  function battleView() {
    const target = new THREE.Vector3(-6, 12, -21);
    const position = new THREE.Vector3(-0.36, 0.72, 1)
      .setLength(Math.max(119, 119 / camera.aspect)).add(target);
    return { target, position };
  }

  function showBattle(t, nowMs) {
    const elapsed = t == null || won ? -1 : t - KAIJU.IMPACT_S;
    const wrecked = elapsed >= 0 && elapsed < KAIJU.RESTORE_S;
    // オフィスの表示だけを切り替える。再読み込み・別室からの復帰時も開始時刻から再現する。
    if (wrecked) {
      collapse ??= createCollapse(officeModel, office.floor, k);
      if (!collapse.debris.parent) office.scene.add(collapse.debris);
      collapse.update(elapsed, reducedMotion.matches);
      if (!scattered) {
        scattered = createScatter(avatars, k, collapse.floorHeight);
        collapse.debris.add(scattered.root);
      }
      if (scattered.at !== kaijuAt) {
        scattered.start(kaijuAt, nav, seatedList, figures);
        closeUp = false;
      }
      scattered.update(elapsed, reducedMotion.matches, seatedList);
    } else if (collapse?.debris.parent) {
      scattered.clear();
      closeUp = false;
      collapse.restore();
      invalidate();
    }
    laptopGroup.visible = !wrecked;
    if (!result.hidden) { tv?.close(); leaveMeeting(); }
    const active = t != null && t >= 0 && t < KAIJU.RETURN_S;
    if (active && framedAt !== kaijuAt) {
      framedAt = kaijuAt;
      closeUp = false;
      const previous = beforeTask ?? { target: controls.target.clone(), position: camera.position.clone() };
      beforeTask = null;
      if (!panelSeat) {
        if (reducedMotion.matches) jumpTo(battleView());
        else flyTo(battleView(), 1100);
        priorView = previous;
      }
      magic ??= createStarMagic(office.scene, seats.size, k);
    }
    // 着地後は少し寄って見せる。手動で視点を変えた人のカメラは動かさない。
    if (active && wrecked && elapsed >= 2.2 && !closeUp && priorView && scattered.toys.size) {
      closeUp = true;
      const previous = priorView;
      const view = scattered.view(camera.aspect);
      if (reducedMotion.matches) jumpTo(view);
      else flyTo(view, 1450);
      priorView = previous;
    }
    // 窓際にいた場合は、窓のない瓦礫の中へ視点を戻さず、オフィスの復旧を待つ。
    if (!active && framedAt != null && !(wrecked && beforeWindow)) {
      framedAt = null;
      if (priorView) {
        if (reducedMotion.matches) jumpTo(priorView);
        else flyTo(priorView, 950);
        priorView = null;
      }
    }
    battleTime = active ? t : null;
    shout.visible = active && won && t >= KAIJU.IMPACT_S + 0.25 && t < KAIJU.HIDE_S - 1;
    if (!shout.visible && !figures.size && shout.element.isConnected) shout.element.remove();
    const show = active || wrecked;
    if (!show) {
      showZombies(nowMs);
      return;
    }
    if (result.hidden) result.hidden = false;
    const decided = t >= KAIJU.IMPACT_S;
    const caption = wrecked && elapsed >= KAIJU.LAUNCH_S
      ? `オフィス復旧まで あと${Math.ceil(KAIJU.RESTORE_S - elapsed)}秒`
      : decided ? (won ? 'みんなの勝利！' : 'モリザウルスの勝利！')
      : t < KAIJU.RISE_S ? 'モリザウルス出現！' : t < KAIJU.CHARGE_S ? '全員集合！'
      : t < KAIJU.CLASH_S ? '星の力をひとつに！' : 'みんなで押し返せ！';
    if (result.textContent !== caption) {
      result.setAttribute('role', wrecked && elapsed >= KAIJU.LAUNCH_S ? 'timer' : 'status');
      result.textContent = caption;
      result.dataset.state = decided ? (won ? 'win' : 'lose') : 'battle';
    }
  }

  /** ゾンビ襲来の案内（怪獣戦の案内が出ていない時だけ）。案内が出ている間は、会議・相談・Instagram の作業を止める */
  function showZombies(nowMs) {
    const sec = zombie ? (nowMs - zombie.at) / 1000 : -1;
    const show = sec >= 0 && sec < ZOMBIE.END_S;
    if (result.hidden === show) result.hidden = !show;
    if (!show) return;
    const counting = sec >= 4 && sec < ZOMBIE.GONE_S;
    const caption = sec < 4 ? '喧嘩の騒ぎでゾンビが目覚めた！'
      : counting ? `逃げろ！ ゾンビが消えるまで あと${Math.ceil(ZOMBIE.GONE_S - sec)}秒`
      : 'ゾンビが去った… 席に戻ろう';
    if (result.textContent !== caption) {
      result.setAttribute('role', counting ? 'timer' : 'status');
      result.textContent = caption;
      result.dataset.state = 'zombie';
    }
  }

  function updateOffice(dt, nowMs) {
    // 終わった襲来・怪獣戦で取りやめた襲来を忘れる（時計を合わせ直して開始前に戻った時も）
    if (zombie && (nowMs < zombie.at || nowMs >= nav.zombieUntil(zombie.at) || nav.zombieCancelled(zombie.at, kaijuAt))) zombie = null;
    let frame = exchange.frame(nowMs);
    // ゾンビ襲来の間は、新しい交流を始めない（気づいた時に別室との行き来の途中だった人と相手は、襲われずにそのまま続ける）
    if (zombie && frame?.localId !== zombie.away) frame = null;
    instagram.updateActivity(nowMs);
    updateVisitor(frame, dt, nowMs);
    if (komorebi) {
      for (const [id, f] of figures) {
        const pose = id === frame?.localId && frame.pose ? frame.pose : f.deskPose;
        f.exchanging = pose !== f.deskPose;
        applyPose(f, pose, dt);
        updateShot(f, performance.now(), pose);
        applySpeech(f, id, nowMs, pose);
      }
      updateWork(dt);
      return 0;
    }
    if (!warmed) warmed = nav.warmUp(3, figures.keys()) === 0;
    const kaijuSec = kaijuAt != null ? (nowMs - kaijuAt) / 1000 : null;
    won = kaijuAt != null && teamWins(kaijuAt);
    showBattle(kaijuSec, nowMs);
    const shake = kaiju.update(kaijuSec, won);
    const left = kaijuSec != null ? Math.ceil(KAIJU.COOLDOWN_S - kaijuSec) : 0;
    const invaded = zombie != null && nowMs - zombie.at < ZOMBIE.END_S * 1000;
    const busy = summoning || left > 0 || !figures.size || invaded;
    const label = left > 0 ? `次回まで ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '怪獣ボタン';
    if (kaijuBtn.textContent !== label) kaijuBtn.textContent = label;
    kaijuBtn.classList.toggle('busy', busy);
    if (kaijuBtn.disabled !== busy) kaijuBtn.disabled = busy;
    const team = routine.prepare(seatedList, nowMs, !result.hidden, instagram.canMeet() && !reducedMotion.matches, frame?.localId);
    const participants = discussion.participants(team, nowMs, !result.hidden);
    // 誰かの喧嘩（199回に1回）が終わった瞬間に襲来が始まる。案内が出ていない時に、画面に出ている喧嘩と同じ名簿で調べる
    if (!zombie && result.hidden && figures.size) {
      const at = nav.zombieAt(nowMs, participants, kaijuAt);
      if (at != null) {
        zombie = { at, roster: participants, away: frame?.pose ? frame.localId : null, fighters: nav.zombieFighters(at, participants) };
        showZombies(nowMs);
      }
    }
    const visit = visitGrandpa(nowMs, figures, kaijuAt, zombie != null);
    if (visit?.pose && !beforeMeeting) {
      if (!guestTag.parent) people.add(guestTag);
      guestTag.element.style.opacity = String(visit.pose.opacity);
    } else if (guestTag.parent) guestTag.removeFromParent();
    // 襲来中は、気づいた時に止めた会議や当番の分も含めて、出勤している全員が逃げる
    const zombieSec = zombie ? (nowMs - zombie.at) / 1000 : null;
    horde.update(zombie && zombieSec < ZOMBIE.GONE_S ? nav.zombiePlan(zombie.at, seatedList, zombie.roster, zombie.away) : null, zombieSec, dt);
    if (figures.size) {
      const poses = nav.poses(nowMs, zombie ? seatedList : participants, kaijuAt, zombie);
      discussion.apply(poses, nowMs);
      if (frame?.pose) poses.set(frame.localId, frame.pose);
      routine.apply(poses, nowMs, !result.hidden);
      const shotNow = performance.now();
      for (const [id, f] of figures) {
        const p = poses.get(id);
        f.exchanging = p?.line != null;
        if (p) applyPose(f, p, dt);
        if (!f.exchanging && (visit?.pose || f.yieldStep)) yieldToGrandpa(f, p, visit?.pose, nav, dt);
        // 壁の向こうにいる人の名前・セリフでテレビを覆わない。
        if (beforeMeeting && p && (p.x < -9.5 || p.x > 18.8 || p.y < 17 || p.y > 41)) {
          f.label.visible = false;
          f.bubble.visible = false;
        } else f.bubble.visible = true;
        updateShot(f, shotNow, p);
      }
      const whispers = grandpaReactions(visit, figures, poses, reducedMotion.matches);
      for (const [id, f] of figures) {
        applySpeech(f, id, nowMs, poses.get(id), whispers?.get(id));
      }
    }
    updateWork(dt);
    return reducedMotion.matches ? 0 : shake;
  }
  function updateWork(dt) {
    photographer.update(figures, dt, reducedMotion.matches);
    for (const f of figures.values()) {
      const editing = f.notice?.kind === 'REEL_CREATING' || f.notice?.kind === 'REEL_EDITING';
      if (f.editing !== editing) {
        laptops.editing(f.laptop, editing);
        f.editing = editing;
      }
      f.sync?.();
    }
    paperwork.update(figures, dt, reducedMotion.matches);
    instagram.update(true, !result.hidden);
  }
  controls.addEventListener('start', () => { flight = priorView = beforeTask = null; });

  return { update, openProfile, closeProfile, switchRoom, seatCount: seats.size, nav,
    refreshTv() { tv?.notify(); },
    refreshWorkCounts() { workCounts?.notify(); },
    clearReel() {
      instagram?.clearReel();
      openPanel?.refreshReel();
    },
    socialActivity(event) {
      if (!instagram) return;
      instagram.receive(event, Date.now() + clockOffset);
      workCounts?.notify(event);
      openPanel?.notify(event);
    } };
}

// ---- 部屋ごとの読み込み ----
async function loadHimeji() {
  const [gltf, seatData, layoutData] = await Promise.all([
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/static/office.glb'),
    fetch('/static/office-seats.json').then((r) => r.json()),
    fetch('/static/office-layout.json').then((r) => r.json()),
  ]);
  const officeModel = gltf.scene;
  paint(officeModel);
  // Blender の床（平面）の上面を高さ0にする。家具・壁は Blender の配置のまま（床からの高さもそのまま）
  officeModel.updateMatrixWorld(true);
  // 床は floor（Blender で色を付けてあれば mat_floor）という名前で書き出してある
  const officeFloor = officeModel.getObjectByName('floor') ?? officeModel.getObjectByName('mat_floor');
  officeFloor?.traverse((o) => { o.castShadow = false; });   // 床が自分に影を落として暗くならないように
  officeModel.position.y = -(officeFloor ? new THREE.Box3().setFromObject(officeFloor).max.y : seatData.seats[0]?.floor ?? 0);
  officeModel.updateMatrixWorld(true);
  const office = buildRoom(ROOMS[0], { model: officeModel, floorMesh: officeFloor });
  return { office, officeModel, seatData, layoutData };
}

/**
 * yogibo部屋：ランニングマシン（yogibo.glb）、その上で走る人（yogibo-runner.glb）、踊る人（yogibo-dancer.glb）
 * 走る人は Meshy_AI_Office_T_Pose_Running.glb をそのまま使う（形を減らさず、見た目を変えない圧縮だけ）。
 * 置き場所は yogibo.blend と同じ（yogibo-room.json。tools/export_yogibo.py が書き出す）。
 */
async function loadYogibo() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [room, runner, dancer, place] = await Promise.all([
    loader.loadAsync('/static/yogibo.glb'),
    loader.loadAsync('/static/yogibo-runner.glb'),
    loader.loadAsync('/static/yogibo-dancer.glb'),
    fetch('/static/yogibo-room.json').then((r) => r.json()),
  ]);
  const model = room.scene;
  paint(model);

  const person = runner.scene;
  person.position.fromArray(place.runner.position);
  person.rotation.y = place.runner.rotationY;
  person.traverse((o) => {
    if (!o.isMesh) return;
    o.material = new THREE.MeshStandardMaterial({ color: RUNNER_COLOR, roughness: 0.8, metalness: 0 });
    o.castShadow = true;
    o.frustumCulled = false;   // 走って形が変わっても消えないように
  });
  model.add(person);

  // 人とマシンの位置関係を保つため、部屋全体で1回だけ、ランニングマシンの底を床にそろえる
  model.updateMatrixWorld(true);
  const machine = model.getObjectByName('treadmill') ?? model;
  model.position.y -= new THREE.Box3().setFromObject(machine).min.y;

  const mixers = [new THREE.AnimationMixer(person)];
  for (const clip of runner.animations) mixers[0].clipAction(clip).play();   // くり返し再生

  // 踊る人（Thriller Part 4.fbx。形・動きはそのまま）。ダンスは約37秒かけて前へ約3m進みながら踊る動きで、
  // くり返す時に出発点へ戻る。ランニングマシンにぶつからないよう、マシンの斜め前から、手前（初期の視点側）へ進ませる。
  const dance = dancer.scene;
  dance.position.set(DANCER.x, 0, DANCER.z);
  dance.rotation.y = DANCER.yaw;
  dance.traverse((o) => {
    if (!o.isMesh) return;
    o.material = new THREE.MeshStandardMaterial({ color: RUNNER_COLOR, roughness: 0.8, metalness: 0 });
    o.castShadow = true;
    o.frustumCulled = false;
  });
  const dancerMixer = new THREE.AnimationMixer(dance);
  for (const clip of dancer.animations) dancerMixer.clipAction(clip).play();
  mixers.push(dancerMixer);
  // 足元が床（高さ0）になるよう、床にそろえたあとの部屋と同じ階層に置く
  const world = new THREE.Group();
  world.add(model, dance);

  // 小さい部屋なので見回せるよう少し広めの大きさとして扱い、視点の中心は床ではなく人の胸のあたりにする
  return { model: world, mixers, minSpan: 7, lookHeight: 0.9 };
}

/** モデルを部屋の Scene に入れ、光・床・グリッドを用意する */
let roomEnv = null;   // 映り込みの景色（createOfficeView で1回だけ作る）

function buildRoom(def, loaded) {
  const { model, mixers = null, minSpan = 0, lookHeight = 0, floorMesh = null } = loaded.isObject3D ? { model: loaded } : loaded;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf7f1e8);
  if (roomEnv) { scene.environment = roomEnv; scene.environmentIntensity = 0.35; }   // 背景はそのまま、金属の映り込みだけに使う
  scene.add(model);

  // 部屋の範囲（モデル自身の床は、壁の外まで広いので含めない）
  const bounds = new THREE.Box3();
  const floorParts = new Set();
  floorMesh?.traverse((o) => floorParts.add(o));
  model.traverse((o) => { if (o.isMesh && !floorParts.has(o)) bounds.expandByObject(o); });
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.z, minSpan);
  center.y = lookHeight;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8cbb8, roomEnv ? 1.1 : 1.6));   // 映り込みの景色も部屋を照らすので、その分だけ弱める
  const sun = new THREE.DirectionalLight(0xffffff, roomEnv ? 1.4 : 1.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.position.set(center.x + span * 0.3, span * 0.9, center.z + span * 0.4);
  sun.target.position.set(center.x, 0, center.z);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -span * 0.8;
  sc.right = sc.top = span * 0.8;
  sc.near = span * 0.01;
  sc.far = span * 3;
  scene.add(sun, sun.target);

  // モデルに床があれば、それを使う（ダブルクリックの位置の判定にも使う）。無ければ床とグリッドを敷く
  let floor = floorMesh;
  if (!floor) {
    floor = new THREE.Mesh(
      new THREE.PlaneGeometry(span * 1.6, span * 1.6),
      new THREE.MeshStandardMaterial({ color: 0xeee4d6, roughness: 1 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(center.x, 0, center.z);
    floor.receiveShadow = true;
    scene.add(floor);
    const grid = new THREE.GridHelper(span * 1.6, 32, 0xdccfbd, 0xe6dccd);
    grid.position.set(center.x, span * 0.0002, center.z);
    scene.add(grid);
  }

  return { id: def.id, label: def.label, scene, center, span, floor, mixers };
}

// 踊る人の出発点と向き（向きは進む方向。初期の視点側＝手前へ進む）。ダンスは約3m前へ進む
const DANCER = { x: 3.5, z: 3.0, yaw: Math.atan2(-0.49, -0.87) };

/** マテリアルのない家具に、名前の種類で色を塗る（名前が mat_ で始まるものは、Blender で付けた色のまま） */
function paint(model) {
  model.traverse((o) => {
    if (!o.isMesh) return;
    // 窓の屈折は全景をもう一度描く必要があるため、薄い半透明のガラスで表現する。
    if (o.material.transmission > 0) {
      o.material.transmission = 0;
      o.material.transparent = true;
      o.material.opacity = 0.1;
      o.material.depthWrite = false;
      o.material.forceSinglePass = true;
    }
    o.castShadow = true;
    o.receiveShadow = true;
    if (/^mat_/.test(o.name) || /^mat_/.test(o.parent?.name ?? '')) return;
    const kind = Object.keys(COLORS).find((k) => o.name.startsWith(k)) ?? 'wall';
    o.material = new THREE.MeshStandardMaterial({
      color: COLORS[kind], roughness: 0.75, metalness: kind === 'chair' || kind === 'treadmill' ? 0.15 : 0,
    });
    o.castShadow = true;
    o.receiveShadow = true;
  });
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}
