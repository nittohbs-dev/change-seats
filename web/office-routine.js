import { TURN_MS, hash32 } from './office-nav.js';

// 出勤者のいる間の演出。実際の撮影、原稿作成や計測の通知とは別に扱う。
// 24席分の小さな仕事。出勤や離席に関係なく、その1分間は同じ席が同じ仕事を持つ。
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
].map(([role, ...lines]) => ({ role, lines: lines.map(line => role + '｜' + line) }));

function free(f) {
  return f && !f.consulting && !f.battling && !f.notice && !f.taskLine && !f.tourLine &&
    !f.remoteShot && f.shotTime == null && !f.print && f.paperLevel == null;
}

export function createRoutine(figures, discussion) {
  let turn, team, order = [], roster, start, tried, editor;
  // 通常の散歩と同じ時間単位で当番を決める。ターン途中の出勤者は既存の経路を変えない。
  function prepare(list, now, battle, canMeet) {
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
      roster = desk == null && editor == null ? list : list.map(p =>
        (p.id === desk || p.id === editor) && p.since <= start ? { id: p.id, since: start + TURN_MS } : p);
    }
    if (battle || !order.length) return list;
    if (!tried) {
      tried = true;
      // 4分ごと。対面相談に出る2人以外は通常通り。途中参加なら次の機会を待つ。
      if (turn % 4 === 0 && canMeet && !discussion.active() && now - start < 2000) {
        const pair = order.slice(order.length > 2 ? 1 : 0).filter(p => p.since <= start && free(figures.get(p.id))).slice(0, 2);
        if (pair.length === 2) discussion.startRoutine(pair.map(p => p.id), Math.floor(turn / 4) % 3, start);
      }
    }
    // 戦闘用の名簿はそのまま。通常の散歩の割当から当番だけを外す。
    return roster;
  }

  function apply(poses, now, battle) {
    // 吹き出しだけは5秒ずつ交代で最大2人。実際の業務や打ち合わせがあれば手元の作業だけを続ける。
    const ms = now - start, slot = Math.floor(ms / 5000);
    const groups = Math.max(3, Math.ceil(order.length / 2));
    const speak = !battle && ms % 5000 < 3600 && !order.some(p => !free(figures.get(p.id)));
    for (let i = 0; i < order.length; i++) {
      const { id } = order[i];
      const f = figures.get(id);
      if (!f) continue;
      const pose = poses.get(id);
      if (battle || !free(f) || pose?.state !== 'sit' || pose.hidden || pose.angry || pose.kaiju) {
        f.routine = null;
        continue;
      }
      // 紙の描画を更新するタイミングは従来と同じ3通りに抑える。
      const elapsed = (ms + ((id - 1) % 3) * 5000) % TURN_MS;
      const time = elapsed % 15000;
      const work = f.routine ??= {};
      const task = tasks[(turn + id - 1) % tasks.length];
      work.role = task.role;
      work.line = speak && Math.floor(i / 2) === slot % groups ? task.lines[Math.floor(slot / groups)] : '';
      work.papers = 0.15 + 0.64 * Math.min(1, elapsed / 42500, (TURN_MS - elapsed) / 14500);
      // 読み合わせの時にキーボードから手を離して資料に体を向ける。
      work.read = Math.max(0, Math.min(1, (time - 8300) / 850, (13200 - time) / 850));
    }
  }
  return { prepare, apply };
}
