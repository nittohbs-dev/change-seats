import { TURN_MS, hash32 } from './office-nav.js';

// 出勤者のいる間の演出。実際の撮影、原稿作成や計測の通知とは別に扱う。
// 一般席24席分の小さな仕事。出勤や離席に関係なく、その1分間は同じ席が同じ仕事を持つ。
const tasks = [
  ['構図', '次は窓際からかな？', '目線を下げてみよう', '奥行きもほしいな', '構図をメモしよう'],
  ['原稿案', '一番伝えたいことは…', '書き出しは短く', '会話風はどうかな', '声に出してみよう'],
  ['分析準備', '何を比べよう？', '時間帯で分けよう', '反応を記す欄もいるね', '比較表を用意しよう'],
  ['企画', '次のテーマを考え中', '働く机を紹介する？', '休憩室もいいな', '企画メモをまとめよう'],
  ['校正', '誤字に気をつけよう', '表記もそろえよう', '改行はここかな', '最後に読み直そう'],
  ['撮影場所', '候補を地図に描こう', '入り口も候補だね', '窓からの眺めは？', '撮る順を考えよう'],
  ['見出し', '一言で表すと？', '短い題名にしよう', '問いかけもいいな', '候補を並べてみよう'],
  ['振り返り', '次に試したいことは？', '改善点を整理しよう', '続けたい工夫もメモ', '相談用にまとめよう'],
  ['取材準備', '誰に話を聞こう？', '仕事のこだわりは？', '質問を絞ろう', '聞きたい順に並べよう'],
  ['写り込み', '机の書類に注意だね', '名札も気をつけよう', '画面も要注意だね', '確認項目をまとめよう'],
  ['光の調整', '逆光にならないかな', '影の向きも大事だね', '午後の光もいいな', '明るい場所をメモ'],
  ['タグ候補', '関連する言葉は？', '地域の名前もいいな', '似たものはまとめよう', '候補を絞ろう'],
  ['投稿計画', '候補日を並べよう', '朝はどんな話題かな', '昼のテーマは？', '予定表を整えよう'],
  ['採用企画', '職場の魅力って何だろう', '新人目線で考えよう', '一日の紹介はどう？', '聞かれそうなことは？'],
  ['写真選び', '表情を大切にしよう', '背景も見ておこう', '見どころはどこかな', '選ぶ基準をメモ'],
  ['並べ替え', '最初の一枚は何にする？', '場面をつなげよう', '締めは集合写真かな', '順番を見直そう'],
  ['文章整理', '長い一文を分けよう', '同じ言葉が続いてない？', '語尾も工夫しよう', '流れを確かめよう'],
  ['集計準備', '日付の欄を作ろう', 'テーマ欄もほしいな', '記録の単位は？', '集計用紙を整えよう'],
  ['会議準備', '今日の議題を整理中', '決めたいことは？', '資料をそろえよう', '付箋で分けておこう'],
  ['写真説明', '景色を言葉で表すと？', '主役から説明しよう', '動きも伝えたいな', '簡潔にまとめよう'],
  ['画角', '全員入るかな？', '少し引くのはどう？', '余白も考えよう', '枠を描いて試そう'],
  ['読者目線', '何が知りたいかな？', '初めて見てもわかる？', '難しい言葉は避けよう', '感想を聞くのもいいね'],
  ['資料整理', '場所ごとに分けよう', '企画メモはこっち', '見出しをつけよう', '探しやすい順は？'],
  ['紹介文', '仲間の魅力を伝えたいな', '得意な仕事は何かな', '話し方にも個性を', '短く紹介しよう'],
].map(([role, ...lines]) => ({ role, lines }));
const review = {
  role: '報告確認',
  lines: ['前回のメモを開こう', 'みんなに何を聞こうかな', '次の目標も考えよう', '質問をまとめておこう'],
};

