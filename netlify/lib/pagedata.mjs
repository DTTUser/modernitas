/* ---------------------------------------------------------------------------
   The two pages whose visible words do not live in their markdown file.

   Home and Books are composed from JSON: the headline Terry reads at the top
   of his own home page comes out of home.data.json, and the book blurbs out
   of books.data.json. The editor opened the markdown, found almost nothing
   in it, and he was left unable to change the first thing a visitor sees.

   So those two pages carry an extra panel. The JSON is never shown to him:
   he gets labelled boxes, and what comes back is merged into the file that
   is already there so that every key this does not know about survives.
--------------------------------------------------------------------------- */

/* Which page carries which file, and which keys of it he may change. */
export const PANELS = {
  'content/01-home.md': {
    data: 'content/home.data.json',
    title: 'The home page panels',
    text: [
      ['headline', 'Headline', 'The large line at the top of the home page.'],
      ['lede', 'Standfirst', 'The paragraph under the headline.'],
      ['quote', 'Quote', 'The pulled-out quote further down the page.'],
      ['quoteBy', 'Quote credit', 'Who the quote is attributed to.'],
    ],
    /* A list of pairs: a short name and a sentence about it. */
    pairs: [['audience', 'Who it is for', 'Heading', 'Description']],
  },
  'content/05-books-and-publications.md': {
    data: 'content/books.data.json',
    title: 'The books',
    text: [],
    /* books is a list of objects rather than pairs, so it is named
       separately below. */
    objects: [['books', 'Books', ['title', 'blurb'],
               { title: 'Title', blurb: 'What it is about' }]],
  },
};

export const panelFor = (pagePath) => PANELS[pagePath] || null;

/* What the studio is given: only the keys it is allowed to show. */
export function readPanel(spec, json) {
  const out = { text: {}, pairs: {}, objects: {} };
  for (const [key] of spec.text || []) out.text[key] = String(json[key] ?? '');
  for (const [key] of spec.pairs || [])
    out.pairs[key] = (Array.isArray(json[key]) ? json[key] : [])
      .map((row) => [String(row?.[0] ?? ''), String(row?.[1] ?? '')]);
  for (const [key, , fields] of spec.objects || [])
    out.objects[key] = (Array.isArray(json[key]) ? json[key] : [])
      .map((row) => {
        const o = {};
        for (const f of fields) o[f] = String(row?.[f] ?? '');
        return o;
      });
  return out;
}

/* What comes back, merged into the file as it stands.

   Rows are matched by position and never added or removed: the number of
   books and the number of audience panels is layout, which Terry was told
   he does not control, and a list he can lengthen is a list that can break
   the page. Anything this does not know about is left exactly as it was. */
export function mergePanel(spec, json, edit = {}) {
  const next = JSON.parse(JSON.stringify(json));
  const str = (v) => String(v ?? '').replace(/\r\n/g, '\n');

  for (const [key] of spec.text || []) {
    if (edit.text && Object.prototype.hasOwnProperty.call(edit.text, key))
      next[key] = str(edit.text[key]);
  }

  for (const [key] of spec.pairs || []) {
    const given = edit.pairs && edit.pairs[key];
    if (!Array.isArray(given) || !Array.isArray(next[key])) continue;
    next[key] = next[key].map((row, i) =>
      Array.isArray(given[i]) ? [str(given[i][0]), str(given[i][1])] : row);
  }

  for (const [key, , fields] of spec.objects || []) {
    const given = edit.objects && edit.objects[key];
    if (!Array.isArray(given) || !Array.isArray(next[key])) continue;
    next[key] = next[key].map((row, i) => {
      if (!given[i] || typeof given[i] !== 'object') return row;
      const merged = { ...row };
      for (const f of fields) {
        if (Object.prototype.hasOwnProperty.call(given[i], f)) merged[f] = str(given[i][f]);
      }
      return merged;
    });
  }

  return next;
}

/* Two spaces and a trailing newline, which is how the files are already
   written. Matching it keeps the diff to the lines that actually changed. */
export const stringify = (json) => JSON.stringify(json, null, 2) + '\n';
