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
function fakeGitHub(overrides = {}) {
  calls = [];
  const files = overrides.files || {
    'content/articles/01-females-in-it.md': art('Females in IT', 1, 'Intro only.\n'),
    'content/articles/02-dead-man-walking.md': art('Dead Man Walking', 2,
      'Short intro.\n\n<!-- full article -->\n\nThe whole piece.\n'),
  };
  return async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    const p = decodeURIComponent(new URL(url).pathname);
    const ok = (body) => new Response(JSON.stringify(body), { status: 200 });

    if (p === '/repos/terry/modernitas/contents/content/articles' && (init.method || 'GET') === 'GET') {
      if (overrides.noDir) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      return ok(Object.keys(files).map((f) => ({
        name: f.split('/').pop(), path: f, type: 'file', sha: 'sha-' + f, size: files[f].length })));
    }
    const m = p.match(/^\/repos\/terry\/modernitas\/contents\/(.+)$/);
    if (m && (init.method || 'GET') === 'GET') {
      if (!files[m[1]]) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      return ok({ path: m[1], sha: 'sha-' + m[1], type: 'file', content: b64(files[m[1]]) });
    }
    if (m && init.method === 'PUT') return ok({ content: { sha: 'new-sha' }, commit: { sha: 'commit-sha' } });
    if (m && init.method === 'DELETE') return ok({ commit: { sha: 'commit-sha' } });
    return new Response(JSON.stringify({ message: 'unexpected ' + p }), { status: 500 });
  };
}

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
const puts = () => calls.filter((c) => c.method === 'PUT');
const dels = () => calls.filter((c) => c.method === 'DELETE');

console.log('\nadding an article');

await t('adding without a session writes nothing', async () => {
  const { res } = await run({ title: 'X', intro: 'Hello', here: false }, { cookie: null });
  assert.equal(res.status, 401);
  assert.equal(puts().length, 0);
});

await t('a new article goes after the ones already there', async () => {
  const { res, body } = await run({ title: 'Skills in Demand', intro: 'An intro.', here: false });
  assert.equal(res.status, 200);
  assert.equal(body.order, 3);
  assert.equal(body.path, 'content/articles/03-skills-in-demand.md');
  assert.match(puts()[0].body.content && Buffer.from(puts()[0].body.content, 'base64').toString('utf8'),
    /^---\ntitle: Skills in Demand\norder: 3\n---\n/);
});

await t('written here carries the full piece behind the marker', async () => {
  await run({ title: 'Mine', intro: 'The intro.', full: 'The whole thing.', here: true });
  const text = Buffer.from(puts()[0].body.content, 'base64').toString('utf8');
  assert.match(text, /<!-- full article -->/);
  assert.match(text, /The whole thing\./);
});

await t('published elsewhere has nothing behind it', async () => {
  await run({ title: 'Theirs', intro: 'See the link.', full: 'ignored', here: false });
  const text = Buffer.from(puts()[0].body.content, 'base64').toString('utf8');
  assert.equal(/<!-- full article -->/.test(text), false);
  assert.equal(/ignored/.test(text), false);
});

await t('a title that collides does not land on the other one', async () => {
  const { body } = await run({ title: 'Females in IT', intro: 'Again.', here: false });
  assert.equal(body.path, 'content/articles/03-females-in-it.md');
});

await t('the first article on a site with no articles directory is order 1', async () => {
  const { res, body } = await run({ title: 'First', intro: 'Hello.', here: false }, {}, { noDir: true });
  assert.equal(res.status, 200);
  assert.equal(body.order, 1);
});

await t('a new article is created, never written over an existing one', async () => {
  await run({ title: 'New One', intro: 'Hello.', here: false });
  assert.equal(puts()[0].body.sha, undefined, 'a sha would allow an overwrite');
});

console.log('\nwhat is refused');

await t('no title', async () => {
  const { res } = await run({ title: '   ', intro: 'Hello.', here: false });
  assert.equal(res.status, 400);
  assert.equal(puts().length, 0);
});

await t('no introduction', async () => {
  const { res } = await run({ title: 'X', intro: '  ', here: false });
  assert.equal(res.status, 400);
  assert.equal(puts().length, 0);
});

await t('written here but the full piece is empty', async () => {
  const { res, body } = await run({ title: 'X', intro: 'Hello.', full: '', here: true });
  assert.equal(res.status, 400);
  assert.match(body.error, /full article/);
  assert.equal(puts().length, 0);
});

await t('a method nobody asked for', async () => {
  globalThis.fetch = fakeGitHub();
  const res = await article(new Request('https://modernitas.co.uk/api/article', {
    method: 'PATCH', headers: { cookie: signedIn() } }));
  assert.equal(res.status, 405);
});

console.log('\nremoving an article');

await t('removing without a session deletes nothing', async () => {
  const { res } = await run({ path: 'content/articles/01-females-in-it.md', sha: 'sha-x' },
    { method: 'DELETE', cookie: null });
  assert.equal(res.status, 401);
  assert.equal(dels().length, 0);
});

await t('removing works and says so in his words', async () => {
  const { res, body } = await run(
    { path: 'content/articles/01-females-in-it.md', sha: 'sha-content/articles/01-females-in-it.md' },
    { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(body.removed, true);
  assert.equal(dels().length, 1);
  assert.match(dels()[0].body.message, /^Removed the Females in IT article$/);
});

await t('only an article can be removed, not a page or anything else', async () => {
  for (const path of ['content/01-home.md', 'netlify.toml', 'content/articles/../../netlify.toml', '']) {
    const { res } = await run({ path, sha: 'x' }, { method: 'DELETE' });
    assert.equal(res.status, 400, 'allowed ' + path);
    assert.equal(dels().length, 0, 'deleted ' + path);
  }
});

await t('removing without the sha it was loaded at is refused', async () => {
  const { res } = await run({ path: 'content/articles/01-females-in-it.md' }, { method: 'DELETE' });
  assert.equal(res.status, 400);
  assert.equal(dels().length, 0);
});

await t('nothing is cached', async () => {
  const { res } = await run({ title: 'Cache', intro: 'Hello.', here: false });
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

console.log(fail ? `\n${fail} of ${n} FAILED\n` : `\nall ${n} passed\n`);
process.exit(fail ? 1 : 0);
