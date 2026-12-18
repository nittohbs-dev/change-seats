// node tools/test-office-team.mjs （Playwright と Edge が必要）。静的ファイルだけを使うオフラインの動作確認。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
let browser;
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }); });
after(async () => { await browser?.close(); });

async function open(t) {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  const errors = [];
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const url = route.request().url();
    if (url === 'https://test.invalid/')
      return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    const file = url.match(/^https:\/\/test\.invalid\/static\/(office-[a-z-]+\.js)$/);
    if (file) return route.fulfill({ contentType: 'text/javascript',
      body: await readFile(new URL('../web/' + file[1], import.meta.url)) });
    errors.push(url);
    return route.abort();
  });
  await page.goto('https://test.invalid/');
  await page.clock.install({ time: new Date('2026-12-17T01:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-17T01:00:05Z'));
  await page.evaluate(async () => {
    const { createInstagramTask } = await import('/static/office-instagram.js');
    const { taskPaperLevel } = await import('/static/office-paperwork.js');
    const { photograph } = await import('/static/office-shutter.js');
    const $ = selector => document.querySelector('.ig-' + selector);
    const figures = new Map(), focus = [], shots = [];
    for (const character of ['komugi', 'momone', 'nukumo', 'ren']) {
      const id = figures.size + 1;
      const speech = document.createElement('div');
      document.body.append(speech);
      figures.set(id, { deskId: id, character, since: 10, speech, root: { visible: true },
        eyes: { visible: true }, anger: { visible: false }, lids: { visible: false } });
    }
    const jpeg = await new Promise(resolve => document.createElement('canvas').toBlob(resolve, 'image/jpeg'));
    const app = createInstagramTask(document.querySelector('main'), figures, null,
      (f, end) => { if (f || end) focus.push(f?.deskId ?? null); },
      f => photograph(f, async m => { shots.push(m.deskId); return jpeg; }),
      { testing: () => false, routine: () => false, active: () => false, receive() {} }, Date.now);
    window.demo = { $, app, figures, focus, shots,
      papers: () => [...figures.values()].filter(taskPaperLevel).map(f => f.deskId),
      active: () => [...figures.values()].filter(f => f.taskLine || f.tourLine || f.print).map(f => f.deskId) };
    $('start').click();
    $('assignee').value = '3:10';
    $('assignee').onchange();
  });
  return page;
}

test('プロフィールを開いたまま選んだ分身のMBTIだけを更新できる', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    const { openOfficePanel } = await import('/static/office-work.js');
    const { personalityOf } = await import('/static/office-mbti.js');
    const panel = document.createElement('div');
    const member = demo.figures.get(2);
    demo.figures.get(1).personality = personalityOf('INTJ', 'T');
    member.personality = personalityOf('ENFP', 'A');
    const requests = [];
    const view = openOfficePanel(panel, member, {
      fetchPerson: async id => { requests.push(id); return { name: 'あおい', issue: '発表' }; },
    });
    await Promise.resolve();
    const read = () => panel.querySelector('.ow-mbti b').textContent;
    const values = [read()];
    for (const next of [personalityOf('ENFP', 'T'), personalityOf('ENFP'), undefined]) {
      member.personality = next;
      view.refreshMbti();
      values.push(read());
    }
    view.dispose();
    return { requests, values, issue: panel.querySelector('dd').textContent };
  });
  assert.deepEqual(result, { requests: [2], values: ['ENFP-A', 'ENFP-T', 'ENFP', '未設定'], issue: '発表' });
});

test('履歴を開いたまま本日の完了件数とエナドリを更新し、手動更新でも両方を読み直す', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    const { openOfficePanel } = await import('/static/office-work.js');
    const panel = document.createElement('div'), member = demo.figures.get(2);
    let counts = 0, histories = 0;
    member.completedToday = 5;
    const view = openOfficePanel(panel, member, {
      fetchWork: async () => {
        histories++;
        return { avatar: member.character, since: member.since, items: [] };
      },
    }, () => {}, Date.now, null, () => counts++);
    await Promise.resolve();
    const read = () => panel.querySelector('.ow-head small').textContent;
    const before = read();
    member.completedToday++;
    view.refreshCount();
    panel.querySelector('.ow-refresh').click();
    await Promise.resolve();
    view.dispose();
    return { before, after: read(), counts, histories };
  });
  assert.deepEqual(result, { before: '本日 5件完了　エナドリ 1本', after: '本日 6件完了　エナドリ 2本', counts: 1, histories: 2 });
});

