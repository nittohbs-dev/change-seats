// 社外の本文やユーザー名は表示せず、計測値と社内で決めた選択肢だけを使う。
const names = { lab: 'ぬくもの大実験', help: 'おせっかい係', idea: 'ひらめき会議' };
const indicators = { FOLLOWS: 'フォロー', SHARES: 'シェア', SAVES: '保存', WATCH: '視聴時間比' };
const actions = {
  OPENING: ['冒頭の一枚で', '困りごとを見せる', '来週は最初に困りごとを見せよ'],
  PACE: ['試す過程を短くして', '仲間の反応を早める', '来週は仲間の反応を早めに見せよ'],
  KEEP: ['好評だった見せ方を', '別の題材で試す', '来週は別の題材で同じ見せ方を試そ'],
  COMPARE: ['公開後の時間をそろえ', '作品を増やして比べる', '来週は公開後の時間をそろえて比べよ'],
};
const known = n => Number.isSafeInteger(n) && n >= 0;
const seconds = n => known(n) ? (n / 1000).toFixed(1) + '秒' : '—';

export function reelStats(post) {
  const { avgWatchMs: avg, durationMs: duration, skipRateBps: skip } = post;
  return {
    name: Object.hasOwn(names, post.series) ? names[post.series] : 'シリーズ未設定',
    average: seconds(avg),
    length: duration > 0 ? seconds(duration) : '—',
    // 再視聴も含む平均。100%で切らず、最後まで見た人の割合とは区別する。
    ratio: known(avg) && known(duration) && duration > 0 ? (100 * avg / duration).toFixed(1) + '%' : '—',
    skip: known(skip) && skip <= 10000 ? (skip / 100).toFixed(2) + '%' : null,
  };
}

export function strategySummary(week) {
  const reason = Object.hasOwn(indicators, week.reason) ? week.reason : 'BASELINE';
  const metric = indicators[reason];
  const watch = reason === 'WATCH';
  const unit = watch ? '%' : '件';
  const label = !metric ? '比較の準備中' : watch ? '平均視聴時間 ÷ 動画の長さ' : 'リーチ1,000人あたりの' + metric;
  const rows = Object.entries(names).map(([id, name]) => {
    const item = week.series?.find(row => row.id === id);
    const score = metric && known(item?.score) && item.samples > 0 ? item.score / 10 : null;
    return { id, name, score, value: score == null ? '—' : score.toFixed(1) + unit,
      count: item?.count ?? 0, samples: item?.samples ?? 0 };
  });
  const favorite = rows.find(row => row.id === week.favorite && row.score != null);
  const action = Object.hasOwn(actions, week.action) ? actions[week.action] : actions.COMPARE;
  return { rows, favorite, action, label, metric, watch };
}

// テレビの集計と同じ確定値から、4秒ごとの6発言を作る。
export function weeklyLines(week) {
  const { favorite, action, metric, watch } = strategySummary(week);
  return [
    'この7日間でリールは' + week.reels + '本やね',
    '平均視聴時間が届いたのは' + week.measured + '本',
    favorite ? '「' + favorite.name + '」に注目しよ' : 'まだシリーズを絞るのは早いね',
    favorite ? (watch ? '視聴時間比' : '千人あたりの' + metric) + 'の中央値は' + favorite.value : 'もう少し比較できる作品を増やそ',
    '仲間の役に立つ工夫を大事にしよ',
    action[2],
  ];
}
