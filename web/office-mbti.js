// 分身の演出用。選択画面の見本もオフィスで実際に使う心の声から取る。
const profiles = {
  ISTJ: ['手順を確かめる', '前回のメモと順に照らそう', '戻ったらチェック欄を埋めよう'],
  ISFJ: ['細やかに気を配る', '次の人が迷わないようにメモを残そう', 'あの人、ひと息つけたかな'],
  INFJ: ['思いをくみ取る', 'この奥にどんな思いがあるんだろう', 'さっきの一言、心に残るなあ'],
  INTJ: ['先を見て組み立てる', 'ゴールから逆算すると、次はここだ', '先の流れまで考えておこう'],
  ISTP: ['手を動かして確かめる', 'ここだけ変えて違いを確かめよう', '実物を見た方が早そうだ'],
  ISFP: ['心地よさを大切にする', 'このさりげない感じ、残したいな', '窓からの光、やわらかいなあ'],
  INFP: ['自分の言葉を探す', '自分が大切にしたいのは何だろう', 'あの景色、言葉にできるかな'],
  INTP: ['仕組みを探る', 'そもそも、この前提で合ってるかな', '例外が一つあるのが気になる…'],
  ESTP: ['すぐに試してみる', 'まず一回試そう。調整はそれから！', 'ちょっと現場を見に行こう！'],
  ESFP: ['楽しさを分け合う', 'これ、みんなに見せたら笑ってくれそう', '休憩する人、一緒にどう？'],
  ENFP: ['アイデアを広げる', 'あっ、あの案と組み合わせたら面白そう！', '今ひらめいた！ ちょっと聞いて！'],
  ENTP: ['別の角度から考える', 'あえて逆から考えたらどうなる？', 'この仮説、誰かと議論したいな'],
  ESTJ: ['段取りを整える', '優先順位と分担を先に決めよう', '次の段取り、確認してこよう'],
  ESFJ: ['周りをサポートする', '困っている人はいないかな？', '何か手伝えることある？'],
  ENFJ: ['みんなの声をつなぐ', '一人ずつの意見をつなげたいな', 'さっきの案、もう少し聞かせて！'],
  ENTJ: ['目標に向けて進める', '一番効果のある一手に絞ろう', '次の目標、みんなで決めよう！'],
};

export const personalities = new Map(Object.entries(profiles).map(([type, [label, thought, walk]]) => {
  const [social, focus, decision, approach] = type;
  return [type, { label, thought, walk, social, focus, decision, approach }];
}));

// 末尾の A/T は任意。4文字の3文字目の T（判断の傾向）とは分けて扱う。
const thoughts = {
  ISTJ: { A: '前回の手順でいける。順番に進めよう', T: '前回のメモと一つずつ照らし合わせよう' },
  ISFJ: { A: '次の人が使う分も用意しておこう', T: '引き継ぎのメモ、これで伝わるかな' },
  INFJ: { A: 'あの人が伝えたいこと、見えてきた', T: 'あの一言、別の思いも込めていたのかな' },
  INTJ: { A: 'ゴールは見えた。この順で進めよう', T: '途中で条件が変わったらどう動こう？' },
  ISTP: { A: 'ここを変えれば動きそう。試そう', T: '同じ条件でもう一度確かめてみよう' },
  ISFP: { A: 'この雰囲気、好きだな。このままいこう', T: '少し変えたらもっとしっくりきそう' },
  INFP: { A: '自分が大切にしたいことを素直に書こう', T: 'この言葉、思っていた通りに届くかな' },
  INTP: { A: '筋が通った。次の仮説に進もう', T: 'この仮説で説明できない例はないかな' },
  ESTP: { A: 'よし、まずやってみよう！', T: '一度試したら、手応えを確かめよう' },
  ESFP: { A: 'これ、みんなに見せるのが楽しみ！', T: 'みんなが楽しめる工夫、もう一つないかな' },
  ENFP: { A: 'この組み合わせ、面白い！ 提案しよう', T: '面白そう！ みんなはどう感じるかな？' },
  ENTP: { A: '逆の発想でいこう。議論が弾みそう！', T: '逆の立場から突っ込まれたらどう答えよう' },
  ESTJ: { A: '分担はこれで決まり。早速始めよう', T: 'この分担で負担が偏らないか確認しよう' },
  ESFJ: { A: '困っている人がいたら声をかけよう', T: '声をかけそびれた人はいないかな' },
  ENFJ: { A: 'みんなの意見をつなぐ案が浮かんだ！', T: 'まだ聞けていない意見も拾いたいな' },
  ENTJ: { A: '効果が大きい案から動かそう', T: 'この案で目標に届くか、もう一度見積もろう' },
};

export function personalityOf(type, variant) {
  const base = personalities.get(type);
  if (!base || (variant !== 'A' && variant !== 'T')) return base;
  return { ...base, variant, thought: thoughts[type][variant] };
}

export function walkingLine(profile, index, fallback) {
  if (!profile) return fallback;
  if (index % 3 === 0) return profile.walk;
  if (index % 3 === 1) {
    if (profile.variant === 'A') return profile.social === 'E' ? 'この案、みんなに話してくる！' : '考えがまとまった。進めよう';
    if (profile.variant === 'T') return profile.social === 'E' ? 'ちょっと意見を聞かせてくれる？' : '歩きながらもう一度考えよう';
  }
  return fallback;
}

export function initMbtiPicker(selected, variant) {
  const select = document.getElementById('mbti');
  const options = document.getElementById('mbti-variant');
  const preview = document.getElementById('mbti-preview');
  for (const [type, { label }] of personalities) select.add(new Option(type + '　' + label, type));
  select.value = personalities.has(selected) ? selected : '';
  select.disabled = false;
  const choices = select.form.elements.mbtiVariant;
  const saved = personalityOf(select.value, variant)?.variant ?? '';
  for (const choice of choices) choice.checked = choice.value === saved;
  function update() {
    if (!select.value) options.querySelector('input[value=""]').checked = true;
    options.disabled = !select.value;
    const profile = personalityOf(select.value, choices.value);
    if (!profile) {
      preview.textContent = '4文字のタイプを選ぶと、末尾のA・Tも選べます。';
      return;
    }
    const type = select.value + (profile.variant ? '-' + profile.variant : '');
    preview.textContent = type + ' の心の声「' + profile.thought + '」';
  }
  select.addEventListener('change', update);
  options.addEventListener('change', update);
  update();
}
