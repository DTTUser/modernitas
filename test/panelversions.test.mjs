import assert from 'node:assert/strict';
import { issue, COOKIE } from '../netlify/lib/session.mjs';

process.env.SESSION_SECRET = 'a-long-random-string-for-testing-only-0123456789';
process.env.GITHUB_TOKEN = 'ghp_not_a_real_token';
process.env.GITHUB_REPO = 'terry/modernitas';
process.env.GITHUB_BRANCH = 'main';
const { default: versions } = await import('../netlify/functions/versions.mjs');

let n = 0, fail = 0;
const t = async (name, fn) => { n++; try { await fn(); console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '  ->  ' + e.message); } };

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const PAGE = 'content/01-home.md';
const DATA = 'content/home.data.json';

const pageNow = '---\ntitle: Home\nslug: home\n---\n\nNow.\n';
const pageOld = '---\ntitle: Home\nslug: home\n---\n\nThen.\n';
const dataNow = JSON.stringify({ headline: 'The new headline.', label: 'IMIT' }, null, 2) + '\n';
const dataOld = JSON.stringify({ headline: 'The old headline.', label: 'IMIT' }, null, 2) + '\n';

let blobs = [], trees = [], puts = [];
function stub() {
  blobs = []; trees = []; puts = [];
  return async (url, init = {}) => {
    const u = new URL(url); const p = u.pathname; const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    const ok = (b) => new Response(JSON.stringify(b), { status: 200 });

    /* Two different histories, so the merge and the sort can be seen. */
    if (p.endsWith('/commits')) {
      const path = u.searchParams.get('path');
      if (path === PAGE) return ok([
        { sha: 'aaa1111', commit: { committer: { date: '2026-12-20T10:00:00Z' }, message: 'Edited the Home page' } },
      ]);
      return ok([
        /* the same commit came back on both files, and one the page never saw */
        { sha: 'aaa1111', commit: { committer: { date: '2026-12-20T10:00:00Z' }, message: 'Edited the Home page' } },
        { sha: 'bbb2222', commit: { committer: { date: '2026-12-28T09:00:00Z' }, message: 'Edited the Home page' } },
      ]);
    }

    if (p.endsWith('/git/ref/heads/main')) return ok({ object: { sha: 'head' } });
    if (p.includes('/git/commits/') && method === 'GET') return ok({ tree: { sha: 'tree' } });
    if (p.endsWith('/git/blobs') && method === 'POST') {
      blobs.push(Buffer.from(body.content, 'base64').toString('utf8'));
      return ok({ sha: 'blob-' + blobs.length });
    }
    if (p.endsWith('/git/trees') && method === 'POST') {
      trees.push(body.tree.map((x) => x.path)); return ok({ sha: 'newtree' });
    }
    if (p.endsWith('/git/commits') && method === 'POST') return ok({ sha: 'commit' });
    if (p.includes('/git/refs/heads/') && method === 'PATCH') return ok({});

    if (method === 'PUT') { puts.push(body); return ok({ content: { sha: 'sha-new' } }); }

    const at = u.searchParams.get('ref');
    const old = at && at !== 'main';
    if (p.includes('/contents/' + PAGE))
      return ok({ path: PAGE, sha: old ? 'p-old' : 'p-now', type: 'file', content: b64(old ? pageOld : pageNow) });
    if (p.includes('/contents/' + DATA))
      return ok({ path: DATA, sha: old ? 'd-old' : 'd-now', type: 'file', content: b64(old ? dataOld : dataNow) });

    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
  };
}

const signedIn = () => `${COOKIE}=${issue('terry', process.env.SESSION_SECRET)}`;
const run = async (req) => {
  const real = globalThis.fetch; globalThis.fetch = stub();
  try { return await versions(req); } finally { globalThis.fetch = real; }
};
const get = (qs) => new Request('https://modernitas.co.uk/api/versions' + qs, { headers: { cookie: signedIn() } });
const post = (body) => new Request('https://modernitas.co.uk/api/versions', {
  method: 'POST', headers: { cookie: signedIn(), 'content-type': 'application/json' },
  body: JSON.stringify(body) });
const wrote = () => {
  const out = {}; (trees[trees.length - 1] || []).forEach((p, i) => { out[p] = blobs[i]; }); return out;
};

console.log('\nthe history of a page that keeps words in a data file');

await t('a save that touched only the headline is still in the list', async () => {
  const d = await (await run(get('?path=' + PAGE))).json();
  assert.deepEqual(d.versions.map((v) => v.sha), ['bbb2222', 'aaa1111']);
});

await t('one commit touching both files is listed once', async () => {
  const d = await (await run(get('?path=' + PAGE))).json();
  assert.equal(d.versions.filter((v) => v.sha === 'aaa1111').length, 1);
});

await t('newest first, so the live one is named correctly', async () => {
  const d = await (await run(get('?path=' + PAGE))).json();
  assert.equal(d.current, 'bbb2222');
});

console.log('\nputting one back');

await t('both files go back, in one commit', async () => {
  const res = await run(post({ path: PAGE, sha: 'aaa1111' }));
  const d = await res.json();
  assert.equal(res.status, 200);
  assert.equal(d.restored, true);
  assert.equal(trees.length, 1, 'one commit');
  const w = wrote();
  assert.match(w[PAGE], /Then\./);
  assert.match(w[DATA], /The old headline\./);
});

await t('the studio is given both new shas so it can save again', async () => {
  const d = await (await run(post({ path: PAGE, sha: 'aaa1111' }))).json();
  assert.ok(d.sha);
  assert.ok(d.panelSha);
});

await t('a page with no data file behind it still uses the simple path', async () => {
  const res = await run(post({ path: 'content/02-about.md', sha: 'aaa1111' }));
  /* 02-about.md is not in the stub, so this is a 404 rather than a commit:
     what matters is that it never reached commitFiles. */
  assert.equal(trees.length, 0);
  assert.equal([200, 404, 502].includes(res.status), true, 'status ' + res.status);
});

await t('a made-up version is refused before anything is written', async () => {
  const res = await run(post({ path: PAGE, sha: 'nonsense!' }));
  assert.equal(res.status, 400);
  assert.equal(trees.length, 0);
  assert.equal(puts.length, 0);
});

console.log('\n' + (fail ? fail + ' of ' + n + ' FAILED' : 'all ' + n + ' passed'));
process.exit(fail ? 1 : 0);
