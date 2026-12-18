import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, verify } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';

const client = readFileSync(new URL('../tools/reels/office.cjs', import.meta.url), 'utf8');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const key = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
const require = createRequire(import.meta.url);
const member = seatId => ({ seatId, avatar: 'marin', costume: 'none' });

async function invoke(kind, seatId, roster) {
  const result = {};
  const process = { argv: ['node', 'office.cjs', kind, String(seatId), 'marin'] };
  await runInNewContext(client, {
    process, Buffer, AbortSignal,
    require: id => id === 'node:fs' ? { readFileSync: () => key } : require(id),
    console: { log: data => { result.members = JSON.parse(data); }, error: () => {} },
    fetch: async (url, { method, body, headers }) => {
      result.path = new URL(url).pathname;
      result.body = body;
      const nonce = headers['X-Office-Nonce'];
      const message = ['office-scene-v1', method, result.path, headers['X-Office-Time'], nonce, body].join('\n');
      result.signed = verify(null, Buffer.from(message), publicKey, Buffer.from(headers['X-Office-Signature'], 'base64'));
      return { status: roster ? 200 : 204, headers: new Headers({ 'X-Office-Nonce': nonce }), json: async () => roster };
    }
  });
  return { ...result, failed: process.exitCode === 1 };
}

test('reel client requests and signs the full roster for both offices', async () => {
  const seats = Array.from({ length: 24 }, (_, i) => i + 1);
  const members = [...seats, ...seats.map(n => n + 100)].map(member);
  assert.deepEqual(await invoke('workers', null, members), {
    path: '/api/instagram/office/workers', body: '{"office":"all"}', signed: true, members, failed: false
  });
});

test('reel progress accepts occupied seat ranges and rejects special seats before sending', async () => {
  for (const seatId of [1, 24, 101, 124]) {
    const kind = 'REEL_ANALYZING';
    const response = await invoke(kind, seatId);
    assert.equal(response.failed, false);
    assert.equal(response.signed, true);
    assert.deepEqual(JSON.parse(response.body), { avatar: 'marin', seatId, kind });
  }
  for (const seatId of [0, 25, 100, 101.5, 125]) {
    assert.deepEqual(await invoke('REEL_CREATING', seatId), { failed: true });
    assert.equal((await invoke('workers', null, [member(seatId)])).failed, true);
  }
  assert.equal((await invoke('workers', null, [member(101), member(101)])).failed, true);
});