// 同じ仕事でも、目の付けどころ（S/N）と判断の基準（T/F）を変える。
const perspectives = {
  報告確認: { S: '前回の数字を見直そう', N: '次の企画に生かせるかな？', T: '同じ期間で比べてみよう', F: 'みんなの工夫を聞きたいな' },
  構図: { S: '机の端が少し切れてるな', N: '扉の向こうも想像できる構図は？', T: '視線はどこに集まるかな', F: 'この距離だと親しみが湧くね' },
  原稿案: { S: '机に並んだ道具から書こう', N: '一日の物語にできそう', T: '結論を先に出してみよう', F: '話しかけるように書きたいな' },
  分析準備: { S: '曜日と時刻を記録しよう', N: '何か共通点が見えるかも', T: '比べる条件をそろえよう', F: '心に残った感想も拾いたいな' },
  企画: { S: 'いつもの朝礼を取り上げよう', N: '机がしゃべったら何て言うかな？', T: '企画の狙いを一つに絞ろう', F: 'みんなの好きな場所を聞きたいな' },
  校正: { S: '句読点を一つずつ確認しよう', N: '別の意味にも読めそうだな', T: '前後で話が矛盾してないかな', F: 'この表現、少しきついかな？' },
  撮影場所: { S: '窓までの距離を測ろう', N: '意外な場所から撮れないかな', T: '移動が少ない順に回ろう', F: 'みんなが自然に笑える場所は？' },
  見出し: { S: '写真に写る物の名前を使おう', N: '続きが気になる言葉って何だろう', T: '一行で要点が伝わるかな', F: '思わず笑顔になる題名がいいな' },
  振り返り: { S: '前回のメモを読み返そう', N: '別の仕事にも生かせそう', T: 'うまくいった理由を探ろう', F: '助けてもらった場面を残そう' },
  取材準備: { S: '実際の作業を見せてもらおう', N: 'これからの夢も聞きたいな', T: '答えが重なる質問をまとめよう', F: '最初は話しやすい質問から' },
  写り込み: { S: '窓の反射も見ておこう', N: '意外な所に映るとしたら？', T: '四隅から順番に見直そう', F: '写って困る人はいないかな' },
  光の調整: { S: '手元の影が濃いなあ', N: '影を主役にするのもありかも', T: '同じ位置で明るさを比べよう', F: '表情がやわらかく見えるね' },
  タグ候補: { S: '地名の表記を確かめよう', N: 'この写真から何を連想する？', T: '重複している言葉を省こう', F: '地元の人になじみのある言葉は？' },
  投稿計画: { S: 'カレンダーに候補日を書こう', N: '週ごとにテーマを変えるのは？', T: '準備に何日必要かな', F: '無理のない日程にしたいな' },
  採用企画: { S: '初日の流れを追ってみよう', N: '一年後の姿を想像できるかな', T: '仕事内容が具体的に伝わる？', F: '初出勤の不安をほぐしたいな' },
  写真選び: { S: '手元にピントが合ってるね', N: 'この一枚の続きが気になるな', T: '主役がはっきりした方にしよう', F: 'この笑顔につられちゃうな' },
  並べ替え: { S: '撮った順に並べてみよう', N: '最後の場面から始めるのは？', T: '重なる場面は一枚に絞ろう', F: 'ほっとする一枚で締めたいな' },
  文章整理: { S: 'この段落だけ長いな', N: '話の流れを図にしてみよう', T: '理由と結果をつなげよう', F: '本人らしい言い回しは残そう' },
  集計準備: { S: '件数と日付の欄を分けよう', N: '傾向が見えるグラフにしたいな', T: '単位が混ざらないようにしよう', F: '引き継ぐ人が迷わない表にしよう' },
  会議準備: { S: '資料の枚数を確かめよう', N: '新しい切り口を一つ持ち込もう', T: '議題ごとに時間を配分しよう', F: '全員が話せる時間を作ろう' },
  写真説明: { S: '手前にある物から書こう', N: '写真の外の音まで伝えたいな', T: '位置関係は正確かな', F: 'この場の温かさを伝えたいな' },
  画角: { S: 'カメラを少し下げてみよう', N: '小さな分身の目線ならどう見える？', T: '縦と横で見える範囲を比べよう', F: 'みんなの顔が見えるといいな' },
  読者目線: { S: 'スマホで文字が読めるかな', N: 'この先、何が知りたくなるかな', T: '疑問に答えられてるかな', F: '初めての人も入りやすいかな' },
  資料整理: { S: '日付の古い順に重ねよう', N: '別々の企画に共通点があるぞ', T: '検索しやすい名前にそろえよう', F: '次に使う人へ付箋を残そう' },
  紹介文: { S: '普段の仕事ぶりを例にしよう', N: 'まだ知られていない一面は？', T: '得意なことを一言で表すと？', F: 'あの人の優しさを伝えたいな' },
};

