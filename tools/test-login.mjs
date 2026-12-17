// node --test tools/test-login.mjs ｜ ログイン画面の実際のスクリプトを、外部通信なしで実行する。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = file => readFileSync(new URL('../web/' + file, import.meta.url), 'utf8');
const html = read('index.html');
const loginScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const enabled = { ok: true, lineWorksEnabled: true };

function pageDom(html) {
  const nodes = Object.fromEntries([...html.matchAll(/<[^>]* id="([^"]+)"[^>]*>/g)]
    .map(([tag, id]) => [id, {
      hidden: tag.includes(' hidden'),
      addEventListener(event, fn) { this[event] = fn; },
      remove() { delete nodes[id]; },
    }]));
  const document = {
    cookie: 'XSRF-TOKEN=test',
    getElementById: id => nodes[id],
    querySelectorAll: () => [],
    createElement: () => ({}),
    head: { append: script => script.onload() },
  };
  return { nodes, document };
}

async function loadLogin(ping, search = '') {
  const { nodes, document } = pageDom(html);
  const location = { search };
  const calls = [];
  const window = { demoBackend: {
    init() {}, guard: () => false, decorate() { nodes.decorated = true; },
    handle: () => ({ redirect: '/seat-change' }),
  } };
  const fetch = async (url, options) => {
    calls.push({ url, options });
    if (url === '/api/ping' && ping === null) return { ok: false, status: 404 };
    if (url === '/api/ping' && ping === false) throw new Error('network failure');
    return { ok: true, json: () => url === '/api/ping' ? ping : { redirect: '/admin' } };
  };
  const ready = runInNewContext(read('app.js') + '\n' + loginScript + '\nbackendReady', {
    window, document, location, fetch, URLSearchParams, FormData: URLSearchParams, Blob,
  });
  assert.ok(nodes['local-login'].hidden && nodes['lineworks-login'].hidden);
  await ready.catch(() => {});
  const submit = () => nodes.form.submit({ preventDefault() {}, target: { id: 'admin', password: 'test' } });
  return { nodes, location, calls, submit };
}

test('LINE WORKS有効時は管理者を含めて登録・パスワード認証の入口を表示しない', async () => {
  const { nodes, calls } = await loadLogin(enabled);
  assert.match(html, /href="\/api\/auth\/lineworks\/start">LINE WORKSでログイン/);
  assert.equal(nodes['lineworks-login'].hidden, false);
  assert.ok(!nodes['local-login'] && !nodes['admin-login'] && !nodes.form.submit);
  assert.equal(nodes['login-status'].hidden, true);
  assert.deepEqual(calls.map(c => c.url), ['/api/ping']);
});

test('認証結果を日本語で案内し、任意のクエリ値は表示しない', async () => {
  for (const [code, expected] of [
    ['denied', /NBS・BP/], ['cancelled', /キャンセル/], ['expired', /有効期限/],
    ['failed', /もう一度/], ['constructor', /もう一度/],
  ]) {
    const { nodes } = await loadLogin(enabled, '?lineworks=' + code);
    const status = nodes['login-status'];
    assert.equal(status.hidden, false);
    assert.match(status.textContent, expected);
    assert.ok(!status.textContent.includes(code));
  }
});

test('認証方法を確認できない場合はデモやパスワード認証を開始しない', async () => {
  for (const ping of [false, { ok: false }]) {
    const { nodes } = await loadLogin(ping);
    assert.ok(!nodes.decorated && nodes['local-login'].hidden && nodes['lineworks-login'].hidden);
    assert.match(nodes['login-status'].textContent, /通信に失敗/);
  }
});

test('無効時・旧サーバー・デモ版では従来の登録とログインを維持する', async () => {
  for (const ping of [{ ok: true, lineWorksEnabled: false }, { ok: true }, null]) {
    const { nodes, calls, submit, location } = await loadLogin(ping, '?registered=1');
    assert.ok(!nodes['lineworks-login']);
    assert.equal(nodes['local-login'].hidden, false);
    assert.match(nodes.msg.textContent, /アカウントを作成しました/);
    assert.equal(!!nodes.decorated, !ping);
    await submit();
    if (ping) {
      assert.deepEqual(calls.map(c => c.url), ['/api/ping', '/api/login']);
      assert.equal(calls[1].options.headers['X-XSRF-TOKEN'], 'test');
    }
    assert.equal(location.href, ping ? '/admin' : '/seat-change');
  }
});

test('管理画面はLINE WORKS有効時だけ、管理者登録を隠し、自分の座席へのリンクを表示する', async () => {
  const page = read('admin.html');
  for (const lineWorksEnabled of [true, false]) {
    const { nodes, document } = pageDom(page);
    const backendReady = Promise.resolve({ lineWorksEnabled });
    runInNewContext(page.match(/<script>([\s\S]*?)<\/script>/)[1], {
      document, backendReady, api: () => new Promise(() => {}), fail: () => () => {},
    });
    await backendReady;
    assert.equal(nodes['my-seat'].hidden, !lineWorksEnabled);
    assert.equal(nodes['admin-note'].hidden, !lineWorksEnabled);
    assert.equal(!!nodes['admin-form'].submit, !lineWorksEnabled);
    assert.equal(!!nodes['tab-admins'], !lineWorksEnabled);
    assert.equal(nodes['admins-tab']?.hidden, lineWorksEnabled ? undefined : false);
  }
});

test('管理者だけが席決め・座席から管理画面へ戻れる。利用者情報を重複取得しない', async () => {
  for (const file of ['seat-change.html', 'seat.html']) {
    const page = read(file);
    const script = page.match(/<script(?: type="module")?>([\s\S]*?)<\/script>/)[1];
    for (const admin of [true, false]) {
      const { nodes, document } = pageDom(page);
      let requests = 0;
      runInNewContext(script.replace(/^\s*import .*?;/, ''), {
        document, backendReady: Promise.resolve(enabled),
        api: async url => { if (url === '/me') requests++; return { admin }; },
        history: { pushState() {} }, location: {}, addEventListener() {}, fail: () => assert.fail,
        createSeatMap2d: () => ({ update() {} }), watchMySeat() {}, watchSeatMap() {}, initMbtiPicker() {},
      });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(nodes['to-admin'].hidden, !admin);
      assert.equal(requests, 1);
    }
  }
});
