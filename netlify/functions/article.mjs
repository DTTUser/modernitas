/* ---------------------------------------------------------------------------
   POST   /api/article  { title, here, intro, full }   a new article
   DELETE /api/article  { path, sha }                  remove one

   An article is a single file in content/articles/. build.mjs reads the
   directory and orders it by the 'order' in each file's front matter, so
   there is no separate index to keep in step and adding one is a single
   write. That is why this is simpler than the September spec assumed.

   The whole article arrives in one go rather than being created empty and
   filled in afterwards, so there is never a moment when the Articles page
   carries a heading with nothing under it.

   'here' is Terry's choice in plain words: an article written here carries
   the full piece behind a "Read the full article" switch, and one published
   elsewhere is an introduction with a link out and nothing behind it. He is
   never shown the words 'kind', 'page' or 'link'.
--------------------------------------------------------------------------- */

import { requireSession } from '../lib/session.mjs';
import { client, isConfigured, GitHubError } from '../lib/github.mjs';
import * as FM from '../lib/frontmatter.mjs';
import { isArticle, slugifyFilename } from '../lib/paths.mjs';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const DIR = 'content/articles';
const MAX_TITLE = 200;
const MAX_BODY  = 200 * 1024;

const fail = (e) => {
  if (e instanceof GitHubError) {
    if (e.status === 404) return json({ error: 'that article is not there' }, 404);
    if (e.status === 409 || e.status === 422)
      return json({ error: 'someone else changed the articles while you had this open. Reload and try again.' }, 409);
    if (e.status === 401 || e.status === 403)
      return json({ error: 'the site would not accept the change. Michael needs to look at it.' }, 502);
    return json({ error: 'the change could not be saved just now. Try again in a moment.' }, 502);
  }
  return json({ error: 'something went wrong' }, 500);
};

/* What is already in the directory decides both the next position and the
   filename, so a second article called the same thing does not land on top
   of the first one. */
async function existing(gh) {
  try {
    const files = (await gh.list(DIR)).filter((f) => f.type === 'file' && isArticle(f.path));
    const orders = await Promise.all(files.map(async (f) =>
      Number(FM.get(FM.parse((await gh.get(f.path)).text), 'order') ?? 0) || 0));
    return { names: new Set(files.map((f) => f.name)), maxOrder: orders.length ? Math.max(...orders) : 0 };
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return { names: new Set(), maxOrder: 0 };
    throw e;
  }
}

function filenameFor(title, order, taken) {
  const stem = slugifyFilename(`${title}.md`).replace(/\.md$/, '') || 'article';
  const pad = String(order).padStart(2, '0');
  let name = `${pad}-${stem}.md`;
  let n = 2;
  while (taken.has(name)) name = `${pad}-${stem}-${n++}.md`;
  return name;
}

export default async (req) => {
  if (!requireSession(req)) return json({ error: 'not signed in' }, 401);
  if (!isConfigured()) return json({ error: 'the editor is not configured' }, 503);
  if (req.method !== 'POST' && req.method !== 'DELETE')
    return json({ error: 'method not allowed' }, 405);

  let payload;
  try { payload = await req.json(); } catch { payload = null; }
  if (!payload || typeof payload !== 'object') return json({ error: 'nothing to do' }, 400);

  const gh = client();

  /* ------------------------------------------------------------- remove */
  if (req.method === 'DELETE') {
    const { path: filePath, sha } = payload;
    if (!isArticle(filePath)) return json({ error: 'not an article' }, 400);
    if (!sha || typeof sha !== 'string') return json({ error: 'reload the page and try again' }, 400);

    try {
      const file = await gh.get(filePath);
      const title = FM.get(FM.parse(file.text), 'title') || filePath.replace(`${DIR}/`, '');
      await gh.remove({ path: filePath, sha, message: `Removed the ${title} article` });
      return json({ removed: true });
    } catch (e) { return fail(e); }
  }

  /* ------------------------------------------------------------- create */
  const title = String(payload.title ?? '').replace(/[\r\n]+/g, ' ').trim();
  const intro = typeof payload.intro === 'string' ? payload.intro : '';
  const full  = typeof payload.full  === 'string' ? payload.full  : '';
  const here  = payload.here === true;

  if (!title) return json({ error: 'the article needs a title' }, 400);
  if (title.length > MAX_TITLE) return json({ error: 'that title is too long' }, 400);
  if (!intro.trim()) return json({ error: 'the article needs an introduction' }, 400);
  if (intro.length + full.length > MAX_BODY) return json({ error: 'that article is too long to save' }, 413);
  if (here && !full.trim()) return json({ error: 'the full article is empty' }, 400);

  try {
    const { names, maxOrder } = await existing(gh);
    const order = maxOrder + 1;
    const name = filenameFor(title, order, names);
    const filePath = `${DIR}/${name}`;

    const body = here
      ? `${intro.trim()}\n\n<!-- full article -->\n\n${full.trim()}\n`
      : `${intro.trim()}\n`;

    const text = `---\ntitle: ${title}\norder: ${order}\n---\n\n${body}`;

    /* No sha: the Contents API only creates when there is nothing there, so
       this cannot quietly overwrite an article that already exists. */
    const res = await gh.put({ path: filePath, text, message: `Added the ${title} article` });

    return json({ created: true, path: filePath, sha: res.content?.sha || null, order });
  } catch (e) { return fail(e); }
};

export const config = { path: '/api/article' };
