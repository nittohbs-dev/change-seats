'use strict';
// The signing key arrives via an anonymous pipe, never a command-line argument.
const { createPrivateKey, randomUUID, sign } = require('node:crypto');
const { readFileSync } = require('node:fs');
const avatars = ['nukumo', 'momone', 'shizuku', 'komugi', 'ren', 'marin'];
const costumes = ['none', 'chef', 'suit', 'ninja'];
const events = new Set(['REEL_SCRIPT', 'REEL_CREATING', 'REEL_EDITING', 'REEL_PUBLISHING',
  'REEL_PUBLISHED', 'REEL_FAILED', 'REEL_STOPPED', 'UNKNOWN', 'REEL_ANALYZING', 'REEL_ANALYZED']);

function validMember({ avatar, seatId }) {
  return avatars.includes(avatar) && Number.isSafeInteger(seatId) &&
    ((seatId >= 1 && seatId <= 24) || (seatId >= 101 && seatId <= 124));
}

async function request(kind, seatId, avatar) {
  const list = kind === 'workers';
  const tv = kind === 'tv';
  if (!list && !tv && (!events.has(kind) || !validMember({ avatar, seatId }))) throw Error();
  const [secret, bodyLine, extra] = readFileSync(0, 'utf8').trim().split(/\r?\n/);
  if (!secret || extra !== undefined || tv !== !!bodyLine) throw Error();
  const url = '/api/instagram/office/' + (list ? 'workers' : tv ? 'tv' : 'event');
  const body = list ? '{"office":"all"}' : tv ? bodyLine : JSON.stringify({ avatar, seatId, kind });
  if (tv) {
    if (Buffer.byteLength(body) > 1024 * 1024) throw Error();
    const data = JSON.parse(body);
    if (data.account !== 'nbstest_y' || !Array.isArray(data.posts) || !data.posts.length ||
        data.posts.length > 3 || data.posts.some(p => p.kind !== 'REEL')) throw Error();
  }
  const nonce = randomUUID(), time = String(Math.floor(Date.now()/1000));
  const key = createPrivateKey({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' });
  const message = ['office-scene-v1', 'POST', url, time, nonce, body].join('\n');
  const signature = sign(null, Buffer.from(message), key).toString('base64');
  const response = await fetch('https://seats.nittohbs.com' + url, {
    method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(tv ? 6500 : 12000),
    headers: { 'Content-Type':'application/json', 'Cache-Control':'no-cache', 'X-Office-Time':time,
      'X-Office-Nonce':nonce, 'X-Office-Signature':signature }
  });
  if (response.status !== (list ? 200 : 204) || response.headers.get('X-Office-Nonce') !== nonce) throw Error();
  if (list) {
    const members = await response.json();
    if (!Array.isArray(members) || members.length > 48 ||
        members.some(m => !validMember(m) || !costumes.includes(m.costume)) ||
        new Set(members.map(m => m.seatId)).size !== members.length) throw Error();
    console.log(JSON.stringify(members.map(({ seatId, avatar, costume }) => ({ seatId, avatar, costume }))));
  }
}

request(process.argv[2], Number(process.argv[3]), process.argv[4]).catch(() => {
  console.error('OFFICE_UNAVAILABLE'); process.exitCode = 1;
});
