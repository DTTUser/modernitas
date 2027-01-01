import assert from 'node:assert/strict';
import { issue, COOKIE } from '../netlify/lib/session.mjs';

process.env.SESSION_SECRET = 'a-long-random-string-for-testing-only-0123456789';
process.env.GITHUB_TOKEN = 'ghp_not_a_real_token';
process.env.GITHUB_REPO = 'terry/modernitas';
process.env.GITHUB_BRANCH = 'main';
const { default: article } = await import('../netlify/functions/article.mjs');

let n = 0, fail = 0;
const t = async (name, fn) => { n++; try { await fn(); console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '  ->  ' + e.message); } };

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const art = (title, order, body) => `---\ntitle: ${title}\norder: ${order}\n---\n\n${body}`;

let calls = [];
let blobs = [];      /* every file body written through the git data API */
let trees = [];      /* the paths in the tree of each commit */
let entries = [];    /* the same, saying which were deletions */

function fakeGitHub(overrides = {}) {
  calls = []; blobs = []; trees = []; entries = [];
  const files = overrides.files || {
    'content/articles/01-females-in-it.md': art('Females in IT', 1, 'Intro only.\n'),
    'content/articles/02-dead-man-walking.md': art('Dead Man Walking', 2,
      'Short intro.\n\n<!-- full article -->\n\nThe whole piece.\n'),
  };
  return async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    const p = decodeURIComponent(new URL(url).pathname);
    const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
    const notFound = () => new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });

    /* the git data API, which is how several files go in one commit */
    if (p.endsWith('/git/ref/heads/main')) return ok({ object: { sha: 'head-sha' } });
    if (p.includes('/git/commits/') && method === 'GET') return ok({ tree: { sha: 'tree-sha' } });
    if (p.endsWith('/git/blobs') && method === 'POST') {
      blobs.push(Buffer.from(body.content, 'base64').toString('utf8'));
      return ok({ sha: 'blob-' + blobs.length });
    }
    if (p.endsWith('/git/trees') && method === 'POST') {
      trees.push(body.tree.map((t) => t.path));
      /* A deleted entry carries a null sha and no blob, so the mapping from
         path back to content has to skip it. */
      entries.push(body.tree.map((t) => ({ path: t.path, deleted: t.sha === null })));
      return ok({ sha: 'newtree' });
    }
    if (p.endsWith('/git/commits') && method === 'POST') return ok({ sha: 'commit-sha' });
    if (p.includes('/git/refs/heads/') && method === 'PATCH') return ok({ ok: true });

    /* the contents API */
    if (p === '/repos/terry/modernitas/contents/content/articles' && method === 'GET') {
      if (overrides.noDir) return notFound();
      return ok(Object.keys(files).map((f) => ({
        name: f.split('/').pop(), path: f, type: 'file', sha: 'sha-' + f, size: files[f].length })));
    }
    const m = p.match(/^\/repos\/terry\/modernitas\/contents\/(.+)$/);
    if (m && method === 'GET') {
      if (files[m[1]]) return ok({ path: m[1], sha: 'sha-' + m[1], type: 'file', content: b64(files[m[1]]) });
      /* a file written in this test run is readable straight after */
      const made = blobs.find((t) => t.includes('title: ') && m[1].startsWith('content/articles/'));
      if (made && trees.some((paths) => paths.includes(m[1])))
        return ok({ path: m[1], sha: 'written-sha', type: 'file', content: b64(made) });
      return notFound();
    }
    if (m && method === 'PUT') return ok({ content: { sha: 'new-sha' }, commit: { sha: 'commit-sha' } });
    if (m && method === 'DELETE') return ok({ commit: { sha: 'commit-sha' } });
    return new Response(JSON.stringify({ message: 'unexpected ' + p }), { status: 500 });
  };
}

/* What a commit actually wrote, by path. */
const wrote = () => {
  const rows = entries[entries.length - 1] || [];
  const out = {};
  let b = 0;
  rows.forEach((row) => { out[row.path] = row.deleted ? null : blobs[b++]; });
  return out;
};
const orderOf = (text) => Number((/^order:\s*(\d+)/m.exec(text) || [])[1]);

const signedIn = () => `${COOKIE}=${issue('terry', process.env.SESSION_SECRET)}`;
const req = (body, opts = {}) => new Request('https://modernitas.co.uk/api/article', {
  method: opts.method || 'POST',
  headers: opts.cookie === null
    ? { 'content-type': 'application/json' }
    : { 'content-type': 'application/json', cookie: opts.cookie || signedIn() },
  body: JSON.stringify(body),
});

