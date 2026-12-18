import { AVATARS } from '/static/office-avatar.js';
import { analyzePost, draftPost } from '/static/office-social-copy.js';
import { createOfficeActivity } from '/static/office-activity.js';
import { createOfficeTour, demoTeam, workerName } from '/static/office-tour.js';
import { receiveShot, showPrint, clearPrint } from '/static/office-shutter.js';
import { setupAutomation } from '/static/office-automation.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const actorOf = (code) => AVATARS.find((a) => a.id === code) ?? AVATARS[0];
const number = (n) => n == null ? '—' : n.toLocaleString('ja-JP');
const when = (ms) => new Date(ms).toLocaleString('ja-JP', {
  timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

function avatar(el, actor) {
  el.style.backgroundPositionX = (AVATARS.indexOf(actor) * 100 / (AVATARS.length - 1)) + '%';
}

const icon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M10 3l2.3 6.7L19 12l-6.7 2.3L10 21l-2.3-6.7L1 12l6.7-2.3zM20 1v6M17 4h6"/></svg>';
const layout = `
  <button type="button" class="ig-start">${icon}<span>AI社員</span></button>
  <section class="ig-card" hidden aria-label="AI社員の採用広報">
    <header>
      <b>${icon} AI社員</b>
      <span class="ig-mode">テスト・外部送信なし</span>
      <button class="ig-close" aria-label="AI社員を閉じる">×</button>
    </header>
    <div class="ig-tabs">
      <button class="ig-board-tab">撮影依頼</button>
      <button class="ig-feed-tab">撮影履歴 <span>0</span></button>
      <button class="ig-log-tab">活動</button>
      <button class="ig-auto-tab" hidden>自動運用</button>
    </div>
    <div class="ig-scroll">
      <p class="ig-alert" role="alert" hidden></p>
      <div class="ig-board">
        <ol class="ig-steps"><li>撮影</li><li>投稿文</li><li>模擬投稿</li><li>分析・改善</li></ol>
        <div class="ig-brief">
          <div class="ig-title">私の目線でオフィス紹介 <small>Instagram</small></div>
          <p class="ig-muted">出勤中のキャラが、今いる場所から撮影します。</p>
          <div class="ig-cast"></div>
          <label>撮影するキャラ<select class="ig-assignee"></select></label>
          <label>投稿のテーマ<input class="ig-topic" maxlength="80" type="text" value="バーチャルオフィス"></label>
          <p class="ig-hint ig-muted"></p>
          <button class="ig-primary ig-create">${icon} 撮影テストを開始</button>
          <div class="ig-demos">
            <button type="button" class="ig-shot-demo">撮影動作だけ見る <span>約12秒</span></button>
            <button class="ig-desk-demo">パネルなしで再生</button>
            <button class="ig-tour-start">7場面を詳しく見る</button>
          </div>
          <label>2人で投稿の反応を分析</label>
          <div class="ig-pair">
            <select class="ig-room" aria-label="分析する場所">
              <option value="1">テレキューブ・入口側</option>
              <option value="2">テレキューブ・窓側</option>
              <option value="0">会議室</option>
            </select>
            <button class="ig-consult">会議を再生</button>
          </div>
          <p class="ig-foot">写真と文章はこの画面だけに残ります。<br>Instagramには投稿されません。</p>
        </div>
        <div class="ig-work" hidden>
          <div class="ig-worker">
            <i class="ig-avatar" aria-hidden="true"></i>
            <div><small class="ig-role"></small><strong class="ig-name"></strong></div>
            <span class="ig-source"></span>
          </div>
          <p class="ig-line" role="status"></p>
          <p class="ig-credits ig-muted" hidden></p>
          <div class="ig-progress" hidden><span></span></div>
          <img class="ig-photo" alt="" hidden>
        </div>
      </div>
      <div class="ig-feed" hidden>
        <div class="ig-title">撮影履歴<button class="ig-text ig-new">＋ 新しく撮る</button></div>
        <p class="ig-muted">この画面でのテスト結果を最新20件まで表示します。</p>
        <div class="ig-post-list"></div>
      </div>
      <div class="ig-auto" hidden></div>
      <div class="ig-tour" hidden></div>
      <div class="ig-log" hidden>
        <div class="ig-title">Instagramの活動</div>
        <p class="ig-muted">この画面を開いてから届いた通知を表示しています。</p>
        <p class="ig-hours">集計時刻　9:00 ・ 12:00 ・ 17:50</p>
        <div class="ig-events" role="log" aria-live="polite">まだ通知はありません。</div>
      </div>
      <div class="ig-report" hidden>
        <div class="ig-actions">
          <a class="ig-save" download>写真を保存</a>
          <button class="ig-copy">投稿文をコピー</button>
          <button class="ig-again">もう一度撮る</button>
        </div>
        <p class="ig-result"></p>
        <div class="ig-title">投稿レポート</div>
        <p class="ig-data"></p>
        <div class="ig-stats"></div>
        <p class="ig-total ig-muted"></p>
        <div class="ig-suggestion">
          <b></b><p></p><strong>次の投稿に向けて</strong><p></p>
        </div>
      </div>
    </div>
  </section>`;

// テスト用の写真・原稿・サンプル値はこの画面のメモリだけに保持する。
export function createInstagramTask(container, figures, account, focus, capture, discussion, clock) {
  const box = document.createElement('div');
  box.className = 'ig-job';
  box.innerHTML = layout;
  container.append(box);
  const $ = (key) => box.querySelector('.ig-' + key);
  if (!discussion) {
    $('pair').previousElementSibling.remove();
    $('pair').hidden = true;
  }
  const drawer = $('card'), select = $('assignee'), photo = $('photo');
  const history = [];
  let busy = false, battle = false, tab = 'board', selected = null, sequence = 0;
  let automation;
  const tour = createOfficeTour($('tour'), capture, focus);
  const activity = createOfficeActivity(AVATARS, ({ actor, text, tone, at, kind, seatId }) => {
    appendEvent(actor, text, tone, at, false, seatId);
    if (kind === 'MEASURED' || kind === 'PUBLISHED') automation?.refreshMetrics();
  });

  function appendEvent(actor, text, tone, at, demo, seatId) {
    const list = $('events');
    if (!list.children.length) list.replaceChildren();
    const entry = document.createElement('div');
    entry.className = 'ig-event ' + tone;
    entry.innerHTML = '<i class="ig-avatar"></i><div><small></small><strong></strong></div>';
    avatar(entry.firstChild, actor);
    entry.querySelector('small').textContent = workerName(actor, seatId) + '　' + when(at) + (demo ? '　テスト' : '　Instagram');
    entry.querySelector('strong').textContent = text;
    list.prepend(entry);
    if (list.children.length > 30) list.lastChild.remove();
    if (!demo && (drawer.hidden || tab !== 'log')) {
      $('log-tab').classList.add('unread');
      $('start').classList.add('unread');
    }
  }

  function notice(message = '') {
    $('alert').textContent = message;
    $('alert').hidden = !message;
  }

  function show(view) {
    if (tab === 'tour' && view !== tab) tour.stop();
    tab = view;
    for (const name of ['board', 'feed', 'auto', 'log']) {
      $(name).hidden = name !== view;
      $(name + '-tab').setAttribute('aria-pressed', String(name === view));
    }
    $('tour').hidden = view !== 'tour';
    if (view === 'log') {
      $('log-tab').classList.remove('unread');
      $('start').classList.remove('unread');
    }
    $('report').hidden = view !== 'board' || !selected;
    const live = view === 'auto' || (view === 'board' && selected && !selected.image);
    $('mode').textContent = view === 'log' ? '活動履歴' : live ? 'Instagram・実運用' : 'テスト・外部送信なし';
    $('mode').classList.toggle('live', !!live);
    $('scroll').scrollTop = 0;
    notice();
  }

  function stage(idx, line = '') {
    $('brief').hidden = idx !== -1;
    $('work').hidden = idx === -1;
    $('progress').hidden = idx === -1 || idx === 4;
    $('line').textContent = line;
    $('credits').hidden = true;
    [...$('steps').children].forEach((step, i) => {
      step.classList.toggle('active', i === idx);
      step.classList.toggle('done', i < idx);
    });
  }
  function minimize() {
    if (tab === 'tour') reset();
    drawer.hidden = true;
    $('start').hidden = false;
  }
  $('close').onclick = () => { minimize(); $('start').focus({ preventScroll: true }); };
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !drawer.hidden) { e.stopPropagation(); $('close').click(); }
  });
  $('start').onclick = () => {
    if (discussion?.testing()) { discussion.finish(); return; }
    for (const member of figures.values()) if (member.remoteShot?.preview) member.remoteShot = null;
    stopRoutine();
    focus(null);
    $('start').hidden = true;
    drawer.hidden = false;
    refreshRoster();
    if (tab === 'auto') automation?.refresh();
  };
  $('board-tab').onclick = () => {
    if (!busy) reset();
    else show('board');
  };
  $('feed-tab').onclick = () => show('feed');
  $('log-tab').onclick = () => show('log');
  $('auto-tab').onclick = () => { show('auto'); automation?.refresh(); };
  function preview(deskOnly) {
    const available = roster().filter(ready);
    const person = available[Math.floor(Math.random() * available.length)];
    if (!person) { notice('出勤中で撮影できるキャラを選んでください。'); return; }
    show('tour');
    if (deskOnly) {
      drawer.hidden = true;
      $('start').hidden = false;
    }
    tour.start(demoTeam(person, allMembers().filter(ready)), reset, deskOnly);
  }
  $('tour-start').onclick = () => preview(false);
  $('desk-demo').onclick = () => preview(true);
  // 実投稿の時刻を待たず、同じカメラ動作を一人だけで確認できる。画像の生成や通知は行わない。
  $('shot-demo').onclick = () => {
    const candidates = roster().filter(p => ready(p) && !p.member.notice && !p.member.remoteShot &&
      p.member.shotTime == null && !p.member.taskLine && !p.member.tourLine);
    const seated = candidates.filter(p => p.member.routine);
    const pool = seated.length ? seated : candidates;
    const person = pool[Math.floor(Math.random() * pool.length)];
    if (!person) { notice('撮影できるメンバーを選ぶか、今の作業が終わるまでお待ちください。'); return; }
    minimize();
    person.member.remoteShot = { preview: true, ready: true, expires: performance.now() + 13000 };
    focus(person.member);
  };
  $('consult').onclick = () => {
    const pool = allMembers().filter(ready);
    const candidates = select.value && select.value !== 'random' ? pool.filter(p => p.key === select.value) : pool;
    const lead = candidates[Math.floor(Math.random() * candidates.length)];
    const rest = pool.filter(p => p !== lead);
    if (discussion.active()) { notice('今の打ち合わせが終わってからお試しください。'); return; }
    if (!lead || !rest.length) { notice('相談できるメンバーが2人必要です。'); return; }
    const second = rest[Math.floor(Math.random() * rest.length)];
    const place = Number($('room').value);
    const started = discussion.startDemo([lead.id, second.id], place, clock(), () => {
      $('start').querySelector('span').textContent = 'AI社員';
    });
    if (!started) { notice('2人が移動できる場所で、もう一度お試しください。'); return; }
    appendEvent(lead.actor, workerName(second.actor, second.id) + 'と' + $('room').selectedOptions[0].text + 'で分析',
      'work', Date.now(), true, lead.id);
    minimize();
    $('start').querySelector('span').textContent = '会議を終了';
  };

  function allMembers() {
    return [...figures].map(([id, member]) => ({
      member, id, actor: actorOf(member.character), key: id + ':' + member.since,
    }));
  }

  function roster() {
    const members = allMembers();
    if (select.value === 'random') return members;
    if (select.value) return members.filter((p) => p.key === select.value);
    return AVATARS.map((a) => members.find((p) => p.actor === a && ready(p)) ??
      members.find((p) => p.actor === a)).filter(Boolean);
  }

  function seated({ id, member }) {
    return figures.get(id) === member;
  }
  function ready(person) {
    const { member } = person;
    return !battle && !box.hidden && seated(person) && member.root.visible &&
      !member.exchanging && !member.consulting && !member.battling && !member.anger.visible && member.eyes.visible;
  }

  function cast() {
    const lineup = roster().filter((p, i, all) => all.findIndex(other => other.actor === p.actor) === i);
    $('cast').replaceChildren(...lineup.map(({actor}) => {
      const item = document.createElement('div');
      item.innerHTML = '<i class="ig-avatar"></i>';
      avatar(item.firstChild, actor);
      item.append(actor.name);
      return item;
    }));
    $('hint').textContent = !lineup.length ? 'メンバーが出勤すると撮影できます。' :
      select.value === 'random' ? '撮影者を1人選び、原稿・投稿・分析は出勤中の仲間と分担します。' :
      lineup.length + '人の目線で各1枚。名前や吹き出しは写りません。';
    $('create').disabled = !lineup.length || busy;
    $('shot-demo').disabled = $('desk-demo').disabled = $('tour-start').disabled = !lineup.length || busy;
    $('consult').disabled = figures.size < 2 || busy;
  }
  function refreshRoster() {
    if (!tour.members().every(seated)) {
      reset();
      notice('担当が席を離れたため、見本を終了しました。');
      return;
    }
    const old = select.options.length ? select.value : 'random';
    select.replaceChildren(new Option('おまかせ（ランダムに1人）', 'random'), new Option('全員（キャラごとに1人）', ''));
    for (const [id, f] of figures) {
      select.add(new Option(actorOf(f.character).name + '　席 ' + id, id + ':' + f.since));
    }
    if ([...select.options].some((o) => o.value === old)) select.value = old;
    cast();
  }
  select.onchange = cast;

  function reset() {
    selected = null;
    $('steps').hidden = false;
    photo.hidden = true;
    photo.removeAttribute('src');
    stage(-1);
    show('board');
    refreshRoster();
  }
  $('new').onclick = $('again').onclick = reset;
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('result').textContent);
      $('copy').textContent = 'コピー済み';
    } catch {
      const range = document.createRange();
      range.selectNodeContents($('result'));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      notice('投稿文を選択しました。端末のコピー操作で保存してください。');
    }
  };

  function feed() {
    $('feed-tab').querySelector('span').textContent = history.length;
    const list = $('post-list');
    list.replaceChildren();
    if (!history.length) list.textContent = '撮影した写真と投稿文がここに届きます。';
    for (const post of history) {
      const button = document.createElement('button');
      button.innerHTML = '<img alt=""><div><b></b><p></p><small></small></div><span>›</span>';
      button.querySelector('img').src = post.image;
      button.querySelector('b').textContent = actorOf(post.avatar).name + 'の視点　' + when(post.publishedAt);
      button.querySelector('p').textContent = post.caption;
      button.querySelector('small').textContent = '模擬　リーチ ' + number(post.reach) + '　フォロー ' + number(post.follows);
      button.onclick = () => report(post, history);
      list.append(button);
    }
  }

  function identity(actor, label, tag, name = actor.name + 'の視点') {
    avatar($('avatar'), actor);
    $('name').textContent = name;
    $('role').textContent = label;
    $('source').textContent = tag;
  }

  function report(p, history, summary) {
    if (busy) return;
    selected = p;
    show('board');
    const actor = actorOf(p.avatar);
    stage(4, summary || (p.image ? '模擬投稿の結果' : 'Instagramに公開済み'));
    $('steps').hidden = !p.image;
    identity(actor, when(p.publishedAt), p.source || '公開済み');
    $('credits').textContent = p.credits || '';
    $('credits').hidden = !p.credits;
    photo.hidden = $('save').hidden = !p.image;
    $('again').hidden = !p.image;
    if (p.image) {
      photo.src = $('save').href = p.image;
      photo.alt = actor.name + 'から見たオフィス';
      $('save').download = 'office-' + actor.id + '-' + p.publishedAt + '.jpg';
    }
    $('result').textContent = p.caption;
    $('copy').textContent = '投稿文をコピー';
    $('data').textContent = p.image ? 'サンプル値・24時間後を想定' :
      p.measuredAt ? when(p.measuredAt) + ' 時点　／　— は未取得' : '集計は毎日 9:00・12:00・17:50（日本時間）です';
    const metrics = [['リーチ', p.reach], ['投稿からのフォロー', p.follows], ['プロフィール閲覧', p.profileVisits], ['保存', p.saved],
      ['シェア', p.shares], ['いいね', p.likes], ['コメント', p.comments]];
    $('stats').replaceChildren(...metrics.map(([name, value]) => {
      const cell = document.createElement('div'), strong = document.createElement('strong');
      strong.textContent = number(value);
      cell.append(name, strong);
      return cell;
    }));
    $('total').textContent = p.followersAtPublish == null || p.followersNow == null ? '' :
      'アカウント全体のフォロワー数　' + number(p.followersAtPublish) + ' → ' + number(p.followersNow) + '人';
    const a = analyzePost(p, history);
    const [headline, reason, , next] = $('suggestion').children;
    headline.textContent = a.headline;
    reason.textContent = a.reason;
    next.textContent = a.next;
  }

  // テスト値と公開履歴は混ぜず、直前の分析結果を次の原稿に反映する。
  const samples = [
    [1280, 0, 23, 14, 3, 68, 7], [940, 6, 32, 21, 5, 72, 4], [1540, 9, 51, 18, 9, 84, 9],
    [1320, 4, 25, 10, 2, 55, 8], [1680, 12, 63, 27, 10, 101, 6],
  ];
  const observations = {
    nukumo: '今日は私の目の高さからオフィスを一枚。知っている顔は見つかるかな？',
    komugi: '席が変わると、最初に目に入る景色も変わります。隣に座るならどんな仲間がいいですか？',
    shizuku: '私の目線から、今日のオフィスをお届けします。集中したい日はどんな場所で働きたいですか？',
    momone: 'ひと息ついたところで、今見えている景色をぱちり。みなさんは休憩時間に何をしていますか？',
    ren: '同じオフィスでも、目の高さや顔を向ける先で印象が変わります。次はどこを見てみたいですか？',
    marin: '窓から入る光がきれいだったので、今のオフィスをそのまま一枚。みなさんの職場で好きな場所はどこですか？',
  };

  $('create').onclick = async () => {
    if (busy) return;
    const topic = $('topic').value.trim();
    if (!topic) { notice('テーマを入力してください。'); return; }
    let lineup = roster();
    if (select.value === 'random') {
      const available = lineup.filter(ready);
      if (!available.length) { notice('今は撮影できるキャラがいません。'); return; }
      lineup = [available[Math.floor(Math.random() * available.length)]];
    }
    busy = true;
    $('new').disabled = $('feed-tab').disabled = $('auto-tab').disabled = $('create').disabled = true;
    notice();
    const skipped = [];
    const roles = ['撮影', '原稿', '投稿', '分析'];
    for (const [idx, person] of lineup.entries()) {
      const { actor, member } = person;
      if (!ready(person)) { skipped.push(actor.name); continue; }
      const team = demoTeam(person, allMembers().filter(ready));
      let working;
      const release = () => {
        if (!working) return;
        clearPrint(working);
        working.taskLine = '';
      };
      const progress = (step, line, speech) => {
        const next = team[step];
        if (!team.every(seated) || !ready(next)) throw Error();
        const moved = working !== next.member;
        release();
        working = next.member;
        stage(step, line);
        const label = roles[step] + '担当';
        identity(next.actor, label + '　/　席 ' + next.id, (idx + 1) + ' / ' + lineup.length, next.actor.name);
        $('progress').firstChild.style.width = ((idx + (step + 1) / 4) * 100 / lineup.length) + '%';
        working.taskLine = 'テスト ｜ ' + label + '　' + speech;
        appendEvent(next.actor, label + '　' + speech, 'work', Date.now(), true, next.id);
        if (moved && !drawer.hidden && tab === 'board') focus(working);
      };
      photo.hidden = true;
      try {
        progress(0, '今いる場所から撮影中', 'はい、撮ります！');
        const blob = await capture(member);
        if (!ready(person)) throw Error();
        const image = URL.createObjectURL(blob);
        photo.alt = actor.name + 'から見たオフィス';
        photo.src = image;
        photo.hidden = false;
        showPrint(member, image, '撮った写真');
        try {
          await wait(1350);
          const previous = history[0];
          const analysis = previous && analyzePost(previous, history);
          progress(1, analysis ? '前回の分析を投稿文に反映中' : '写真に添える投稿文を作成中', '投稿文を考えています');
          showPrint(working, image, '原稿を作成中');
          const [draft] = await Promise.all([draftPost({
            topic, actor: actor.name, detail: observations[actor.id], revision: sequence, analysis, previous: previous?.caption,
          }), wait(2000)]);
          progress(2, 'この画面だけで模擬投稿中', 'この写真を模擬投稿中！');
          showPrint(working, image, '模擬投稿中');
          await wait(1950);
          progress(3, 'サンプル値から次の方針を分析中', '反応を分析しています');
          await wait(1650);
          if (!team.every(seated) || !ready(team[3])) throw Error();
          const publishedAt = Date.now();
          const [reach, follows, profileVisits, saved, shares, likes, comments] = samples[sequence++ % samples.length];
          const credits = team.map((p, i) => roles[i] + ' ' + workerName(p.actor, p.id)).join('　');
          history.unshift({ ...draft, image, credits, avatar: actor.id, publishedAt, mediaId: 'demo-' + sequence,
            measuredAt: publishedAt + 86400000, reach, follows, profileVisits, saved, shares, likes, comments });
          const reaction = '♥ いいね ' + likes + '件';
          working.taskLine = 'テスト ｜ ' + reaction;
          appendEvent(team[3].actor, reaction, 'heart', publishedAt, true, team[3].id);
          await wait(1100);
          if (history.length > 20) URL.revokeObjectURL(history.pop().image);
        } catch (err) {
          URL.revokeObjectURL(image);
          throw err;
        }
      } catch {
        skipped.push(actor.name);
      } finally {
        release();
      }
    }
    busy = false;
    focus(null, true);
    $('new').disabled = $('feed-tab').disabled = $('auto-tab').disabled = false;
    const done = lineup.length - skipped.length;
    feed();
    if (done) report(history[0], history, done + '件の模擬投稿と分析が完了しました');
    else reset();
    if (skipped.length) notice(skipped.join('、') + 'の撮影テストを中止しました。担当者がオフィスで活動中にもう一度お試しください。');
  };

  // 撮影した管理画面だけで同じ写真を一時表示。写真自体は通知で配信しない。
  let receipt;
  function forget() {
    if (!receipt) return;
    clearTimeout(receipt.timer);
    URL.revokeObjectURL(receipt.url);
    receipt = null;
  }
  function accepted(member, jpeg) {
    forget();
    receipt = { member, url: URL.createObjectURL(jpeg), timer: setTimeout(forget, 30 * 60000) };
    showPrint(member, receipt.url, '撮影完了');
  }
  function receive(event, now) {
    if (!activity.receive(event, now)) return;
    if (!battle && !busy && !box.hidden && tab !== 'tour') discussion?.receive(event, now);
    const member = figures.get(event.seatId);
    if (!member || member.character !== event.avatar) return;
    receiveShot(member, event.kind, now - event.at);
    if (member.taskLine || member.tourLine) return;
    if (receipt?.member !== member) return;
    if (event.kind === 'PUBLISHING') showPrint(member, receipt.url, '投稿中');
    if (event.kind === 'PUBLISHED') showPrint(member, receipt.url, '投稿しました');
    if (event.kind === 'FAILED' || event.kind === 'UNKNOWN') { clearPrint(member); forget(); }
  }

  function stopRoutine() {
    if (discussion?.routine()) discussion.finish(clock());
  }
  reset();
  feed();
  if (account) automation = setupAutomation({
    box, figures, account, capture, actorOf, when, number, showPost: report, accepted, onWork: stopRoutine,
    available: () => account.canAutoCapture?.() !== false && !battle && !busy && !discussion?.testing()
      && tab !== 'tour' && !box.hidden && !document.hidden && container.getClientRects().length > 0,
  });

  return {
    minimize, refreshRoster, receive,
    reelFor: activity.reelFor, clearReel: activity.clearReel,
    canMeet: () => drawer.hidden && !busy && tab !== 'tour' && !battle && !box.hidden,
    updateActivity(now) { activity.update(figures, now); },
    update(inOffice, inBattle) {
      if ((!inOffice || inBattle) && tab === 'tour') reset();
      if ((!inOffice || inBattle) && discussion?.active()) discussion.finish();
      battle = inBattle;
      if (box.hidden === inOffice) box.hidden = !inOffice;
    },
  };
}
