// node tools/test-social.mjs ｜ 実際のAI・SNS・通信を使わず、分析と下書きを確認。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzePost, draftPost } from '../web/office-social-copy.js';

const hour = 3_600_000;
function post(day, reach, follows, elapsed = 24) {
  const publishedAt = day * 24 * hour;
  return { mediaId: String(day), publishedAt, measuredAt: publishedAt + elapsed * hour, reach, follows };
}
const history = [post(1, 800, 8), post(2, 1000, 10, 25)];
const brief = { topic: 'オフィスの席替え', detail: '毎朝くじで席を決めます。隣の人が変わると、別のチームの仕事を知るきっかけになります。', actor: 'ぬくも' };

test('対象投稿、異なる集計時間、未測定、後日の投稿を除き、中央値と比較する', () => {
  const current = post(9, 450, 6);
  const rows = [...history, current, { ...post(3, 1, 0), mediaId: current.mediaId },
    post(5, 3, 0, 168), post(6, null, null), post(10, 2, 0)];
  const result = analyzePost(current, rows);
  assert.equal(result.strategy, 'reach');
  assert.match(result.reason, /過去2件の中央値 900/);
  assert.equal(analyzePost({ ...current, measuredAt: null }, history).strategy, 'baseline');
});

test('投稿に紐づいた数値だけでフォロー率を比べる。未取得をゼロにしない', () => {
  assert.equal(analyzePost(post(3, null, null), history).strategy, 'wait');
  assert.equal(analyzePost(post(3, 0, 0), history).strategy, 'reach');
  assert.equal(analyzePost(post(3, 1200, 0), history).strategy, 'follow');
  assert.equal(analyzePost(post(3, 1200, 10), history).strategy, 'follow');
  assert.equal(analyzePost(post(3, 1200, 13), history).strategy, 'repeat');
  const missing = analyzePost({ ...post(3, 1200, null), followersAtPublish: 80, followersNow: 95 }, history);
  assert.equal(missing.strategy, 'baseline');
  assert.match(missing.reason, /未取得.*アカウント全体の増減は\+15人/);
  assert.doesNotMatch(missing.reason, /0人|0％/);
});

test('端末内AIなしでも職場の具体的な事実を保ち、指標に応じて書き出しや結びを変える', async () => {
  const initial = await draftPost(brief);
  assert.equal(initial.source, 'テンプレート');
  for (const part of [brief.topic, brief.detail, 'フォロー']) assert.ok(initial.caption.includes(part));
  assert.notEqual((await draftPost({ ...brief, previous: initial.caption })).caption, initial.caption);
  const byReach = await draftPost({ ...brief, analysis: analyzePost(post(3, 340, 1), history) });
  const byFollow = await draftPost({ ...brief, analysis: analyzePost(post(3, 1200, 0), history) });
  assert.match(byReach.caption.split('\n')[0], /オフィスの席替え.*？/);
  assert.notEqual(byFollow.caption.split('\n\n')[2], initial.caption.split('\n\n')[2]);
  const blank = await draftPost({ topic: '職場見学', actor: 'レン', revision: 1 });
  assert.doesNotMatch(blank.caption, /募集|給与|undefined/);
  await assert.rejects(draftPost({ topic: ' ' }), RangeError);
  await assert.rejects(draftPost({ ...brief, detail: '字'.repeat(1201) }), RangeError);
});

test('署名には6種類のキャラ名だけを使う', async () => {
  for (const actor of ['ぬくも', 'こむぎ', 'しずく', 'ももね', 'レン', 'マリン']) {
    const { caption } = await draftPost({ ...brief, actor, name: '高橋', initial: '木村', seatId: 14 });
    assert.ok(caption.includes(actor + 'です。'));
    assert.doesNotMatch(caption, /高橋|木村|14/);
  }
  for (const actor of ['高橋', '木村', '', null, 'constructor']) {
    await assert.rejects(draftPost({ ...brief, actor }), RangeError);
  }
});

test('準備済みの端末内AIだけで導入と結びを作り、未導入・不正な応答・タイムアウト時も下書きに戻る', async (t) => {
  const original = globalThis.LanguageModel;
  t.after(() => { if (original) globalThis.LanguageModel = original; else delete globalThis.LanguageModel; });
  let created = 0, destroyed = 0;
  let reply = 'オフィスの席替え、どんな人が隣の席に？\n日常をもっと知りたい方はフォローしてください。';
  globalThis.LanguageModel = {
    availability: async () => 'downloadable',
    create: async () => { created++; return { prompt: async () => reply, destroy() { destroyed++; } }; },
  };
  assert.equal((await draftPost(brief)).source, 'テンプレート');
  assert.equal(created, 0);
  LanguageModel.availability = async () => 'available';
  const generated = await draftPost(brief);
  assert.equal(generated.source, '端末内AI');
  assert.ok(generated.caption.includes('ぬくもです。'));
  assert.ok(generated.caption.includes(brief.detail));
  reply = 'オフィスの席替え！社員100名募集中\nフォローはこちら';
  assert.equal((await draftPost(brief)).source, 'テンプレート');
  assert.equal(destroyed, 2);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  LanguageModel.availability = () => new Promise(() => {});
  const pending = draftPost(brief);
  t.mock.timers.tick(8100);
  assert.equal((await pending).source, 'テンプレート');
});
