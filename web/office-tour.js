// 撮影だけは実際のカメラを使う。時刻、反応、文章は例で、公開・計測用のAPIには接続しない。
import { messageFor } from '/static/office-activity.js';
import { clearPrint, showPrint } from '/static/office-shutter.js';

const scenes = [
  ['今日', '09:00', '集計', '昨日の投稿をチェック', 'ANALYZING',
    '朝の集計です。前回の投稿が何人に届き、どんな反応があったかを確認します。'],
  ['今日', '11:55', '撮影', 'キャラの目線で撮影', 'PHOTO',
    'カメラを構えて、今いる場所から1枚。投稿に使う写真に名前や吹き出しは写りません。'],
  ['今日', '12:00', '原稿', '写真に添える一文を作成', 'CODEX_ANALYZING',
    '前回の反応を参考に、職場の雰囲気が伝わる言葉を選びます。'],
  ['今日', '12:00', '投稿', '写真と文章を送信', 'PUBLISHING',
    '実運用ではInstagramから公開結果が届くまで「投稿中」と表示します。'],
  ['今日', '17:50', '夕方', '夕方の反応を記録', 'MEASURED',
    '今回の投稿を初めて計測しました。この数値が次の比較の基準になります。'],
  ['翌日', '09:00', '反応', '前回からの変化をお知らせ', 'LIKES',
    '前日17:50からの増加分です。フォロワー数はアカウント全体の数字です。'],
  ['翌日', '12:00', '改善', '次の書き出しを変える', 'WRITING',
    '同じ時間だけ公開した過去の投稿を比較。次は、保存率が高かった質問形式をもう一度試します。'],
];

