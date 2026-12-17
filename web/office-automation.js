// 管理画面専用。サーバーが受け付けた最初の写真の担当を公開まで引き継ぐ。
export function setupAutomation({ box, figures, account, capture, available, showPost, actorOf, when, number, accepted, onWork }) {
  const tab = box.querySelector('.ig-auto-tab'), panel = box.querySelector('.ig-auto');
  panel.innerHTML = `
    <div class="ig-title"><b data-account></b><small>Instagram 実投稿</small></div>
    <p data-status role="status"></p>
    <div class="ig-auto-summary">
      <b data-progress></b>
      <p data-schedule hidden></p>
      <p data-next></p>
      <p data-photo class="ig-muted"></p>
    </div>
    <div class="ig-actions">
      <button type="button" data-verify>接続を確認</button>
      <button type="button" data-refresh>状況を更新</button>
    </div>
    <p data-verification class="ig-muted" role="status"></p>
    <p data-error class="ig-notice" role="alert" hidden></p>
    <h4 style="margin:16px 0 3px">Instagramの反応</h4>
    <p class="ig-muted">毎日 9:00・12:00・17:50 に計測（日本時間）</p>
    <div class="ig-auto-metrics" aria-live="polite">
      <div>最新投稿のいいね<strong data-likes>—</strong><span data-likes-time>未計測</span></div>
      <div>アカウント全体のフォロワー<strong data-followers>—</strong><span data-followers-time>未計測</span></div>
    </div>
    <h4 style="margin:16px 0 3px">公開履歴</h4>
    <div data-history></div>`;
  const get = key => panel.querySelector('[data-' + key + ']');
  let target, timer, speaking, lastCount;
  let checking = false, historyDue = true, historyRequest = 0;

  function silence() {
    if (!speaking) return;
    if (speaking.taskLine === speaking.automationLine) speaking.taskLine = '';
    speaking.automationLine = '';
    speaking = null;
  }

  function speak(member, message) {
    if (!member || !available() || member.taskLine) return;
    speaking = member;
    // taskLine は撮影テストでも使う。自動運用が担当している間のセリフを区別する。
    member.taskLine = member.automationLine = message;
  }

  async function takePhoto(id, member, avatar, photoOpenAt) {
    speak(member, '自動投稿用の写真を撮影中！');
    try {
      const jpeg = await capture(member);
      if (!available() || figures.get(id) !== member || !member.root.visible || member.character !== avatar) return;
      if (jpeg?.type !== 'image/jpeg') throw new Error('写真をJPEGに変換できませんでした');
      // 撮影中に受付枠が切り替わっても、新しい枠に前の写真を使わない。
      const info = { username: target.username, avatar, seatId: id };
      if (Number.isFinite(photoOpenAt)) info.photoOpenAt = photoOpenAt;
      await account.photo(info, jpeg);
      accepted?.(member, jpeg);
      get('status').textContent = '今回の写真を送信しました';
      get('photo').textContent = '';
    } finally {
      silence();
    }
  }

  function photoGuide(state) {
    if (!('photoOpenAt' in state)) {
      return '当日撮影のため、11:55〜12:13（日本時間）は座席配置図を前面に表示してください。';
    }
    if (!state.enabled || !Number.isFinite(state.photoOpenAt) || !Number.isFinite(state.photoCloseAt)) return '';
    const close = new Date(state.photoCloseAt).toLocaleTimeString('ja-JP', {
      timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit',
    });
    return '撮影受付　' + when(state.photoOpenAt) + '開始、' + close + '締切（日本時間）。受付中は座席配置図を前面に表示してください。';
  }

  async function updateStatus(state) {
    silence();
    const live = target.imageUrl.includes('{photo}');
    get('status').textContent = state.status;
    const continuous = state.limit === -1;
    get('progress').textContent = continuous
      ? '本日の公開済み ' + state.count + '件　運用期限なし'
      : '公開済み ' + state.count + '件' +
        (state.plannedCount ? ' / 全' + state.plannedCount + '件' : '') +
        (state.limit ? '　運用期間 ' + state.limit + '日間' : '');
    const schedule = get('schedule');
    schedule.hidden = !state.enabled || (!continuous && !state.plannedCount);
    schedule.textContent = schedule.hidden ? '' : (state.firstDayHours === '9-17'
      ? '初日 9:00〜17:00に毎時（9回）' + (continuous || state.limit > 1 ? '、2日目以降は正午' : '')
      : '毎日 正午') + '（日本時間）';
    get('next').textContent = state.nextAt ? '次回投稿　' + when(state.nextAt) : '';
    get('photo').textContent = live ? photoGuide(state) : '設定済みの画像を使います。';
    if (!state.enabled || !(state.running || live && state.awaitingPhoto)) return;
    onWork?.();
    const candidates = [...figures].filter(([id, f]) =>
      !f.crowned && (state.seatId == null || id === state.seatId) && (!state.avatar || f.character === state.avatar) &&
      f.root.visible && !f.battling && !f.lids?.visible && !f.anger?.visible && !f.taskLine && !f.tourLine &&
      (state.running || !f.consulting));
    const pair = state.awaitingPhoto ? candidates[Math.floor(Math.random() * candidates.length)] : candidates[0];
    if (!pair && !state.avatar) {
      get('status').textContent = '撮影できるメンバーが出勤するまで待機中です';
      return;
    }
    const actor = actorOf(state.avatar ?? pair[1].character);
    get('next').textContent += (state.nextAt ? '　' : '') + '担当　' + actor.name + (pair ? '　席 ' + pair[0] : '');
    if (state.awaitingPhoto && !pair) get('status').textContent = actor.name + 'が撮影できるまで待機中です';
    if (!pair || !available()) return;
    if (state.running) speak(pair[1], state.status);
    else await takePhoto(pair[0], pair[1], actor.id, state.photoOpenAt);
  }

  function metric(key, value, at, missing = '未計測') {
    const measured = Number.isFinite(value) && Number.isFinite(at);
    get(key).textContent = measured ? number(value) : '—';
    get(key + '-time').textContent = measured ? when(at) + ' 時点' : missing;
  }

  // 公開直後は定時計測がまだ前の投稿を指すことがある。新しい投稿に古い件数を載せない。
  function showHistory(posts, metrics) {
    const latest = posts[0]?.mediaId;
    const current = latest && latest === metrics?.mediaId;
    metric('likes', current ? metrics.likes : null, metrics?.likesMeasuredAt, latest ? '未計測' : '投稿なし');
    metric('followers', metrics?.followers, metrics?.followersMeasuredAt);
    const list = get('history');
    list.replaceChildren();
    if (!posts.length) list.textContent = 'まだ公開した投稿はありません。';
    for (const post of posts) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = actorOf(post.avatar).name + '　' + when(post.publishedAt) + '　›';
      const detail = document.createElement('p');
      detail.className = 'ig-muted';
      detail.textContent = 'リーチ ' + number(post.reach) + '　投稿経由のフォロー ' + number(post.follows);
      button.append(detail);
      button.onclick = () => showPost(post, posts);
      list.append(button);
    }
  }

  // 画面の更新時はDBに保存済みの値だけを読み直す。Instagramへの計測依頼は行わない。
  async function refreshMetrics() {
    historyDue = true;
    if (!target?.enabled || panel.hidden || box.querySelector('.ig-card').hidden || document.hidden) return;
    const request = ++historyRequest;
    try {
      const { posts, metrics } = await account.posts();
      if (request !== historyRequest) return;
      showHistory(posts, metrics);
      historyDue = false;
    } catch {
      if (request !== historyRequest) return;
      get('error').hidden = false;
      get('error').textContent = '計測結果と公開履歴を読み込めませんでした。';
    }
  }

  // 通常は次の撮影時間まで間隔を空け、受付中と投稿中だけ短い間隔で確認する。
  async function refresh(manual = true) {
    if (manual) historyDue = true;
    if (checking || (!manual && !box.isConnected)) return;
    clearTimeout(timer);
    checking = get('refresh').disabled = true;
    get('error').hidden = true;
    let delay = 30000;
    try {
      if (!target || manual) {
        const previous = target;
        target = await account.preview();
        if (previous?.username !== target.username) {
          historyRequest++;
          metric('likes');
          metric('followers');
          get('history').replaceChildren();
          get('verification').textContent = '';
        }
      }
      tab.hidden = !target.enabled;
      if (!target.enabled) {
        silence();
        for (const key of ['account', 'progress', 'schedule', 'next', 'photo']) get(key).textContent = '';
        get('schedule').hidden = true;
        get('status').textContent = 'Instagram未接続';
        delay = 0;
        return;
      }
      get('account').textContent = '@' + target.username;
      const state = await account.automation();
      if (lastCount !== state.count) historyDue = true;
      lastCount = state.count;
      await updateStatus(state);
      if (!state.enabled) delay = 0;
      else if (state.running) delay = 2500;
      else if (state.awaitingPhoto) delay = 8000;
      else if (state.nextAt) {
        const checkAt = state.photoOpenAt ?? (state.nextAt - 300000);
        delay = Math.max(15000, Math.min(900000, checkAt - Date.now()));
      }
      if (historyDue) await refreshMetrics();
    } catch (error) {
      silence();
      get('error').hidden = false;
      get('error').textContent = error.message || '運用状況を確認できませんでした。';
    } finally {
      checking = get('refresh').disabled = false;
      if (delay && !document.hidden) timer = setTimeout(() => refresh(false), delay);
    }
  }

  get('verify').onclick = async () => {
    get('verify').disabled = true;
    try {
      await account.verify({ username: target.username });
      get('verification').textContent = '投稿先のアカウントを確認しました。';
    } catch (error) {
      get('verification').textContent = error.message || '接続を確認できませんでした。';
    } finally {
      get('verify').disabled = false;
    }
  };
  get('refresh').onclick = () => refresh();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(timer);
      historyDue = true;
      silence();
    } else if (!target || target.enabled) refresh(false);
  });
  refresh();
  return { refresh, refreshMetrics };
}
