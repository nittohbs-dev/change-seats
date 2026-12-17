// node --test tools/test-demo-mbti.mjs ｜ 実際のブラウザの保存内容には触れず、デモ版のAPIを検証。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = file => readFileSync(new URL('../web/' + file, import.meta.url), 'utf8');
function storage() {
  const items = new Map();
  return { getItem: key => items.get(key), setItem: (key, value) => items.set(key, value), removeItem: key => items.delete(key) };
}

test('席決めとアカウントのMBTIが保存され、着席中の座席データに反映される', async () => {
  const window = {};
  runInNewContext(read('demo-backend.js'), {
    window, localStorage: storage(), sessionStorage: storage(),
    fetch: async () => ({ json: () => JSON.parse(read('office-seats.json')) }),
  });
  const { init, handle } = window.demoBackend;
  await init();
  const login = () => handle('/login', 'POST', { id: 'demo', password: 'demo' });
  const assign = data => handle('/seat-change/assign', 'POST', { name: 'テスト', ...data });
  const profile = data => handle('/account', 'POST', { name: 'テスト', ...data });
  const me = () => handle('/me', 'GET');
  const seats = () => handle('/seat-map', 'GET').seats;
  const mine = () => seats().find(s => s.state === 'mine');
  const invalid = { error: 'E-14', message: 'MBTIを一覧から選んでください' };
  const invalidVariant = { error: 'E-15', message: 'A・Tは一覧から選んでください' };

  login();
  assert.equal(seats().length, 24);
  assert.ok(!seats().some(s => s.id === 25), 'LINE WORKS 未対応のデモ版では専用席を抽選しない');
  assert.equal(me().mbti, '');
  assert.equal(me().mbtiVariant, '');
  assert.throws(() => assign({ mbti: 'ABCD' }), invalid);
  assert.throws(() => assign({ mbtiVariant: 'A' }), invalidVariant);
  assert.throws(() => assign({ mbti: 'ENFP', mbtiVariant: 'AT' }), invalidVariant);
  assert.equal(me().seated, false);
  assign({ mbti: ' infp ', mbtiVariant: ' a ' });
  assert.equal(me().mbti, 'INFP');
  assert.equal(mine().mbti, 'INFP');
  assert.equal(me().mbtiVariant, 'A');
  assert.equal(mine().mbtiVariant, 'A');
  const noType = s => !('mbti' in s) && !('mbtiVariant' in s);
  assert.ok(seats().filter(s => s.state === 'free').every(noType));
  assert.ok(noType(handle('/seats/' + mine().id + '/person', 'GET')));
  const id = mine().id;
  assign({ mbti: '  ' });
  assert.equal(mine().id, id);
  assert.equal(mine().mbti, '');
  assert.equal(mine().mbtiVariant, '');
  assert.throws(() => profile({ mbti: '', mbtiVariant: 'T' }), invalidVariant);

  for (const mbti of 'ISTJ ISFJ INFJ INTJ ISTP ISFP INFP INTP ESTP ESFP ENFP ENTP ESTJ ESFJ ENFJ ENTJ'.split(' ')) {
    profile({ mbti: mbti.toLowerCase() });
    assert.equal(me().mbti, mbti);
    assert.equal(mine().mbti, mbti);
  }
  assert.throws(() => profile({ mbti: 'ENFP-A' }), invalid);
  assert.equal(me().mbtiVariant, '');
  profile({ mbtiVariant: ' t ' });
  assert.equal(me().mbtiVariant, 'T');
  assert.equal(mine().mbtiVariant, 'T');
  assert.throws(() => profile({ mbti: 'ESTP', mbtiVariant: 'B' }), invalidVariant);
  profile({});
  assert.equal(me().mbti, 'ENTJ');
  assert.equal(me().mbtiVariant, 'T');
  handle('/seat/leave', 'POST');
  login();
  assign({});
  assert.equal(mine().mbti, 'ENTJ');
  assert.equal(mine().mbtiVariant, 'T');
  profile({ mbti: 'INTJ' });
  assert.equal(mine().mbtiVariant, 'T');
  profile({ mbtiVariant: '  ' });
  assert.equal(me().mbti, 'INTJ');
  assert.equal(mine().mbtiVariant, '');
  profile({ mbtiVariant: 'A' });
  profile({ mbti: '' });
  assert.equal(me().mbti, '');
  assert.equal(mine().mbti, '');
  assert.equal(me().mbtiVariant, '');
  assert.equal(mine().mbtiVariant, '');
});