// 同じ仕事の次の一手。Aはまず進めてみる、Tは見直しや相談を挟む。
const nextSteps = {
  報告確認: { A: '次の目標を提案しよう', T: 'ほかに聞きたいことはないかな？' },
  構図: { A: 'この構図で一枚撮ってみよう', T: '端に余計なものが入っていないかな' },
  原稿案: { A: 'この書き出しで最後まで書いてみよう', T: '最初の一文、誰かに読んでもらおう' },
  分析準備: { A: '比較する項目はこれでいこう', T: '見落とした項目はないかな' },
  企画: { A: 'この案、次の会議で提案しよう！', T: 'この案の気になる点を聞いてみよう' },
  校正: { A: 'ここを直したら次の段落へ', T: '声に出してもう一度読んでみよう' },
  撮影場所: { A: '最初の候補から見に行こう', T: '混んでいたら、どこで撮ろう？' },
  見出し: { A: 'この一言で決まり！', T: 'どっちが伝わるか聞いてみたいな' },
  振り返り: { A: '次はこの工夫を試してみよう', T: 'もう少し良くできたところは？' },
  取材準備: { A: '最初の質問はこれでいこう', T: '答えにくい質問がないか確かめよう' },
  写り込み: { A: 'まず映りそうな書類を片付けよう', T: '奥の画面も拡大して確認しよう' },
  光の調整: { A: '今の光で一枚試そう', T: '顔に影がかからないかな' },
  タグ候補: { A: 'この言葉を軸に選ぼう', T: '別の意味に取られないかな' },
  投稿計画: { A: 'この日程でみんなに提案しよう', T: 'ほかの予定と重なってないかな' },
  採用企画: { A: '初日の密着企画を出してみよう', T: '新人さんにも感想を聞いてみよう' },
  写真選び: { A: 'この一枚を推そう！', T: 'もう一枚と並べて見比べよう' },
  並べ替え: { A: 'この順で一度通してみよう', T: '場面のつながりは自然かな？' },
  文章整理: { A: 'この段落を先頭に移そう', T: '削った部分に大切な言葉はなかった？' },
  集計準備: { A: 'この表に試しに記入してみよう', T: '入力例を作って使い勝手を確かめよう' },
  会議準備: { A: '進行役、引き受けてみよう', T: 'みんなの質問を先に集めておこう' },
  写真説明: { A: 'この場面の魅力を一言で伝えよう', T: '写真を見ずに読んでも伝わるかな？' },
  画角: { A: 'この高さで撮ってみよう！', T: 'もう少し引いた方が見やすいかな？' },
  読者目線: { A: '一番知りたいことを冒頭に出そう', T: '初めて読む人の感想を聞きたいな' },
  資料整理: { A: 'この分け方で棚を整理しよう', T: 'この名前でみんな探せるかな？' },
  紹介文: { A: 'このエピソードを紹介したい！', T: 'ご本人の思いとずれていないかな？' },
};

function deskLine(task, profile, turn, id, round) {
  if (!profile) return task.lines[round];
  if (round === 3) return profile.approach === 'J' ? task.lines[3] : task.lines[2];
  // 満席では各席の出番は1分に1回。最初のひと言でも毎回違う面が出るようにする。
  const view = perspectives[task.role];
  const first = hash32(turn, id, 89) % 3;
  if (profile.variant) {
    if (round === 0) return first === 0 ? profile.thought : nextSteps[task.role][profile.variant];
    return round === 1 ? view[profile.focus] : view[profile.decision];
  }
  if (round === 1) return task.lines[1];
  if (round === 2) return first === 2 ? view[profile.focus] : view[profile.decision];
  if (first === 0) return profile.thought;
  return first === 1 ? view[profile.focus] : view[profile.decision];
}

function free(f) {
  return f && !f.consulting && !f.battling && !f.notice && !f.taskLine && !f.tourLine &&
    !f.remoteShot && f.shotTime == null && !f.print;
}

