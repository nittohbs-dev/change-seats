// node --test tests/komorebi-demo.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { KOMOREBI_SEATS } from '../web/komorebi-layout.js';

const read = file => readFileSync(new URL('../web/' + file, import.meta.url), 'utf8');
function storage() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key),
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
}

// 本物のブラウザと同じく、タブごとにセッションを分け、座席とプロフィールだけを共有する。
async function tab(localStorage = storage()) {
  const window = {};
  runInNewContext(read('demo-backend.js'), {
    window, localStorage, sessionStorage: storage(), URLSearchParams,
    fetch: async () => ({ json: () => JSON.parse(read('office-seats.json')) }),
  });
  const { init, handle } = window.demoBackend;
  await init();
  const get = url => handle(url, 'GET');
  const post = (url, data) => handle(url, 'POST', data);
  const map = () => get('/seat-map?office=all');
  const mine = () => map().seats.find(s => s.state === 'mine');
  const login = id => post('/login', { id, password: 'demo' }).redirect;
  return { get, post, map, mine, login };
}

test('勤務場所の保存と同時に席を移し、怪獣の権限も移動先の席で決まる', async () => {
  const { get, post, map, mine, login } = await tab();
  assert.equal(login('xxxxx'), '/seat-change');
  assert.equal(get('/me').office, 'himeji');
  assert.throws(() => post('/seat-change/assign'), { error: 'E-05' });
  post('/seat-change/assign', { name: '姫路', office: 'komorebi' });
  const before = mine();
  assert.ok(before.id >= 1 && before.id <= 24);
  assert.equal(map().canKaiju, true);
  post('/account', { name: '木村', office: 'komorebi', mbti: 'INFJ', mbtiVariant: 'T' });
  const tree = mine();
  assert.equal(tree.group, 'tree');
  assert.equal(tree.name, '木村');
  assert.equal(tree.mbti, 'INFJ');
  assert.equal(tree.mbtiVariant, 'T');
  assert.ok(get('/seat-map').seats.every(s => s.state === 'free'));
  assert.equal(map().canKaiju, false);
  assert.throws(() => post('/kaiju'), { error: 'KAIJU-FORBIDDEN' });
  for (const office of ['', 'all']) {
    assert.throws(() => post('/account', { name: '木村', office }), { error: 'E-17' });
  }
  post('/account', { name: '木村', office: 'komorebi' });
  post('/account', { name: '木村', issue: '集中' });
  assert.equal(get('/me').office, 'komorebi');
  post('/seat-change/assign');
  assert.equal(mine().id, tree.id);
  assert.equal(mine().since, tree.since);
  assert.equal(get('/seats/' + tree.id + '/person').issue, '集中');
  post('/account', { name: '木村', office: 'himeji' });
  assert.equal(map().seats.filter(s => s.state === 'mine').length, 1);
  assert.ok(mine().id <= 24);
  assert.equal(map().seats.find(s => s.id === tree.id).state, 'free');
  assert.ok(post('/kaiju').kaiju);
});

test('未出勤の勤務場所変更では着席せず、次の出勤時に保存済みの名前とMBTIを使う', async () => {
  const { get, post, mine, login } = await tab();
  login('remote');
  post('/account', { name: '木村', office: 'komorebi', mbti: 'INFJ', mbtiVariant: 'T' });
  assert.equal(get('/me').seated, false);
  assert.equal(mine(), undefined);
  assert.equal(post('/seat-change/assign', {}).redirect, '/seat');
  assert.equal(mine().group, 'tree');
  assert.equal(mine().name, '木村');
  assert.equal(mine().mbti, 'INFJ');
  assert.equal(mine().mbtiVariant, 'T');
  post('/seat/leave');
  assert.equal(login('remote'), '/seat-change');
  assert.equal(get('/me').office, 'komorebi');
});

test('木の空席を優先し、こもれびが満席でも姫路は別枠。管理者のリセットは両方に反映する', async () => {
  const saved = storage();
  const { get, post, login, mine } = await tab(saved);
  const admin = await tab(saved);
  assert.equal(admin.login('admin'), '/admin');
  const himeji = admin.get('/seat-map').seats;
  assert.equal(himeji.length, 24);
  assert.ok(himeji.every(s => s.id <= 24));
  const remote = admin.map().seats.filter(s => s.id > 25);
  const groups = seats => Array.from(seats, ({ id, group }) => [id, group]);
  assert.deepEqual(groups(remote), groups(KOMOREBI_SEATS));

  for (let i = 0; i < 24; ++i) {
    login('remote' + i);
    post('/account', { name: '社員' + i, office: 'komorebi' });
    post('/seat-change/assign', { office: 'himeji' });
    assert.equal(mine().group === 'tree', i < 8);
  }
  assert.equal(admin.map().seats.filter(s => s.state === 'taken').length, 24);
  assert.ok(admin.get('/seat-map').seats.every(s => s.state === 'free'));
  login('extra');
  post('/account', { name: '追加', office: 'komorebi' });
  assert.throws(() => post('/seat-change/assign'), { error: 'E-03' });
  assert.equal(mine(), undefined);

  login('local');
  post('/seat-change/assign', { name: '姫路' });
  assert.ok(mine().id <= 24);
  const original = get('/me'), seat = mine();
  assert.throws(() => post('/account', {
    name: '変更後', office: 'komorebi', mbti: 'ESTP', costume: 'suit', avatar: 'komugi', issue: '変更後',
  }), { error: 'E-18', message: '移動先が満席のため、変更を保存できませんでした。現在の席はそのままです。' });
  assert.deepEqual(get('/me'), original);
  assert.deepEqual(mine(), seat);
  assert.equal(admin.map().seats.filter(s => s.state === 'taken').length, 25);
  assert.equal(login('remote0'), '/seat');
  const freed = mine().id;
  post('/seat/leave');
  login('extra');
  post('/seat-change/assign');
  assert.equal(mine().id, freed);
  admin.post('/admin/daily-reset');
  assert.ok(admin.map().seats.every(s => s.state === 'free'));
  assert.equal(login('extra'), '/seat-change');
  post('/seat-change/assign');
  assert.equal(mine().group, 'tree');
});
