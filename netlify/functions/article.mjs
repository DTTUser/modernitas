/* ---------------------------------------------------------------------------
   POST   /api/article  { title, here, intro, full }   a new article
   POST   /api/article  { move: 'up'|'down', path }     change its position
   DELETE /api/article  { path, sha }                  remove one

   An article is a single file in content/articles/. build.mjs reads the
   directory and orders it by the 'order' in each file's front matter, so
   there is no separate index to keep in step and adding one is a single
   write. That is why this is simpler than the September spec assumed.

   The whole article arrives in one go rather than being created empty and
   filled in afterwards, so there is never a moment when the Articles page
   carries a heading with nothing under it.

   A new article goes to the TOP. The articles are the reason to come back
   to the site, and the bottom of a list of eight is where a new piece goes
   to not be read. Everything else shifts down one, in the same commit, so
   the positions stay 1 to n and the number on screen always means what it
   says.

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
    const rows = await Promise.all(files.map(async (f) => {
      const file = await gh.get(f.path);
      const doc = FM.parse(file.text);
      return {
        path: f.path, name: f.name, sha: file.sha, doc,
        title: FM.get(doc, 'title') || f.name,
        order: Number(FM.get(doc, 'order') ?? 0) || 0,
      };
    }));
    rows.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
    return { rows, names: new Set(files.map((f) => f.name)) };
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return { rows: [], names: new Set() };
    throw e;
  }
}

/* One file rewritten with a new position and nothing else touched. */
function withOrder(row, order) {
  FM.set(row.doc, 'order', String(order));
  return { path: row.path, text: FM.serialise(row.doc) };
}

/* The eight files Terry sent carry a number in front of the name, from
   when the order was the order they were imported in. Position now lives in
   the front matter and moves when he moves an article, so a number in the
   filename would start telling lies the first time he used Move up. New
   files are named after the article and nothing else. */
function filenameFor(title, taken) {
  const stem = slugifyFilename(`${title}.md`).replace(/\.md$/, '') || 'article';
  let name = `${stem}.md`;
  let n = 2;
  while (taken.has(name)) name = `${stem}-${n++}.md`;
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

      /* Removing used to go through the Contents API, which checked the sha
         for us and refused a stale write. This goes through the git data
         API so that the renumbering rides in the same commit, and that has
         no such check, so it is made here instead. */
      if (sha !== file.sha)
        return json({ error: 'someone else changed this article while you had it open. Reload and try again.' }, 409);

      const title = FM.get(FM.parse(file.text), 'title') || filePath.replace(`${DIR}/`, '');

      /* Taking one out leaves a hole in the numbering, and the number is on
         screen as "Position", so the survivors are renumbered in the same
         commit. Otherwise the second article in his list tells him it is
         the third. */
      const { rows } = await existing(gh);
      const left = rows.filter((r) => r.path !== filePath);
      const files = [{ path: filePath, delete: true }];
      left.forEach((row, i) => { if (row.order !== i + 1) files.push(withOrder(row, i + 1)); });

      await gh.commitFiles({ files, message: `Removed the ${title} article` });
      return json({ removed: true });
    } catch (e) { return fail(e); }
  }

  /* --------------------------------------------------------------- move */
  if (payload.move === 'up' || payload.move === 'down') {
    const filePath = payload.path;
    if (!isArticle(filePath)) return json({ error: 'not an article' }, 400);

    try {
      const { rows } = await existing(gh);
      const i = rows.findIndex((r) => r.path === filePath);
      if (i === -1) return json({ error: 'that article is not there' }, 404);

      const j = payload.move === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= rows.length) return json({ unchanged: true, reason: 'end' });

      /* Swapping the two positions is the whole operation, and both files
         go in one commit so the list is never briefly holding two articles
         at the same position. */
      const a = rows[i], b = rows[j];
      await gh.commitFiles({
        files: [withOrder(a, b.order), withOrder(b, a.order)],
        message: `Moved the ${a.title} article ${payload.move}`,
      });
      return json({ moved: true });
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
    const { rows, names } = await existing(gh);
    const name = filenameFor(title, names);
    const filePath = `${DIR}/${name}`;

    const body = here
      ? `${intro.trim()}\n\n<!-- full article -->\n\n${full.trim()}\n`
      : `${intro.trim()}\n`;

    const text = `---\ntitle: ${title}\norder: 1\n---\n\n${body}`;

    /* The new one is 1 and everybody else moves down, all in one commit, so
       the list is never half renumbered. */
    const files = [{ path: filePath, text }];
    rows.forEach((row, i) => files.push(withOrder(row, i + 2)));

    await gh.commitFiles({ files, message: `Added the ${title} article` });
    const written = await gh.get(filePath);

    return json({ created: true, path: filePath, sha: written.sha, order: 1 });
  } catch (e) { return fail(e); }
};

export const config = { path: '/api/article' };