const run = async (body, opts = {}, overrides = {}) => {
  globalThis.fetch = fakeGitHub(overrides);
  const res = await article(req(body, opts));
  return { res, body: await res.clone().json() };
};
const committed = () => trees.length > 0;

console.log('\nadding an article');

await t('adding without a session writes nothing', async () => {
  const { res } = await run({ title: 'X', intro: 'Hello', here: false }, { cookie: null });
  assert.equal(res.status, 401);
  assert.equal(committed(), false);
});

await t('a new article goes to the top, not the bottom', async () => {
  const { res, body } = await run({ title: 'Skills in Demand', intro: 'An intro.', here: false });
  assert.equal(res.status, 200);
  assert.equal(body.order, 1);
  assert.equal(body.path, 'content/articles/skills-in-demand.md');
  assert.match(wrote()['content/articles/skills-in-demand.md'],
    /^---\ntitle: Skills in Demand\norder: 1\n---\n/);
});

await t('everything else shifts down, in the same commit', async () => {
  await run({ title: 'Newest', intro: 'An intro.', here: false });
  const w = wrote();
  assert.equal(orderOf(w['content/articles/newest.md']), 1);
  assert.equal(orderOf(w['content/articles/01-females-in-it.md']), 2);
  assert.equal(orderOf(w['content/articles/02-dead-man-walking.md']), 3);
  assert.equal(trees.length, 1, 'one commit, not three');
});

await t('the shifted files keep their words', async () => {
  await run({ title: 'Newest', intro: 'An intro.', here: false });
  assert.match(wrote()['content/articles/02-dead-man-walking.md'], /The whole piece\./);
  assert.match(wrote()['content/articles/02-dead-man-walking.md'], /<!-- full article -->/);
});

await t('written here carries the full piece behind the marker', async () => {
  const { body } = await run({ title: 'Mine', intro: 'The intro.', full: 'The whole thing.', here: true });
  const text = wrote()[body.path];
  assert.match(text, /<!-- full article -->/);
  assert.match(text, /The whole thing\./);
});

await t('published elsewhere has nothing behind it', async () => {
  const { body } = await run({ title: 'Theirs', intro: 'See the link.', full: 'ignored', here: false });
  const text = wrote()[body.path];
  assert.equal(/<!-- full article -->/.test(text), false);
  assert.equal(/ignored/.test(text), false);
});

await t('a name already taken gets a number, not somebody else\u2019s file', async () => {
  const { body } = await run({ title: 'Females in IT', intro: 'Again.' , here: false },
    {}, { files: { 'content/articles/females-in-it.md': art('Females in IT', 1, 'Original.\n') } });
  assert.equal(body.path, 'content/articles/females-in-it-2.md');
  assert.match(wrote()['content/articles/females-in-it.md'], /Original\./, 'the first one survived');
});

await t('the filename no longer carries a position, which would go stale', async () => {
  const { body } = await run({ title: 'Planning for Change', intro: 'An intro.', here: false });
  assert.equal(body.path, 'content/articles/planning-for-change.md');
});

await t('the first article on a site with no articles directory is order 1', async () => {
  const { res, body } = await run({ title: 'First', intro: 'Hello.', here: false }, {}, { noDir: true });
  assert.equal(res.status, 200);
  assert.equal(body.order, 1);
  assert.deepEqual(trees[0], ['content/articles/first.md']);
});

console.log('\nwhat is refused');

await t('no title', async () => {
  const { res } = await run({ title: '   ', intro: 'Hello.', here: false });
  assert.equal(res.status, 400);
  assert.equal(committed(), false);
});

await t('no introduction', async () => {
  const { res } = await run({ title: 'X', intro: '  ', here: false });
  assert.equal(res.status, 400);
  assert.equal(committed(), false);
});

await t('written here but the full piece is empty', async () => {
  const { res, body } = await run({ title: 'X', intro: 'Hello.', full: '', here: true });
  assert.equal(res.status, 400);
  assert.match(body.error, /full article/);
  assert.equal(committed(), false);
});

await t('a method nobody asked for', async () => {
  globalThis.fetch = fakeGitHub();
  const res = await article(new Request('https://modernitas.co.uk/api/article', {
    method: 'PATCH', headers: { cookie: signedIn() } }));
  assert.equal(res.status, 405);
});

console.log('\nmoving an article');

await t('moving up swaps the two positions, in one commit', async () => {
  const { res, body } = await run({ move: 'up', path: 'content/articles/02-dead-man-walking.md' });
  assert.equal(res.status, 200);
  assert.equal(body.moved, true);
  const w = wrote();
  assert.equal(orderOf(w['content/articles/02-dead-man-walking.md']), 1);
  assert.equal(orderOf(w['content/articles/01-females-in-it.md']), 2);
  assert.equal(trees.length, 1, 'both files in one commit');
});