export function createRoutine(figures, discussion) {
  let turn, team, order = [], roster, start, tried, editor;
  // 通常の散歩と同じ時間単位で当番を決める。ターン途中の出勤者は既存の経路を変えない。
  function prepare(list, now, battle, canMeet, exchangeId) {
    const next = Math.floor(now / TURN_MS);
    if (next !== turn || team !== list) {
      if (next !== turn) {
        tried = false;
        // 途中の名簿再取得で歩いている人を席に飛ばさず、次のターンから机で制作する。
        editor = list.find(p => figures.get(p.id)?.notice?.ongoing)?.id;
      }
      team = list;
      turn = next;
      start = turn * TURN_MS;
      order = list.filter(p => figures.has(p.id)).sort((a, b) =>
        (a.since > start) - (b.since > start) || hash32(turn, a.id, 83) - hash32(turn, b.id, 83) || a.id - b.id);
      // 1人のときも時々見回りに出られるよう、3ターンに1度は通常の移動を優先する。
      const desk = order.length === 1 && turn % 3 === 2 ? null : order[0]?.id;
      roster = desk == null && editor == null && exchangeId == null ? list : list.map(p =>
        (p.id === desk || p.id === editor || p.id === exchangeId) && p.since <= start ? { ...p, since: start + TURN_MS } : p);
    }
    if (battle || !order.length) return list;
    if (!tried) {
      tried = true;
      // 4分ごと。対面相談に出る2人以外は通常通り。途中参加なら次の機会を待つ。
      if (turn % 4 === 0 && canMeet && !discussion.active() && now - start < 2000) {
        // 先頭が相談を持ちかける。机の当番や経路は動かさず、誰にでも機会が残る重みで選ぶ。
        const rank = p => {
          const { social, variant } = figures.get(p.id).personality ?? {};
          const weight = social === 'E' ? 1.4 : social === 'I' ? 0.8 : 1;
          return hash32(turn, p.id, 83) / (variant === 'A' ? weight * 1.25 : weight);
        };
        const pair = order.slice(order.length > 2 ? 1 : 0)
          .filter(p => p.id !== exchangeId && !p.fixed && p.since <= start && free(figures.get(p.id)))
          .sort((a, b) => rank(a) - rank(b)).slice(0, 2);
        if (pair.length === 2) discussion.startRoutine(pair.map(p => p.id), Math.floor(turn / 4) % 3, start);
      }
    }
    // 戦闘用の名簿はそのまま。通常の散歩の割当から当番だけを外す。
    return roster;
  }

  function apply(poses, now, battle) {
    // 最大2人ずつ5秒交代。専用席を含む25人のときだけ、1分に13組が収まるようにする。
    const groups = Math.max(3, Math.ceil(order.length / 2));
    const interval = Math.min(5000, TURN_MS / groups);
    const ms = now - start, slot = Math.floor(ms / interval);
    const speak = !battle && ms % interval < 3600 && !order.some(p => !free(figures.get(p.id)));
    for (let i = 0; i < order.length; i++) {
      const { id } = order[i];
      const f = figures.get(id);
      if (!f) continue;
      const pose = poses.get(id);
      if (battle || !free(f) || pose?.state !== 'sit' || pose.hidden || pose.angry || pose.kaiju) {
        f.routine = null;
        continue;
      }
      const time = (ms + ((id - 1) % 3) * 5000) % 15000;
      const work = f.routine ??= {};
      const task = order[i].fixed ? review : tasks[(turn + id - 1) % tasks.length];
      work.role = task.role;
      work.line = speak && Math.floor(i / 2) === slot % groups
        ? task.role + '｜' + deskLine(task, f.personality, turn, id, Math.floor(slot / groups)) : '';
      // 読み合わせの時にキーボードから手を離して資料に体を向ける。
      // Jは早めに確認し、Pは手を動かしてから。Sは資料を少し長く読み込む。
      const startRead = f.personality ? (f.personality.approach === 'J' ? 6200 : 9000) : 8300;
      const duration = f.personality ? (f.personality.focus === 'S' ? 5900 : 4000) : 4900;
      // Aは資料に目を通すと早めに入力に戻り、Tは入力の途中にも一度資料に目を戻す。
      const variant = f.personality?.variant;
      const endRead = startRead + duration - (variant === 'A' ? 1100 : 0);
      const read = Math.min(time - startRead, endRead - time);
      const recheck = variant === 'T' ? Math.min(time - 1600, 4200 - time) : 0;
      work.read = Math.min(1, Math.max(0, read, recheck) / 850);
    }
  }
  return { prepare, apply };
}