test('別の担当が制作に入ると、開いたままの前任者の履歴・件数・エナドリも更新する', async t => {
  const page = await open(t);
  await page.evaluate(async () => {
    const { openOfficePanel } = await import('/static/office-work.js');
    const { watchWorkCounts } = await import('/static/office-work-counts.js');
    const panel = document.createElement('div'), writer = demo.figures.get(2);
    document.body.append(panel);
    writer.completedToday = 1;
    let items = [];
    const view = openOfficePanel(panel, writer, {
      fetchWork: async () => ({ avatar: writer.character, since: writer.since, items }),
    }, () => {}, Date.now);
    await Promise.resolve();
    const watcher = watchWorkCounts(demo.figures, async () => ({
      day: '2026-12-17', counts: [{ seatId: 2, avatar: writer.character, since: writer.since, completed: 3 }],
    }), Date.now, view.refreshCount);
    items = ['REEL_PLANNED', 'REEL_SCRIPTED'].map(kind => ({ id: kind, kind, at: Date.now() }));
    const event = { seatId: 1, avatar: demo.figures.get(1).character, kind: 'REEL_CREATING' };
    watcher.notify(event);
    view.notify(event);
  });
  await page.clock.runFor(500);
  assert.equal(await page.locator('.ow-head small').textContent(), '本日 3件完了　エナドリ 1本');
  assert.deepEqual(await page.locator('.ow-text').allTextContents(), ['リールの企画ができました！', 'リールの台本ができました！']);
});

test('撮影動作だけの見本は選んだ1席で12秒間。撮影も投稿も通知も行わない', async t => {
  const page = await open(t);
  const result = await page.evaluate(async () => {
    const { updateShot } = await import('/static/office-shutter.js');
    const { $, figures, focus, shots } = demo;
    $('shot-demo').click();
    const member = figures.get(3);
    const start = performance.now();
    const lines = [0, 4000, 7000, 12000].map(ms => {
      updateShot(member, start + ms);
      return member.remoteShot?.line ?? null;
    });
    return { lines, shots, focus, hidden: $('card').hidden, events: $('events').children.length };
  });
  assert.deepEqual(result.focus, [3]);
  assert.deepEqual(result.shots, []);
  assert.equal(result.events, 0);
  assert.equal(result.hidden, true);
  assert.deepEqual(result.lines, ['見本 ｜ オフィスを撮影中', '見本 ｜ カシャッ！', '見本 ｜ 撮れた写真を確認中', null]);
});

test('同じキャラの席が複数あるときも別席を使い、人数に応じて兼務する', async t => {
  const page = await open(t);
  const teams = await page.evaluate(async () => {
    const { demoTeam } = await import('/static/office-tour.js');
    const list = ['ren', 'ren', 'ren', 'ren', 'momone', 'komugi', 'nukumo'].map((id, i) => ({ actor: { id }, id: i }));
    return [1, 2, 3, 4, 7].map(n => demoTeam(list[0], list.slice(0, n)).map(p => p.id));
  });
  assert.deepEqual(teams[0], [0, 0, 0, 0]);
  assert.deepEqual(teams[1], [0, 1, 1, 0]);
  assert.equal(new Set(teams[2]).size, 3);
  assert.equal(teams[2][1], teams[2][3]);
  assert.deepEqual(teams[3].sort(), [0, 1, 2, 3]);
  assert.deepEqual(teams[4].sort(), [0, 4, 5, 6]);
});

test('模擬投稿は4人で引き継ぎ、選んだ写真の名乗りと担当一覧を履歴に残す', async t => {
  const page = await open(t);
  await page.evaluate(() => demo.$('create').click());
  assert.deepEqual(await page.evaluate(() => [demo.active(), demo.papers()]), [[3], []]);
  await page.clock.runFor(12000);
  const result = await page.evaluate(() => {
    const { $, active, focus, shots } = demo;
    $('feed-tab').click();
    $('post-list button').click();
    return { active: active(), focus, shots, caption: $('result').textContent, credits: $('credits').textContent,
      log: [...document.querySelectorAll('.ig-event small')].map(el => el.textContent) };
  });
  assert.deepEqual(result.shots, [3]);
  assert.deepEqual(result.focus.slice(0, 4).sort(), [1, 2, 3, 4]);
  assert.equal(result.focus.at(-1), null);
  assert.deepEqual(result.active, []);
  assert.match(result.caption, /ぬくもです。/);
  assert.match(result.credits, /撮影 ぬくも（席3）.*原稿.*投稿.*分析/);
  assert.equal(result.log.length, 5);
  assert.ok(result.log.every(text => /（席[1-4]）.*テスト/.test(text)));
});

