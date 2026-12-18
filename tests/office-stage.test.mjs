// node --test tests/office-stage.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const read = file => readFileSync(new URL('../web/' + file, import.meta.url), 'utf8');
const script = read('app.js') + '\n' + read('office-stage.js');
const all = { seats: [{ id: 1 }, { id: 101, state: 'mine' }], now: 500 };

function setup(options) {
  const elements = [];
  function element() {
    const node = {
      dataset: {}, children: [], classList: { toggle() {} },
      append(...nodes) { this.children.push(...nodes); },
      prepend(...nodes) { this.children.unshift(...nodes); },
      addEventListener(key, fn) { this[key] = fn; },
      setAttribute(key, value) { this[key] = value; },
    };
    elements.push(node);
    return node;
  }
  const root = element();
  const panels = ['himeji', 'komorebi'].map(floor => ({ dataset: { floor } }));
  root.querySelectorAll = () => panels;
  const context = {
    document: { createElement: element, createElementNS: element, removeEventListener() {} },
    fetch: async () => ({ ok: true, json: () => ({ ok: true }) }),
  };
  runInNewContext(script, context);
  // 実際の座席の振り分けを使い、3Dモデルの読み込みだけを任意の順序で完了させる。
  const created = [], ready = {}, updates = [], events = { himeji: [], komorebi: [] };
  const capture = {};
  context.createSeatMap = (panel, { office, admin, canAutoCapture }) => {
    assert.equal(office, panel.dataset.floor);
    capture[office] = canAutoCapture;
    created.push([office, admin]);
    const { promise, resolve } = Promise.withResolvers();
    ready[office] = () => resolve({
      update(local, time, data) { updates.push([office, local.seats, time, data]); },
      refreshTv() { events[office].push('tv'); },
      refreshWorkCounts() { events[office].push('counts'); },
      clearReel() { events[office].push('clear'); },
      socialActivity(event) { events[office].push(event); },
    });
    return promise;
  };
  const stage = context.createOfficeStage(root, options);
  const tab = mode => elements.find(el => el.dataset.office === mode);
  const visible = () => panels.filter(p => !p.hidden).map(p => p.dataset.floor);
  return { stage, tab, visible, created, ready, updates, events, capture };
}

test('こもれび自席から読み込み中に連続で切り替えても、選択中の部屋だけを最新の座席で描く', async () => {
  const { stage, tab, visible, created, ready, updates } = setup({ home: 'komorebi' });
  assert.deepEqual(visible(), ['komorebi']);
  assert.equal(tab('komorebi')['aria-pressed'], 'true');
  const initial = stage.update({ seats: [] }, 100);
  assert.deepEqual(created, [['komorebi', false]]);
  tab('both').click();
  tab('himeji').click();
  const latest = stage.update(all, 510);
  ready.himeji();
  await latest;
  ready.komorebi();
  await initial;
  assert.deepEqual(visible(), ['himeji']);
  assert.deepEqual(updates, [['himeji', [all.seats[0]], 510, all]]);

  tab('both').click();
  await setImmediate();
  assert.deepEqual(visible(), ['himeji', 'komorebi']);
  assert.deepEqual(created, [['komorebi', false], ['himeji', false]]);
  assert.deepEqual(updates.slice(1), [
    ['himeji', [all.seats[0]], 510, all],
    ['komorebi', [all.seats[1]], 510, all],
  ]);
  for (const update of updates) assert.equal(update[3], all);
});

test('管理画面は両室に通知し、同時表示中は直前に選んだ1室だけが自動撮影する', async () => {
  const { stage, tab, created, ready, events, capture } = setup({ admin: true });
  const initial = stage.update(all, 510);
  tab('both').click();
  assert.deepEqual([capture.himeji(), capture.komorebi()], [true, false]);
  stage.refreshTv();
  stage.refreshWorkCounts();
  ready.himeji();
  ready.komorebi();
  await initial;
  tab('komorebi').click();
  const event = { kind: 'REEL_CREATING' };
  stage.clearReel();
  stage.socialActivity(event);
  await setImmediate();
  tab('both').click();
  assert.deepEqual([capture.himeji(), capture.komorebi()], [false, true]);
  assert.deepEqual(created, [['himeji', true], ['komorebi', true]]);
  for (const office of ['himeji', 'komorebi']) {
    assert.deepEqual(events[office], ['tv', 'counts', 'clear', event]);
  }
});
