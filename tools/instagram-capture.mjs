// stdinに座席と担当のJSONを1件受け取り、stdoutへJPEGを1枚だけ返す。
// Edgeはこの撮影専用の一時プロファイルで起動する。AWS・Metaへの通信はJava側だけで行う。
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { avatarOf, costumeOf } from '../web/office-avatar.js';
import { KOMOREBI_SEATS } from '../web/komorebi-layout.js';

const web = resolve(import.meta.dirname, '../web');
const three = process.env.SEAT_IG_THREE_DIR || join(import.meta.dirname, 'node_modules', 'three');
const addons = new Set([
  'loaders/GLTFLoader.js', 'controls/OrbitControls.js', 'renderers/CSS2DRenderer.js',
  'libs/meshopt_decoder.module.js', 'environments/RoomEnvironment.js',
  'utils/SkeletonUtils.js', 'utils/BufferGeometryUtils.js', 'geometries/RoundedBoxGeometry.js',
]);
const contentTypes = { js: 'text/javascript', glb: 'model/gltf-binary', json: 'application/json', webp: 'image/webp' };

async function bounded(stream, limit) {
  let length = 0;
  const chunks = [];
  for await (const bytes of stream) {
    length += bytes.length;
    if (length > limit) throw Error();
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

async function readPhotoRequest() {
  const { seatId, avatar, workers, fromMs, nowMs, retake = 0 } = JSON.parse(await bounded(process.stdin, 8192));
  if (!Number.isInteger(retake) || retake < 0 || retake > 3) throw Error();
  if (fromMs !== undefined || nowMs !== undefined) {
    if (!Number.isSafeInteger(nowMs) || !Number.isSafeInteger(fromMs) || fromMs < 0 ||
        fromMs > nowMs || nowMs - fromMs > 3600000) throw Error();
  }
  if (!Array.isArray(workers) || !workers.length || workers.length > 24 + KOMOREBI_SEATS.length) throw Error();
  const komorebi = new Set(KOMOREBI_SEATS.map(s => s.id));
  const remote = komorebi.has(seatId);
  const seen = new Set();
  // 全員の入力を検証したうえで、撮影者と同じオフィスの人だけをシーンに入れる。
  const seats = workers.map(({ seatId: id, avatar, costume }) => {
    if (!Number.isSafeInteger(id) || ((id < 1 || id > 24) && !komorebi.has(id)) || seen.has(id) ||
        avatar !== avatarOf(avatar) || costume !== costumeOf(costume)) throw Error();
    seen.add(id);
    // 余分な項目はブラウザーに渡さない。
    return { id, avatar, costume };
  }).filter(s => komorebi.has(s.id) === remote);
  if (!seats.some(s => s.id === seatId && s.avatar === avatar)) throw Error();
  const now = nowMs ?? Date.now();
  return { seatId, avatar, seats, fromMs: fromMs ?? now, nowMs: now, retake,
    office: remote ? 'komorebi' : 'himeji' };
}

// 配布元のバージョンはoffice.htmlとそろえる。npmの配置と必要ファイルだけを同じフォルダに置いた配置に対応。
function asset(path) {
  if (/^\/static\/((office|komorebi)-[a-z-]+\.js|office-(layout|seats)\.json|(office|ren|marin)\.glb|himeji-(east|north)\.webp)$/.test(path))
    return join(web, basename(path));
  if (!path.startsWith('/three/')) return;
  const name = path.slice('/three/'.length);
  if (name !== 'three.module.js' && !addons.has(name)) return;
  return existsSync(join(three, 'three.module.js')) ? join(three, basename(name))
    : join(three, name === 'three.module.js' ? 'build' : 'examples/jsm', name);
}

function page({ office, ...photo }, nonce) {
  return `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
  <script nonce="${nonce}" type="importmap">{"imports":{"three":"/three/three.module.js","three/addons/":"/three/"}}</script>
  <div id="office"></div>
  <script nonce="${nonce}" type="module">
    try {
      const { createOfficeView } = await import('/static/office-view.js');
      const body = await createOfficeView(document.querySelector('#office'), {office:'${office}',deskPhoto:${JSON.stringify(photo)}});
      await fetch(location.pathname, {method: 'POST', body});
    } catch {
      await fetch(location.pathname, {method: 'POST'});
    }
  </script>`;
}

async function capture(photo) {
  const edge = ['C:/Program Files (x86)', 'C:/Program Files']
    .map(dir => join(dir, 'Microsoft/Edge/Application/msedge.exe')).find(existsSync);
  if (!edge || !isAbsolute(three) || !existsSync(asset('/three/three.module.js'))) throw Error();
  const nonce = randomBytes(24).toString('hex');
  const key = '/' + randomBytes(32).toString('hex');
  const { promise, resolve: ready, reject: fail } = Promise.withResolvers();
  let origin, host;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    try {
      if (req.headers.host !== host) return res.writeHead(403).end();
      if (req.method === 'GET' && req.url === key) {
        stage = 'page';
        return res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': `default-src 'none'; frame-ancestors 'none'; script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data:`,
        }).end(page(photo, nonce));
      }
      if (req.method === 'POST' && req.url === key && req.headers.origin === origin) {
        stage = 'jpeg';
        const jpeg = await bounded(req, 2 * 1024 * 1024);
        if (req.headers['content-type'] !== 'image/jpeg' || jpeg.readUInt16BE(0) !== 0xffd8 ||
            jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9) throw Error();
        res.writeHead(204).end();
        return ready(jpeg);
      }
      const file = req.method === 'GET' && asset(req.url);
      if (!file) return res.writeHead(404).end();
      const bytes = await readFile(file);
      res.writeHead(200, { 'Content-Type': contentTypes[file.split('.').at(-1)] }).end(bytes);
    } catch {
      res.writeHead(500).end();
      fail();
    }
  });
  const parent = resolve(tmpdir());
  const profile = await mkdtemp(join(parent, 'seat-photo-'));
  const timeout = setTimeout(fail, 48000);
  let browser;
  try {
    await once(server.listen(0, '127.0.0.1'), 'listening');
    server.on('error', fail);
    host = '127.0.0.1:' + server.address().port;
    origin = 'http://' + host;
    browser = spawn(edge, [
      '--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + profile, '--no-first-run',
      '--disable-extensions', '--no-default-browser-check', '--disable-sync', '--disable-background-networking',
      '--disable-component-update', '--disable-component-extensions-with-background-pages', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--enable-gpu', '--enable-unsafe-swiftshader',
      '--no-startup-window', '--edge-skip-compat-layer-relaunch', '--disable-breakpad', '--no-service-autorun',
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    browser.on('error', fail).on('exit', fail);
    browser.stdio[3].on('error', fail);
    browser.stdio[4].on('error', fail).resume();
    // 操作用のポートを開かず、撮影ページのURLも引数や履歴に残さない。
    browser.stdio[3].write(JSON.stringify({ id: 1, method: 'Target.createTarget', params: { url: origin + key } }) + '\0');
    return await promise;
  } finally {
    clearTimeout(timeout);
    server.close();
    server.closeAllConnections();
    if (browser?.pid && browser.exitCode == null && !browser.signalCode) {
      await new Promise(done => {
        const force = setTimeout(() => { browser.kill(); done(); }, 2500);
        browser.once('exit', () => { clearTimeout(force); done(); });
        browser.stdio[3].write('{"id":2,"method":"Browser.close"}\0');
      });
    }
    if (dirname(profile) === parent && basename(profile).startsWith('seat-photo-'))
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

let stage = 'input';
const deadline = setTimeout(() => process.stdin.destroy(Error()), 5000);
try {
  const request = await readPhotoRequest();
  clearTimeout(deadline);
  stage = 'render';
  process.stdout.write(await capture(request));
} catch {
  console.error('Office photo failed: ' + stage);
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
}
