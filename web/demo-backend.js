// デモ版: サーバーがない環境（Vercelなど）で、サーバーの代わりにブラウザ内で処理する。
// 席・アカウント・お題は localStorage（同じブラウザの全タブで共有）、
// ログイン中のIDは sessionStorage（タブごと）に保存する。
// → 同じブラウザで別タブを開き、違うIDでログインすると複数人の席決めを試せる。
// URL・入力チェック・メッセージ・席の配置はサーバー版に合わせる。
window.demoBackend = (() => {
  const MSG = {
    'E-01': 'IDまたはパスワードが違います',
    'E-02': 'このIDは使われています',
    'E-03': '満席です',
    'E-05': '未入力の項目があります',
    'E-07': '文字数が多すぎます（名前は100文字、課題の項目は200文字まで）',
    'E-10': 'IDは半角英数字の4〜20文字で入力してください',
    'E-11': 'パスワードは8文字以上で入力してください',
    'E-12': 'コスチュームを一覧から選んでください',
    'E-13': 'キャラクターを一覧から選んでください',
    'E-14': 'MBTIを一覧から選んでください',
    'E-15': 'A・Tは一覧から選んでください',
    'E-16': 'キャラクターコードが違います',
    'E-17': '勤務場所を選び直してください',
    'E-18': '移動先が満席のため、変更を保存できませんでした。現在の席はそのままです。',
    'I-01': '管理者アカウントを追加しました',
    AUTH: 'ログインしてください',
  };

  // ---------- 席（office-seats.json と komorebi-layout.js に対応） ----------
  let himeji = [];
  const komorebi = Array.from({ length: 24 }, (_, i) => ({
    id: 101 + i, group: i < 8 ? 'tree' : i < 20 ? 'desk' : 'window',
  }));
  async function init() {
    const data = await (await fetch('/static/office-seats.json')).json();
    himeji = data.seats.filter((x) => !x.reserved).map((x) => ({ id: x.id, group: x.group }));
  }

  // ---------- データ保存 ----------
  const KEY = 'seat-demo-v4';

  function freshState() {
    const s = { accounts: {}, admins: ['admin'], seatings: {}, seatedAt: {}, topics: [], todayTopicId: null, nextTopicId: 1 };
    ['最近ハマっていること', '好きな食べ物', '週末にしたいこと', '子どもの頃の夢']
      .forEach((t) => s.topics.push({ id: s.nextTopicId++, text: t }));
    pickTopic(s);
    return s;
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch { /* 保存できない環境では毎回初期状態 */ }
    return freshState();
  }

  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 無視 */ }
  }

  const currentUser = () => { try { return sessionStorage.getItem('seat-demo-user'); } catch { return null; } };
  const setUser = (id) => {
    try { id ? sessionStorage.setItem('seat-demo-user', id) : sessionStorage.removeItem('seat-demo-user'); } catch { /* 無視 */ }
  };

  function pickTopic(s) {
    let ids = s.topics.map((t) => t.id);
    if (ids.length > 1) ids = ids.filter((id) => id !== s.todayTopicId);
    s.todayTopicId = ids.length ? ids[Math.floor(Math.random() * ids.length)] : null;
  }

  const isAdmin = (s, id) => s.admins.includes(id);
  const seatOf = (s, id) => Object.keys(s.seatings).find((k) => s.seatings[k] === id) ?? null;
  const account = (s, id) => (s.accounts[id] ??= { name: '', mbti: '', mbtiVariant: '', issue: '', effort: '', costume: 'none', avatar: 'nukumo' });
  // 選べるコスチュームとキャラクター（office-avatar.js・サーバー版の AccountService と同じ）
  const COSTUMES = ['none', 'suit', 'chef', 'ninja'];
  const AVATARS = ['nukumo', 'komugi', 'shizuku', 'momone', 'ren', 'marin'];
  // キャラクターコードを入れた時だけ選べるキャラクター（サーバー版は application.yml の app.avatars.marin-code。
  // デモ版はサーバーが無いので、ここに置く）
  const AVATAR_CODES = { marin: 'xxxxx' };
  const unlock = (code) => Object.keys(AVATAR_CODES).filter((id) => AVATAR_CODES[id] === String(code ?? '').trim());
  const costumeOf = (a) => (COSTUMES.includes(a.costume) ? a.costume : 'none');
  const avatarOf = (a) => (AVATARS.includes(a.avatar) ? a.avatar : 'nukumo');
  const officeOf = (a) => a.office === 'komorebi' ? 'komorebi' : 'himeji';
  const MBTI = /^[EI][SN][TF][JP]$/i;
  const MBTI_VARIANT = /^[AT]$/i;
  const mbtiOf = (a) => (typeof a.mbti === 'string' && MBTI.test(a.mbti) ? a.mbti.toUpperCase() : '');
  const mbtiVariantOf = (a) => (mbtiOf(a) && typeof a.mbtiVariant === 'string' && MBTI_VARIANT.test(a.mbtiVariant) ? a.mbtiVariant.toUpperCase() : '');

  function setMbti(a, f) {
    // 以前のフォームで送信されない項目は残す。4文字を解除したらA・Tも解除する。
    const mbti = f.mbti === undefined ? mbtiOf(a) : f.mbti.trim();
    if (mbti && !MBTI.test(mbti)) err('E-14');
    const variant = f.mbtiVariant?.trim() ?? (mbti ? mbtiVariantOf(a) : '');
    if (variant && (!mbti || !MBTI_VARIANT.test(variant))) err('E-15');
    a.mbti = mbti.toUpperCase();
    a.mbtiVariant = variant.toUpperCase();
  }

  const topicText = (s) => s.topics.find((t) => t.id === s.todayTopicId)?.text ?? null;
  const initialOf = (s, id) => [...(account(s, id).name || id)][0].toUpperCase();

  // 怪獣ボタン（サーバー版の KaijuService と同じ決まり。押せるアカウントと、押し直せるまでの時間）
  const KAIJU_IDS = ['xxxxx'];
  const KAIJU_ACTIVE_MS = 240000;
  const kaijuSince = (s) => (s.kaijuAt && Date.now() - s.kaijuAt < KAIJU_ACTIVE_MS ? s.kaijuAt : null);
  const canKaiju = (s, user) => KAIJU_IDS.includes(user) && !komorebi.some(seat => s.seatings[seat.id] === user);

  // 出勤・勤務場所の変更に共通。空席が見つかるまで現在の席を手放さない。
  function place(s, user, office, previous = null) {
    const seats = office === 'komorebi' ? komorebi : himeji;
    if (previous !== null && seats.some(seat => seat.id === Number(previous))) return true;
    const free = seats.filter(seat => !s.seatings[seat.id]);
    if (!free.length) return false;
    const tree = free.filter(seat => seat.group === 'tree');
    const choices = tree.length ? tree : free;
    const seatId = choices[Math.floor(Math.random() * choices.length)].id;
    s.seatedAt ??= {};
    if (previous !== null) {
      delete s.seatings[previous];
      delete s.seatedAt[previous];
    }
    s.seatings[seatId] = user;
    s.seatedAt[seatId] = Date.now();
    return true;
  }

  function seatMap(s, viewer, all = false) {
    return {
      seats: (all ? himeji.concat(komorebi) : himeji).map((seat) => {
        const who = s.seatings[seat.id];
        const state = !who ? 'free' : who === viewer ? 'mine' : 'taken';
        const o = { ...seat, state };
        if (who) {
          const a = account(s, who);
          o.name = a.name || who;
          o.initial = initialOf(s, who);
          o.since = (s.seatedAt ?? {})[seat.id] ?? 0;
          o.costume = costumeOf(a);
          o.avatar = avatarOf(a);
          o.mbti = mbtiOf(a);
          o.mbtiVariant = mbtiVariantOf(a);
        }
        return o;
      }),
      now: Date.now(),
      kaiju: kaijuSince(s),
      canKaiju: canKaiju(s, viewer),
    };
  }

  const adminData = (s) => ({ ...seatMap(s, null), canKaiju: KAIJU_IDS.includes(currentUser()), topics: s.topics, todayTopic: topicText(s) });

  /** list は [値, 必須か, 最大文字数] の配列。問題があればメッセージIDを返す。 */
  function validate(list) {
    for (const [v, required] of list) if (required && !v) return 'E-05';
    for (const [v, , max] of list) if ([...v].length > max) return 'E-07';
    return null;
  }

  /** 登録するアカウントの入力条件（サーバー版と同じ：IDは半角英数4〜20文字、パスワードは8文字以上） */
  function checkNewAccount(f) {
    if (!f.id || !f.password) err('E-05');
    if (!/^[A-Za-z0-9]{4,20}$/.test(f.id)) err('E-10');
    if (f.password.length < 8) err('E-11');
  }

  function err(code) { throw { error: code, message: MSG[code] }; }

  function homeOf(s, id) {
    if (!id) return '/';
    if (isAdmin(s, id)) return '/admin';
    return seatOf(s, id) !== null ? '/seat' : '/seat-change';
  }

  // ---------- サーバーの代わり ----------
  function handle(url, method, f = {}) {
    const s = load();
    const user = currentUser();
    const done = (result) => { save(s); return result; };

    if (method === 'GET' && url === '/ping') return { ok: true };
    if (method === 'POST' && url === '/login') {
      // テスト版: IDとパスワードが入っていれば誰でもログインできる（見た目だけ）
      if (!f.id || !f.password) err('E-01');
      account(s, f.id);
      setUser(f.id);
      return done({ redirect: homeOf(s, f.id) });
    }
    if (method === 'POST' && url === '/register') {
      checkNewAccount(f);
      if (s.accounts[f.id] || isAdmin(s, f.id)) err('E-02');
      account(s, f.id);
      return done({ redirect: '/' });
    }
    if (method === 'POST' && url === '/logout') { setUser(null); return { redirect: '/' }; }

    if (!user) { location.href = '/'; err('AUTH'); }

    if (url.startsWith('/admin/')) {
      if (!isAdmin(s, user)) err('AUTH');
      let m;
      if (method === 'GET' && url === '/admin/data') return adminData(s);
      if (method === 'POST' && url === '/admin/topics') {
        const bad = validate([[f.text ?? '', true, 100]]); if (bad) err(bad);
        s.topics.push({ id: s.nextTopicId++, text: f.text });
        return done(adminData(s));
      }
      if (method === 'PUT' && (m = url.match(/^\/admin\/topics\/(\d+)$/))) {
        const bad = validate([[f.text ?? '', true, 100]]); if (bad) err(bad);
        const t = s.topics.find((x) => x.id === Number(m[1]));
        if (t) t.text = f.text;
        return done(adminData(s));
      }
      if (method === 'POST' && url === '/admin/admins') {
        checkNewAccount(f);
        if (s.accounts[f.id] || isAdmin(s, f.id)) err('E-02');
        s.admins.push(f.id);
        return done({ message: MSG['I-01'] });
      }
      if (method === 'POST' && url === '/admin/daily-reset') {
        // テスト用: 午前0時の処理（強制帰社＋お題の選び直し）をその場で実行する
        s.seatings = {};
        s.seatedAt = {};
        pickTopic(s);
        return done(adminData(s));
      }
      throw { error: 'NOT_FOUND', message: '見つかりません' };
    }

    let m;
    if (method === 'GET' && url === '/me') {
      const a = account(s, user);
      return { id: user, admin: isAdmin(s, user), ...a, office: officeOf(a), mbti: mbtiOf(a), mbtiVariant: mbtiVariantOf(a),
        costume: costumeOf(a), avatar: avatarOf(a), seated: seatOf(s, user) !== null, topic: topicText(s) };
    }
    if (method === 'GET' && url === '/seat-map') return seatMap(s, user);
    if (method === 'GET' && url.startsWith('/seat-map?')) {
      return seatMap(s, user, new URLSearchParams(url.split('?')[1]).get('office') === 'all');
    }
    if (method === 'POST' && url === '/kaiju') {
      if (!canKaiju(s, user)) throw { error: 'KAIJU-FORBIDDEN', message: '怪獣ボタンを押せるのは、決められたアカウントだけです' };
      if (kaijuSince(s)) throw { error: 'KAIJU-ACTIVE', message: '前回の対戦開始から4分経つと、また怪獣を呼べます' };
      s.kaijuAt = Date.now();
      return done({ kaiju: s.kaijuAt, now: Date.now() });
    }
    if (method === 'GET' && (m = url.match(/^\/seats\/(\d+)\/person$/))) {
      const who = s.seatings[m[1]];
      if (!who) throw { error: 'EMPTY', message: 'この席は空いています' };
      const a = account(s, who);
      return { name: a.name, issue: a.issue ?? '', effort: a.effort ?? '' };
    }
    if (method === 'POST' && url === '/seat-change/assign') {
      const a = account(s, user);
      const name = f.name ?? a.name;
      const bad = validate([[name, true, 100]]); if (bad) err(bad);
      setMbti(a, f);
      a.name = name;
      if (seatOf(s, user) === null && !place(s, user, officeOf(a))) { save(s); err('E-03'); }
      return done({ redirect: '/seat' });
    }
    if (method === 'POST' && url === '/seat/leave') {
      const k = seatOf(s, user);
      if (k !== null) { delete s.seatings[k]; delete (s.seatedAt ??= {})[k]; }
      save(s);
      setUser(null);
      return { redirect: '/' };
    }
    if (method === 'POST' && url === '/account') {
      if (f.office !== undefined && !['himeji', 'komorebi'].includes(f.office)) err('E-17');
      // 課題の2項目は任意。保存した内容は、次に変更するまで残る（帰社・0時の処理でも消さない）
      const bad = validate([[f.name ?? '', true, 100], [f.issue ?? '', false, 200], [f.effort ?? '', false, 200]]); if (bad) err(bad);
      if (f.costume && !COSTUMES.includes(f.costume)) err('E-12');
      const avatar = (f.avatar ?? '').trim();
      if (avatar && !AVATARS.includes(avatar)) err('E-13');
      const a = account(s, user);
      // シークレットのキャラクターに替える時は、合うキャラクターコードが要る（すでにそのキャラなら要らない）
      if (avatar in AVATAR_CODES && avatarOf(a) !== avatar && !unlock(f.avatarCode).includes(avatar)) err('E-16');
      setMbti(a, f);
      Object.assign(a, { name: f.name, issue: f.issue ?? '', effort: f.effort ?? '' });
      if (f.office !== undefined) {
        const current = seatOf(s, user);
        // 失敗時は done を呼ばず、プロフィールと席の両方を変更前のまま残す。
        if (current !== null && !place(s, user, f.office, current)) err('E-18');
        a.office = f.office;
      }
      if (f.costume) a.costume = f.costume;
      if (avatar) a.avatar = avatar;
      return done({ redirect: '/seat' });
    }
    if (method === 'POST' && url === '/avatar-code') {
      const avatars = unlock(f.code);
      if (!avatars.length) err('E-16');
      return { avatars };
    }
    throw { error: 'NOT_FOUND', message: '見つかりません' };
  }

  // ---------- 画面ごとのアクセス制御（SeatApp.java の page() と同じ） ----------
  /** 権限のない画面なら移動して true を返す。 */
  function guard() {
    const path = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
    const s = load();
    const user = currentUser();
    const loggedIn = !!user && (isAdmin(s, user) || !!s.accounts[user]);
    const admin = loggedIn && isAdmin(s, user);
    const seated = loggedIn && seatOf(s, user) !== null;
    const allowed = {
      '/': !loggedIn, '/index': !loggedIn, '/register': !loggedIn,
      '/seat-change': loggedIn && !admin,
      '/seat': loggedIn && !admin && seated,
      '/office': loggedIn && !admin && seated,
      '/account': loggedIn && !admin,
      '/admin': admin,
    }[path];
    if (allowed !== false) return false;
    const to = loggedIn ? homeOf(s, user) : '/';
    if (to === path) return false;
    location.replace(to);
    return true;
  }

  /** デモ版であることを、案内文に出す。 */
  function decorate() {
    const register = location.pathname.startsWith('/register');
    const lines = register
      ? ['デモ版: 作成は見た目だけです。ログイン画面ではどのIDでも入れます。']
      : ['デモ版: IDとパスワードを入れれば誰でもログインできます。',
         'ID を admin にすると管理用画面に入れます。',
         'データはこのブラウザ内に保存されます。別のタブを開いて違うIDでログインすると、複数人の席決めを試せます。'];
    document.querySelectorAll('.test-hint').forEach((h) => {
      h.replaceChildren(...lines.flatMap((l, i) => (i ? [document.createElement('br'), l] : [l])));
    });
  }

  return { init, handle, guard, decorate };
})();