await t('moving down does the same the other way', async () => {
  await run({ move: 'down', path: 'content/articles/01-females-in-it.md' });
  const w = wrote();
  assert.equal(orderOf(w['content/articles/01-females-in-it.md']), 2);
  assert.equal(orderOf(w['content/articles/02-dead-man-walking.md']), 1);
});

await t('a move keeps the words, and changes only the position', async () => {
  await run({ move: 'up', path: 'content/articles/02-dead-man-walking.md' });
  const text = wrote()['content/articles/02-dead-man-walking.md'];
  assert.match(text, /title: Dead Man Walking/);
  assert.match(text, /<!-- full article -->/);
  assert.match(text, /The whole piece\./);
});

await t('the first one cannot go up and nothing is written', async () => {
  const { res, body } = await run({ move: 'up', path: 'content/articles/01-females-in-it.md' });
  assert.equal(res.status, 200);
  assert.equal(body.unchanged, true);
  assert.equal(committed(), false);
});

await t('the last one cannot go down and nothing is written', async () => {
  const { body } = await run({ move: 'down', path: 'content/articles/02-dead-man-walking.md' });
  assert.equal(body.unchanged, true);
  assert.equal(committed(), false);
});

await t('moving without a session writes nothing', async () => {
  const { res } = await run({ move: 'up', path: 'content/articles/02-dead-man-walking.md' }, { cookie: null });
  assert.equal(res.status, 401);
  assert.equal(committed(), false);
});

await t('only an article can be moved', async () => {
  for (const path of ['content/01-home.md', 'netlify.toml', 'content/articles/../../netlify.toml']) {
    const { res } = await run({ move: 'up', path });
    assert.equal(res.status, 400, 'allowed ' + path);
    assert.equal(committed(), false);
  }
});

await t('a direction nobody asked for is treated as a new article, and refused', async () => {
  const { res } = await run({ move: 'sideways', path: 'content/articles/01-females-in-it.md' });
  assert.equal(res.status, 400);
  assert.equal(committed(), false);
});

console.log('\nremoving an article');

await t('removing without a session deletes nothing', async () => {
  const { res } = await run({ path: 'content/articles/01-females-in-it.md', sha: 'sha-x' },
    { method: 'DELETE', cookie: null });
  assert.equal(res.status, 401);
  assert.equal(committed(), false);
});

await t('removing works and says so in his words', async () => {
  const { res, body } = await run(
    { path: 'content/articles/01-females-in-it.md', sha: 'sha-content/articles/01-females-in-it.md' },
    { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(body.removed, true);
  assert.equal(trees.length, 1);
  assert.ok(trees[0].includes('content/articles/01-females-in-it.md'), 'the file is in the commit');
});

await t('removing closes the gap it leaves behind', async () => {
  await run({ path: 'content/articles/01-females-in-it.md', sha: 'sha-content/articles/01-females-in-it.md' },
    { method: 'DELETE' });
  /* Dead Man Walking was second at order 2, and is now the only one left. */
  assert.equal(orderOf(wrote()['content/articles/02-dead-man-walking.md']), 1);
});

await t('removing the last one renumbers nobody', async () => {
  await run({ path: 'content/articles/02-dead-man-walking.md', sha: 'sha-content/articles/02-dead-man-walking.md' },
    { method: 'DELETE' });
  assert.deepEqual(trees[0], ['content/articles/02-dead-man-walking.md'],
    'the one that went, and nothing else');
});

await t('removing with a stale sha changes nothing', async () => {
  const { res } = await run({ path: 'content/articles/01-females-in-it.md', sha: 'sha-from-yesterday' },
    { method: 'DELETE' });
  assert.equal(res.status, 409);
  assert.equal(committed(), false);
});

await t('only an article can be removed, not a page or anything else', async () => {
  for (const path of ['content/01-home.md', 'netlify.toml', 'content/articles/../../netlify.toml', '']) {
    const { res } = await run({ path, sha: 'x' }, { method: 'DELETE' });
    assert.equal(res.status, 400, 'allowed ' + path);
    assert.equal(committed(), false, 'deleted ' + path);
  }
});

await t('removing without the sha it was loaded at is refused', async () => {
  const { res } = await run({ path: 'content/articles/01-females-in-it.md' }, { method: 'DELETE' });
  assert.equal(res.status, 400);
  assert.equal(committed(), false);
});

await t('nothing is cached', async () => {
  const { res } = await run({ title: 'Cache', intro: 'Hello.', here: false });
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

console.log(fail ? `\n${fail} of ${n} FAILED\n` : `\nall ${n} passed\n`);
process.exit(fail ? 1 : 0);