export function createOfficeTour(panel, capture, focus) {
  panel.innerHTML = `
    <div class="ig-tour-head"><strong>投稿と分析のシミュレーション</strong><small></small></div>
    <div class="ig-track" aria-label="場面を選択"></div>
    <div class="ig-tour-meta"><time></time><span></span></div>
    <h3 aria-live="polite"></h3>
    <p class="ig-tour-intro"></p>
    <div class="ig-tour-detail"></div>
    <div class="ig-tour-controls">
      <button class="ig-prev">‹ 戻る</button><button class="ig-play">自動再生</button>
      <button class="ig-next">次へ ›</button>
    </div>
    <p class="ig-foot">時刻・文章・数値はサンプルです。<br>Codex CLIやInstagramには接続しません。</p>`;
  const get = s => panel.querySelector(s);
  const track = get('.ig-track'), detail = get('.ig-tour-detail');
  let index, person, exit, timer, image, error, capturing = false, version = 0;
  const draft = '今日のオフィスを、私の目線で。';
  const revision = 'もしここで働くなら、どの席に座りたいですか？';

  for (const [i, scene] of scenes.entries()) {
    const button = document.createElement('button');
    button.textContent = scene[2];
    button.title = scene[3];
    button.onclick = () => { pause(); render(i); };
    track.append(button);
  }
  function pause() {
    clearInterval(timer);
    timer = null;
    get('.ig-play').textContent = '自動再生';
  }
  function card(title, value, note = '') {
    const el = document.createElement('div');
    el.innerHTML = '<small></small><b></b><span></span>';
    el.children[0].textContent = title;
    el.children[1].textContent = value;
    el.children[2].textContent = note;
    detail.append(el);
  }
  function paragraph(label, text, accent = false) {
    const el = document.createElement('section');
    el.className = accent ? 'ig-quote accent' : 'ig-quote';
    el.innerHTML = '<b></b><p></p>';
    el.firstChild.textContent = label;
    el.lastChild.textContent = text;
    detail.append(el);
  }
  function fill() {
    detail.replaceChildren();
    if (index === 0) {
      card('リーチ', '1,280', '前日の投稿');
      card('フォロー', '4人', 'この投稿経由');
      paragraph('分析のポイント', '届いた人数に対して、どれくらいの人がフォローしたかを比べます。今回は約0.31%です。');
    } else if (index <= 3) {
      if (image) {
        const img = document.createElement('img');
        img.src = image;
        img.alt = person.actor.name + 'の視点から撮影したオフィス';
        img.className = index === 1 ? 'large' : '';
        detail.append(img);
      } else {
        paragraph('撮影', error ? '写真を取得できませんでした。撮影できる場所で開き直してください。' : '準備中です…');
      }
      if (index !== 1) paragraph(index === 2 ? '投稿文の候補' : '模擬投稿の内容',
        draft + '\n' + person.actor.name + 'です。席が変わると、見える景色も変わります。\n\n#バーチャルオフィス #職場の雰囲気', index === 3);
    } else if (index === 4 || index === 5) {
      const next = index === 5;
      card('♥ いいね', next ? '96件' : '72件', next ? '72件から ＋24件' : '今日の投稿');
      card('フォロワー', next ? '274人' : '268人', next ? '268人から ＋6人' : 'アカウント全体');
      paragraph(next ? '今回の投稿経由' : '次の計測は翌朝 9:00', next
        ? 'リーチ 1,600人　保存 32件　フォロー 4人\nフォロワーの増加6人すべてを、この投稿の成果には含めません。'
        : '毎日 9:00・12:00・17:50 に数値を確認。前回から増えた分を吹き出しでお知らせします。');
    } else {
      card('質問で始めた投稿', '3.2%', '保存率の中央値・3件');
      card('説明で始めた投稿', '2.0%', '保存率の中央値・3件');
      paragraph('今回の書き出し', draft);
      paragraph('次に試す書き出し', revision, true);
    }
  }
  function render(i) {
    index = i;
    const [day, time, , title, kind, intro] = scenes[i];
    get('.ig-tour-head small').textContent = (i + 1) + ' / ' + scenes.length;
    [...track.children].forEach((el, n) => el.setAttribute('aria-pressed', String(i === n)));
    get('time').textContent = day + '　' + time;
    get('.ig-tour-meta span').textContent = person.actor.name + ' 担当';
    get('h3').textContent = title;
    get('.ig-tour-intro').textContent = intro;
    get('.ig-prev').disabled = i === 0;
    get('.ig-next').textContent = i === scenes.length - 1 ? '撮影依頼へ' : '次へ ›';
    const line = i === 6 ? '次は質問から書いてみます！'
      : kind === 'LIKES' ? '♥ いいね ＋24件　フォロワー ＋6人'
      : kind === 'PHOTO' ? '撮影担当です。撮ります！'
      : kind === 'PUBLISHING' ? 'この写真をInstagramに投稿中！' : messageFor(kind);
    person.member.tourLine = '見本 ｜ ' + line;
    person.member.paperLevel = [0.48, 0.22, 0.78, 1, 0.32, 0, 0.84][i];
    clearPrint(person.member);
    if (image && i >= 1 && i <= 3) showPrint(person.member, image, i === 3 ? '模擬投稿中' : '撮った写真');
    fill();
    if (i >= 1 && i <= 3 && !image && !error && !capturing) {
      const current = version;
      capturing = true;
      capture(person.member).then(blob => {
        if (current !== version) return;
        image = URL.createObjectURL(blob);
        if (index >= 1 && index <= 3) showPrint(person.member, image, index === 3 ? '模擬投稿中' : '撮った写真');
      }).catch(() => { if (current === version) error = true; })
        .finally(() => { if (current === version) { capturing = false; fill(); } });
    }
    focus(person.member);
  }
  get('.ig-next').onclick = () => {
    pause();
    if (index === scenes.length - 1) exit();
    else render(index + 1);
  };
  get('.ig-prev').onclick = () => { pause(); render(index - 1); };
  function play() {
    if (index === scenes.length - 1) render(0);
    get('.ig-play').textContent = '一時停止';
    timer = setInterval(() => {
      if (document.hidden) return;
      if (index < scenes.length - 1) render(index + 1);
      else if (panel.closest('.ig-card').hidden) exit();
      else pause();
    }, 4800);
  }
  get('.ig-play').onclick = () => timer ? pause() : play();
  function stop() {
    pause();
    version++;
    capturing = false;
    if (person) {
      person.member.tourLine = '';
      person.member.paperLevel = null;
      person.member.shotStart = undefined;
      clearPrint(person.member);
      focus(null, true);
    }
    if (image) URL.revokeObjectURL(image);
    detail.replaceChildren();
    person = image = error = null;
  }
  return {
    current: () => person,
    start(p, reset, autoplay) {
      stop();
      person = p;
      exit = reset;
      render(0);
      if (autoplay) play();
    },
    stop,
  };
}
