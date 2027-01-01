/* ---------------------------------------------------------------------------
   GET /api/content            the list of pages, and the list of articles
   GET /api/content?path=...   one page, split into what Terry may edit and
                               what he may not, or one article, split into
                               its introduction and its full piece

   Every request goes through the session guard first. There is no read-only
   mode: if you are not signed in you are not here.
--------------------------------------------------------------------------- */

import { requireSession } from '../lib/session.mjs';
import { client, isConfigured, GitHubError } from '../lib/github.mjs';
import * as FM from '../lib/frontmatter.mjs';
import { isPage, isArticle } from '../lib/paths.mjs';
import { panelFor, readPanel } from '../lib/pagedata.mjs';

/* build.mjs splits an article here: everything above is the introduction
   shown on the Articles page, everything below sits behind "Read the full
   article". No marker means the piece lives on somebody else's site. */
const FULL_MARK = /<!--\s*full article\s*-->/i;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

/* The keys the studio shows but will not let him change, so the page can
   say "this is page 2 of the navigation" without offering a box to break
   it in. */
const SHOWN_LOCKED = ['slug', 'nav', 'order', 'layout'];

export default async (req) => {
  if (!requireSession(req)) return json({ error: 'not signed in' }, 401);
  if (req.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  if (!isConfigured()) return json({ error: 'the editor is not configured' }, 503);

  const gh = client();
  const wanted = new URL(req.url).searchParams.get('path');

  try {
    if (!wanted) {
      const files = (await gh.list('content'))
        .filter((f) => f.type === 'file' && isPage(f.path));

      const pages = await Promise.all(files.map(async (f) => {
        const doc = FM.parse((await gh.get(f.path)).text);
        return {
          path: f.path,
          title: FM.get(doc, 'title') || f.name,
          nav: FM.get(doc, 'nav') || FM.get(doc, 'title') || f.name,
          slug: FM.get(doc, 'slug') || '',
          order: Number(FM.get(doc, 'order') ?? 99),
          inNav: FM.get(doc, 'inNav') !== 'false',
        };
      }));

      pages.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

      /* The articles directory may not exist on a site that has none yet,
         and that is not an error worth showing anybody. */
      let articles = [];
      try {
        const afiles = (await gh.list('content/articles'))
          .filter((f) => f.type === 'file' && isArticle(f.path));

        articles = await Promise.all(afiles.map(async (f) => {
          const file = await gh.get(f.path);
          const doc = FM.parse(file.text);
          return {
            path: f.path,
            title: FM.get(doc, 'title') || f.name,
            order: Number(FM.get(doc, 'order') ?? 99),
            here: FULL_MARK.test(doc.body || ''),
          };
        }));

        articles.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
      } catch (e) {
        if (!(e instanceof GitHubError) || e.status !== 404) throw e;
      }

      return json({ pages, articles });
    }

    if (!isPage(wanted) && !isArticle(wanted))
      return json({ error: 'not an editable page' }, 400);

    const file = await gh.get(wanted);
    const doc = FM.parse(file.text);
    const all = FM.toObject(doc);

    /* An article is one file but two things on the page, so it is handed
       over as two boxes. Putting them back together is the studio's job,
       which keeps /api/save a single code path for everything. */
    if (isArticle(wanted)) {
      const body = doc.body || '';
      const at = body.search(FULL_MARK);
      const intro = at === -1 ? body : body.slice(0, at);
      const full = at === -1 ? '' : body.slice(at).replace(FULL_MARK, '');
      return json({
        path: file.path,
        sha: file.sha,
        type: 'article',
        fields: { title: all.title ?? '' },
        locked: { order: all.order ?? '' },
        intro: intro.trim(),
        full: full.trim(),
      });
    }

    const locked = {};
    for (const k of SHOWN_LOCKED) if (all[k] !== undefined) locked[k] = all[k];

    /* Home and Books read most of their visible words out of a JSON file
       beside them, so that file comes along with the page or he cannot
       change the first thing anybody sees. */
    let panel = null;
    const spec = panelFor(file.path);
    if (spec) {
      try {
        const dataFile = await gh.get(spec.data);
        panel = {
          title: spec.title,
          path: spec.data,
          sha: dataFile.sha,
          labels: { text: spec.text || [], pairs: spec.pairs || [], objects: spec.objects || [] },
          values: readPanel(spec, JSON.parse(dataFile.text)),
        };
      } catch (e) {
        /* A missing or unreadable data file must not take the page down
           with it: the rest is still editable. */
        if (!(e instanceof GitHubError) && !(e instanceof SyntaxError)) throw e;
      }
    }

    return json({
      path: file.path,
      sha: file.sha,
      type: 'page',
      fields: { title: all.title ?? '', lede: all.lede ?? '' },
      locked,
      body: doc.body,
      panel,
    });
  } catch (e) {
    if (e instanceof GitHubError) {
      if (e.status === 404) return json({ error: 'that page is not there' }, 404);
      return json({ error: 'the site could not be read just now' }, 502);
    }
    return json({ error: 'something went wrong' }, 500);
  }
};

export const config = { path: '/api/content' };
