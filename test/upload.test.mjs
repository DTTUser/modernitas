import assert from 'node:assert/strict';
import { issue, COOKIE } from '../netlify/lib/session.mjs';

process.env.SESSION_SECRET = 'a-long-random-string-for-testing-only-0123456789';
process.env.GITHUB_TOKEN = 'ghp_not_a_real_token';
process.env.GITHUB_REPO = 'terry/modernitas';
process.env.GITHUB_BRANCH = 'main';
const { default: upload } = await import('../netlify/functions/upload.mjs');

let n = 0, fail = 0;
const t = async (name, fn) => { n++; try { await fn(); console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '  ->  ' + e.message); } };

/* Real headers, because the function reads the bytes rather than trusting
   what the browser says the file is. */
const JPG  = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 7)]);
const PNG  = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4, 1), Buffer.from('WEBP'), Buffer.alloc(40, 7)]);
const SVG  = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

let calls = [];
function fakeGitHub(present = []) {
  calls = [];
  return async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : null });
    const p = decodeURIComponent(new URL(url).pathname);
    const m = p.match(/^\/repos\/terry\/modernitas\/contents\/(.+)$/);
    if (m && method === 'GET') {
      return present.includes(m[1])
        ? new Response(JSON.stringify({ path: m[1], sha: 'x', type: 'file', content: '' }), { status: 200 })
        : new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    }
    if (m && method === 'PUT')
      return new Response(JSON.stringify({ content: { sha: 'new' } }), { status: 200 });
    return new Response(JSON.stringify({ message: 'unexpected' }), { status: 500 });
  };
}

const signedIn = () => `${COOKIE}=${issue('terry', process.env.SESSION_SECRET)}`;
const run = async (body, opts = {}, present = []) => {
  globalThis.fetch = fakeGitHub(present);
  const res = await upload(new Request('https://modernitas.co.uk/api/upload', {
    method: opts.method || 'POST',
    headers: opts.cookie === null
      ? { 'content-type': 'application/json' }
      : { 'content-type': 'application/json', cookie: opts.cookie || signedIn() },
    body: JSON.stringify(body),
  }));
  return { res, body: await res.clone().json() };
};
const puts = () => calls.filter((c) => c.method === 'PUT');

console.log('\nadding a picture');

await t('a picture without a session is not committed', async () => {
  const { res } = await run({ name: 'a.jpg', data: JPG.toString('base64') }, { cookie: null });
  assert.equal(res.status, 401);
  assert.equal(puts().length, 0);
});

await t('a jpg lands in assets/img under a tidy name', async () => {
  const { res, body } = await run({ name: 'Terry At His Desk.JPG', data: JPG.toString('base64') });
  assert.equal(res.status, 200);
  assert.equal(body.url, '/assets/img/terry-at-his-desk.jpg');
  assert.equal(puts().length, 1);
});

await t('the bytes are committed once, not encoded twice', async () => {
  await run({ name: 'a.jpg', data: JPG.toString('base64') });
  assert.equal(Buffer.from(puts()[0].body.content, 'base64').equals(JPG), true);
});

await t('a data URL prefix from the browser is stripped', async () => {
  const { res, body } = await run({ name: 'a.png', data: 'data:image/png;base64,' + PNG.toString('base64') });
  assert.equal(res.status, 200);
  assert.equal(body.url, '/assets/img/a.png');
});

await t('webp is allowed', async () => {
  const { body } = await run({ name: 'shot.webp', data: WEBP.toString('base64') });
  assert.equal(body.url, '/assets/img/shot.webp');
});

await t('the extension follows the bytes, not the name', async () => {
  const { body } = await run({ name: 'pretend.webp', data: PNG.toString('base64') });
  assert.equal(body.url, '/assets/img/pretend.png');
});

await t('a second picture of the same name does not replace the first', async () => {
  const { body } = await run({ name: 'photo.jpg', data: JPG.toString('base64') },
    {}, ['assets/img/photo.jpg']);
  assert.equal(body.url, '/assets/img/photo-2.jpg');
});

console.log('\nwhat is refused');

await t('an svg is refused however it is named', async () => {
  const { res, body } = await run({ name: 'nice.png', data: SVG.toString('base64') });
  assert.equal(res.status, 400);
  assert.match(body.error, /jpg, png or webp/);
  assert.equal(puts().length, 0);
});

await t('anything over 2 MB is refused', async () => {
  const big = Buffer.concat([JPG, Buffer.alloc(2 * 1024 * 1024, 1)]);
  const { res, body } = await run({ name: 'big.jpg', data: big.toString('base64') });
  assert.equal(res.status, 413);
  assert.match(body.error, /2 MB/);
  assert.equal(puts().length, 0);
});

await t('an empty body is refused', async () => {
  const { res } = await run({ name: 'a.jpg', data: '' });
  assert.equal(res.status, 400);
  assert.equal(puts().length, 0);
});

await t('a name that tries to climb out cannot', async () => {
  const { body } = await run({ name: '../../netlify.toml', data: JPG.toString('base64') });
  assert.ok(body.url.startsWith('/assets/img/'), body.url);
  assert.equal(/\.\./.test(body.url), false);
});

await t('GET is refused', async () => {
  globalThis.fetch = fakeGitHub();
  const res = await upload(new Request('https://modernitas.co.uk/api/upload', {
    method: 'GET', headers: { cookie: signedIn() },
  }));
  assert.equal(res.status, 405);
  assert.equal(puts().length, 0);
});

await t('nothing is cached', async () => {
  const { res } = await run({ name: 'a.jpg', data: JPG.toString('base64') });
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

console.log('\n' + (fail ? fail + ' of ' + n + ' FAILED' : 'all ' + n + ' passed'));
process.exit(fail ? 1 : 0);
