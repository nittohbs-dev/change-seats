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

export function initMbtiPicker(selected) {
  const select = document.getElementById('mbti');
  const preview = document.getElementById('mbti-preview');
  for (const [type, { label }] of personalities) select.add(new Option(type + '　' + label, type));
  select.value = personalities.has(selected) ? selected : '';
  select.disabled = false;
  function update() {
    const profile = personalities.get(select.value);
    preview.textContent = profile ? '心の声「' + profile.thought + '」' : '選ぶと分身の心の声や会話、しぐさが変わります。';
  }
  select.addEventListener('change', update);
  update();
}
