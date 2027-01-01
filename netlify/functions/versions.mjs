/* ---------------------------------------------------------------------------
   GET  /api/versions?path=...      the last ten saves of one page
   POST /api/versions { path, sha } put one of them back

   Git gives this away for nothing, which is most of the reason the editor is
   git-backed rather than sitting on a database. Putting a version back is
   itself a save, so nothing is ever destroyed and the trail stays honest:
   the mistake and the correction are both in the history.

   Home and Books are two files, the markdown and the JSON beside it, saved
   as one commit. So their history is the history of both, and a rollback
   puts both back together. Listing only the markdown would hide every save
   that changed nothing but the headline, which is most of them.
--------------------------------------------------------------------------- */

import { requireSession } from '../lib/session.mjs';
import { client, isConfigured, GitHubError } from '../lib/github.mjs';
import * as FM from '../lib/frontmatter.mjs';
import { isPage, isArticle } from '../lib/paths.mjs';
import { panelFor } from '../lib/pagedata.mjs';
import { isArticle as isArt } from '../lib/paths.mjs';

/* Articles have a history for the same reason pages do. */
const editable = (p) => isPage(p) || isArticle(p);

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const fail = (e) => {
  if (e instanceof GitHubError) {
    if (e.status === 404) return json({ error: 'that page is not there' }, 404);
    if (e.status === 409 || e.status === 422)
      return json({ error: 'someone else changed this page while you had it open. Reload and try again.' }, 409);
    return json({ error: 'the site could not be reached just now. Try again in a moment.' }, 502);
  }
  return json({ error: 'something went wrong' }, 500);
};

export default async (req) => {
  if (!requireSession(req)) return json({ error: 'not signed in' }, 401);
  if (!isConfigured()) return json({ error: 'the editor is not configured' }, 503);

  const gh = client();

  if (req.method === 'GET') {
    const wanted = new URL(req.url).searchParams.get('path');
    if (!editable(wanted)) return json({ error: 'not an editable page' }, 400);
    try {
      const spec = panelFor(wanted);
      const lists = [await gh.history(wanted, 10)];
      if (spec) lists.push(await gh.history(spec.data, 10));

      /* One commit touched both files, so the same sha comes back twice. */
      const seen = new Set();
      const versions = lists.flat()
        .filter((c) => (seen.has(c.sha) ? false : seen.add(c.sha)))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))
        .slice(0, 10)
        .map((c) => ({ sha: c.sha, date: c.date, message: c.message }));
      /* The first entry is what is live now, and offering to restore the
         version you are already looking at is just a way of confusing
         somebody. */
      return json({ versions, current: versions.length ? versions[0].sha : null });
    } catch (e) { return fail(e); }
  }

  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  let payload;
  try { payload = await req.json(); } catch { payload = null; }
  if (!payload) return json({ error: 'nothing to restore' }, 400);

  const { path: filePath, sha } = payload;
  if (!editable(filePath)) return json({ error: 'not an editable page' }, 400);
  if (!sha || typeof sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(sha))
    return json({ error: 'that version could not be found' }, 400);

  try {
    const spec = panelFor(filePath);

    /* A file may not have existed at that commit, which is not a failure:
       it simply has nothing to go back to. */
    const at = async (p) => {
      try { return await gh.getAt(p, sha); } catch (e) {
        if (e instanceof GitHubError && e.status === 404) return null;
        throw e;
      }
    };

    const oldPage = await at(filePath);
    if (!oldPage) return json({ error: 'that version could not be found' }, 404);
    const nowPage = await gh.get(filePath);

    const doc = FM.parse(oldPage.text);

    /* Where an article sits is not one of its words. He presses Put this
       back to get the writing he had, not to move the piece up the page,
       and restoring an old position would either shuffle the list under him
       or drop this article onto a number another one already holds. So the
       position it has now is kept. */
    if (isArt(filePath)) {
      const orderNow = FM.get(FM.parse(nowPage.text), 'order');
      if (orderNow !== undefined) {
        FM.set(doc, 'order', orderNow);
        oldPage.text = FM.serialise(doc);
      }
    }
    const title = FM.get(doc, 'title') || filePath.replace(/^content\//, '');
    const what = isArticle(filePath) ? 'article' : 'page';
    const message = `Put the ${title} ${what} back to an earlier version`;

    if (spec) {
      const oldData = await at(spec.data);
      const nowData = await gh.get(spec.data);
      const files = [];
      if (oldPage.text !== nowPage.text) files.push({ path: filePath, text: oldPage.text });
      if (oldData && oldData.text !== nowData.text) files.push({ path: spec.data, text: oldData.text });
      if (!files.length) return json({ unchanged: true, sha: nowPage.sha });

      await gh.commitFiles({ files, message });
      const after = await gh.get(filePath);
      const afterData = await gh.get(spec.data);
      return json({ restored: true, sha: after.sha, panelSha: afterData.sha });
    }

    if (oldPage.text === nowPage.text) return json({ unchanged: true, sha: nowPage.sha });

    const res = await gh.put({
      path: filePath, text: oldPage.text, sha: nowPage.sha, message,
    });
    return json({ restored: true, sha: res.content?.sha || null });
  } catch (e) { return fail(e); }
};

export const config = { path: '/api/versions' };