test('7場面では原稿へ飛んでも指定の席から1枚だけ撮影し、担当交代で前任の吹き出しを消す', async t => {
  const page = await open(t);
  await page.evaluate(() => { demo.$('tour-start').click(); demo.$('track').children[2].click(); });
  assert.deepEqual(await page.evaluate(() => demo.papers()), []);
  await page.clock.runFor(1450);
  const result = await page.evaluate(() => {
    const { $, active, focus, shots } = demo;
    const caption = $('tour-detail').textContent;
    const steps = [0, 1, 2, 3, 4, 5, 6].map(i => {
      $('track').children[i].click();
      return active();
    });
    $('next').click();
    return { steps, shots, caption, end: active(), last: focus.at(-1) };
  });
  const [analyst, photographer, writer, publisher] = result.steps;
  assert.deepEqual(result.shots, [3]);
  assert.deepEqual(photographer, [3]);
  assert.deepEqual([analyst, photographer, writer, publisher].flat().sort(), [1, 2, 3, 4]);
  assert.deepEqual(result.steps.slice(4), [analyst, analyst, writer]);
  assert.match(result.caption, /ぬくもです。/);
  assert.deepEqual(result.end, []);
  assert.equal(result.last, null);
});

test('撮影中に別の担当が席を離れたら、カメラ・吹き出し・写真の表示を片付ける', async t => {
  const page = await open(t);
  await page.evaluate(() => {
    const { $, figures, app } = demo;
    $('tour-start').click();
    $('track').children[1].click();
    figures.delete(2);
    app.refreshRoster();
  });
  await page.clock.runFor(5000);
  const result = await page.evaluate(() => [demo.shots, demo.active(), demo.$('tour').hidden, demo.$('alert').hidden]);
  assert.deepEqual(result, [[], [], true, false]);
});

test('パネルなしの再生も担当を追い、終了時は元の視点へ戻す', async t => {
  const page = await open(t);
  await page.evaluate(() => demo.$('desk-demo').click());
  await page.clock.runFor(35000);
  const result = await page.evaluate(() => [demo.shots, demo.active(), demo.focus, demo.$('card').hidden]);
  const [analyst, photo, writer, publisher] = result[2];
  assert.deepEqual([analyst, photo, writer, publisher].sort(), [1, 2, 3, 4]);
  assert.deepEqual(result, [[3], [], [analyst, 3, writer, publisher, analyst, analyst, writer, null], true]);
});

test('模擬投稿の途中で同じ席が別の人に替わっても写真や業務を引き継がない', async t => {
  const page = await open(t);
  await page.evaluate(() => demo.$('create').click());
  await page.clock.runFor(3000);
  await page.evaluate(() => {
    const { figures, app } = demo;
    figures.set(3, { ...figures.get(3), since: 15 });
    app.refreshRoster();
  });
  await page.clock.runFor(10000);
  const result = await page.evaluate(() => [demo.active(), demo.$('report').hidden, demo.$('feed-tab span').textContent,
    demo.$('alert').hidden, document.querySelectorAll('.ig-print').length]);
  assert.deepEqual(result, [[], true, '0', false, 0]);
});

test('受信した進捗はキャラが同じでも活動欄で席ごとに区別できる', async t => {
  const page = await open(t);
  const result = await page.evaluate(() => {
    const { app, figures } = demo;
    const at = Date.now();
    figures.get(2).character = 'komugi';
    app.receive({ id: 'one', kind: 'PHOTO', at, seatId: 1, avatar: 'komugi' }, at);
    app.receive({ id: 'two', kind: 'WRITING', at, seatId: 2, avatar: 'komugi' }, at);
    app.updateActivity(at);
    return { log: [...document.querySelectorAll('.ig-event small')].map(el => el.textContent),
      tasks: [1, 2].map(id => figures.get(id).notice?.kind) };
  });
  assert.deepEqual(result.tasks, ['PHOTO', 'WRITING']);
  assert.deepEqual(await page.evaluate(() => demo.papers()), [2]);
  assert.match(result.log[0], /こむぎ（席2）.*Instagram/);
  assert.match(result.log[1], /こむぎ（席1）.*Instagram/);
});
