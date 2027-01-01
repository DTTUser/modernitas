/* ---------------------------------------------------------------------------
   POST /api/upload  { name, data }   one picture, committed into assets/img/

   The same route as everything else: the browser posts, the function holds
   the token, the commit goes to main and Netlify rebuilds. Terry picks a
   file and a picture appears where his cursor was. He is never told where
   it went.

   No resizing. The build serves what it is given, and a size limit is
   easier to explain to somebody than an argument about quality.
--------------------------------------------------------------------------- */

import { requireSession } from '../lib/session.mjs';
import { client, isConfigured, GitHubError } from '../lib/github.mjs';
import { isImage, slugifyFilename } from '../lib/paths.mjs';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const DIR = 'assets/img';
const MAX_BYTES = 2 * 1024 * 1024;

/* The extension decides how the file is served, so the bytes have to agree
   with it. The allow-list leaves svg out on purpose, and a picture that
   says .png while carrying markup is the way that decision gets undone. */
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.slice(0, 4).toString('latin1') === 'RIFF'
      && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

export default async (req) => {
  if (!requireSession(req)) return json({ error: 'not signed in' }, 401);
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!isConfigured()) return json({ error: 'the editor is not configured' }, 503);

  let payload;
  try { payload = await req.json(); } catch { payload = null; }
  if (!payload || typeof payload !== 'object') return json({ error: 'no picture arrived' }, 400);

  const data = typeof payload.data === 'string' ? payload.data.replace(/^data:[^,]*,/, '') : '';
  if (!data) return json({ error: 'no picture arrived' }, 400);

  let buf;
  try { buf = Buffer.from(data, 'base64'); } catch { buf = null; }
  if (!buf || !buf.length) return json({ error: 'that file could not be read' }, 400);
  if (buf.length > MAX_BYTES)
    return json({ error: 'that picture is larger than 2 MB. Save a smaller copy and try again.' }, 413);

  const kind = sniff(buf);
  if (!kind) return json({ error: 'that is not a jpg, png or webp picture' }, 400);

  /* The name he had on his desktop, made fit to commit, and then forced to
     carry the extension the bytes actually are. */
  const stem = slugifyFilename(String(payload.name || 'image')).replace(/\.[a-z0-9]+$/, '') || 'image';
  const gh = client();

  try {
    let name = `${stem}.${kind}`;
    let filePath = `${DIR}/${name}`;
    if (!isImage(filePath)) return json({ error: 'that file name cannot be used' }, 400);

    /* A second picture called the same thing must not land on the first.
       Asking for it is the only way to know, and a 404 is the good answer. */
    for (let n = 2; n < 50; n++) {
      try { await gh.get(filePath); } catch (e) {
        if (e instanceof GitHubError && e.status === 404) break;
        throw e;
      }
      name = `${stem}-${n}.${kind}`;
      filePath = `${DIR}/${name}`;
    }

    await gh.put({
      path: filePath,
      base64: buf.toString('base64'),
      message: `Added the picture ${name}`,
    });

    return json({ uploaded: true, url: `/${filePath}`, name });
  } catch (e) {
    if (e instanceof GitHubError) {
      if (e.status === 409 || e.status === 422)
        return json({ error: 'that picture could not be added just now. Try again in a moment.' }, 409);
      if (e.status === 401 || e.status === 403)
        return json({ error: 'the site would not accept the picture. Michael needs to look at it.' }, 502);
      return json({ error: 'the picture could not be added just now. Try again in a moment.' }, 502);
    }
    return json({ error: 'something went wrong' }, 500);
  }
};

export const config = { path: '/api/upload' };
