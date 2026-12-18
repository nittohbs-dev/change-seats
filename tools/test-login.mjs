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
      classList: { toggle() {} },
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
    ['denied', /自社の有効なLINE WORKSアカウント/], ['cancelled', /キャンセル/], ['expired', /有効期限/],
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
        api: async url => {
          if (url === '/me') { requests++; return { admin, office: 'himeji' }; }
          assert.equal(url, '/seat-map?office=all');
          return { seats: [{ id: 1, state: 'free' }] };
        },
        officeMap: data => data,
        history: { pushState() {} }, location: {}, addEventListener() {}, fail: () => assert.fail,
        createSeatMap2d: () => ({ update() {} }), watchMySeat() {}, watchSeatMap() {}, initMbtiPicker() {},
      });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(nodes['to-admin'].hidden, !admin);
      assert.equal(requests, 1);
    }
  }
});

test('姫路以外は勤務先だけの空席数で出勤を制御し、席決め用の入力を求めない', async () => {
  const page = read('seat-change.html');
  const { nodes, document } = pageDom(page);
  const seats = [{ id: 1, state: 'free' }, { id: 101, state: 'taken' }];
  const me = { office: 'komorebi', name: '木村', crowned: true };
  let refresh, map;
  const helpers = runInNewContext(read('app.js') + '\n({officeOfSeat, officeMap})', {
    fetch: async () => ({ ok: true, json: () => enabled }),
  });
  const script = page.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  runInNewContext(script.replace(/^\s*import .*?;/, ''), {
    ...helpers, document, fail: () => assert.fail,
    api: async url => url === '/me' ? me : { seats },
    createSeatMap2d: () => ({ update(data) { map = data; } }),
    watchSeatMap(fn) { refresh = fn; },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes['office-name'].textContent, 'こもれびオフィス');
  assert.equal(nodes.profile.disabled, true);
  assert.equal(nodes.profile.hidden, true);
  assert.equal(nodes.submit.textContent, '出勤');
  assert.equal(nodes.submit.disabled, true);
  assert.match(nodes['seat-note'].textContent, /満席/);
  assert.equal(map.seats.length, 1);
  seats[1].state = 'free';
  await refresh();
  assert.equal(nodes.submit.disabled, false);
  assert.equal(nodes.vacancies.textContent, '空き1席');
  me.office = 'himeji';
  seats[1].state = 'mine';
  await refresh();
  assert.equal(map.office, 'komorebi');
  assert.equal(nodes.submit.hidden, true);
});

test('自分の着席中のオフィスだけを読み込み、座席更新では同じビューを使う', async () => {
  for (const office of ['himeji', 'komorebi']) {
    const seats = [{ id: 25 }, { id: 101 }, { id: 124 }];
    const mine = office === 'himeji' ? seats[0] : seats[2];
    mine.state = 'mine';
    let refresh, created = 0, reloads = 0;
    const updates = [], msg = {};
    const watch = runInNewContext(read('app.js') + '\nwatchMySeat', {
      document: { addEventListener() {} }, Blob, EventSource: class { addEventListener() {} },
      setInterval(fn) { refresh = fn; }, location: { reload() { reloads++; } },
      fetch: async url => {
        if (url === '/api/ping') return { ok: true, json: () => enabled };
        assert.equal(url, '/api/seat-map?office=all');
        return { ok: true, json: () => ({ seats, now: 10, kaiju: 42 }) };
      },
    });
    watch((room, seat) => {
      created++;
      assert.equal(room, office);
      assert.equal(seat, mine);
      return { update(data) { updates.push(data); } };
    }, msg);
    await new Promise(resolve => setImmediate(resolve));
    refresh();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(msg.textContent, '');
    assert.equal(created, 1);
    assert.equal(updates.length, 2);
    for (const data of updates) {
      assert.equal(data.now, 10);
      assert.deepEqual(data.seats.map(s => s.id), office === 'himeji' ? [25] : [101, 124]);
      assert.equal(data.kaiju, office === 'himeji' ? 42 : undefined);
    }
    // 別タブのアカウント情報で勤務場所を切り替えたら、古い部屋には描画しない。
    mine.state = 'free';
    seats[office === 'himeji' ? 1 : 0].state = 'mine';
    refresh();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reloads, 1);
    assert.equal(updates.length, 2);
  }
});
