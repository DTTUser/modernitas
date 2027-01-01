import assert from 'node:assert/strict';
import { panelFor, readPanel, mergePanel, stringify } from '../netlify/lib/pagedata.mjs';

let n = 0, fail = 0;
const t = (name, fn) => { n++; try { fn(); console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '  ->  ' + e.message); } };

const HOME = {
  label: 'Introduction to Modern IT',
  headline: 'Understand what computers actually do.',
  lede: 'A nine-module course.',
  quote: 'Nobody wrote it down for them.',
  quoteBy: 'Dr Terry Critchley',
  audience: [['Apprentices', 'Starting out.'], ['Returners', 'Coming back.']],
  modulesTitle: 'Nine modules, one picture',
  modules: [['Basics', 'What computers are good at']],
};

const BOOKS = {
  _note: 'Michael\u2019s drafts, Terry\u2019s to replace.',
  books: [
    { title: 'Making It in IT', isbn: '978-1498782760', publisher: 'CRC Press',
      year: '', blurb: 'A career from the inside.', cover: 'a.png', url: '' },
  ],
};

console.log('\nwhich pages carry a panel');
t('home and books do, the rest do not', () => {
  assert.ok(panelFor('content/01-home.md'));
  assert.ok(panelFor('content/05-books-and-publications.md'));
  assert.equal(panelFor('content/02-about.md'), null);
  assert.equal(panelFor('content/articles/01-x.md'), null);
});

console.log('\nwhat he is shown');
t('only the keys on the list', () => {
  const v = readPanel(panelFor('content/01-home.md'), HOME);
  assert.deepEqual(Object.keys(v.text), ['headline', 'lede', 'quote', 'quoteBy']);
  assert.equal(v.text.headline, HOME.headline);
  assert.equal(v.pairs.audience.length, 2);
  /* modules is the course structure, not page copy, so it is not offered. */
  assert.equal(v.text.modulesTitle, undefined);
  assert.equal(v.pairs.modules, undefined);
});

t('books come back as title and blurb only', () => {
  const v = readPanel(panelFor('content/05-books-and-publications.md'), BOOKS);
  assert.deepEqual(Object.keys(v.objects.books[0]), ['title', 'blurb']);
});

console.log('\nwhat a save does to the file');
t('a changed headline changes nothing else', () => {
  const spec = panelFor('content/01-home.md');
  const next = mergePanel(spec, HOME, { text: { headline: 'A new headline.' } });
  assert.equal(next.headline, 'A new headline.');
  assert.equal(next.label, HOME.label);
  assert.deepEqual(next.modules, HOME.modules);
  assert.deepEqual(next.audience, HOME.audience);
});

t('an audience panel is edited in place', () => {
  const spec = panelFor('content/01-home.md');
  const next = mergePanel(spec, HOME, { pairs: { audience: [['Apprentices', 'Changed.'], ['Returners', 'Coming back.']] } });
  assert.deepEqual(next.audience[0], ['Apprentices', 'Changed.']);
  assert.deepEqual(next.audience[1], HOME.audience[1]);
});

t('a book keeps its isbn, cover and publisher', () => {
  const spec = panelFor('content/05-books-and-publications.md');
  const next = mergePanel(spec, BOOKS, { objects: { books: [{ title: 'Making It in IT', blurb: 'Rewritten by Terry.' }] } });
  assert.equal(next.books[0].blurb, 'Rewritten by Terry.');
  assert.equal(next.books[0].isbn, '978-1498782760');
  assert.equal(next.books[0].cover, 'a.png');
  assert.equal(next._note, BOOKS._note);
});

t('rows cannot be added or removed, because that is layout', () => {
  const spec = panelFor('content/05-books-and-publications.md');
  const more = mergePanel(spec, BOOKS, { objects: { books: [{ title: 'a', blurb: 'b' }, { title: 'sneaked in', blurb: 'x' }] } });
  assert.equal(more.books.length, 1);
  const fewer = mergePanel(spec, BOOKS, { objects: { books: [] } });
  assert.equal(fewer.books.length, 1);
  const home = mergePanel(panelFor('content/01-home.md'), HOME, { pairs: { audience: [['a', 'b']] } });
  assert.equal(home.audience.length, 2);
});

t('a key nobody offered cannot be written', () => {
  const spec = panelFor('content/01-home.md');
  const next = mergePanel(spec, HOME, { text: { modulesTitle: 'changed', label: 'changed' } });
  assert.equal(next.modulesTitle, HOME.modulesTitle);
  assert.equal(next.label, HOME.label);
});

t('the original is not modified in place', () => {
  const copy = JSON.parse(JSON.stringify(HOME));
  mergePanel(panelFor('content/01-home.md'), HOME, { text: { headline: 'x' },
    pairs: { audience: [['y', 'z'], ['p', 'q']] } });
  assert.deepEqual(HOME, copy);
});

t('it is written back the way the file is already written', () => {
  const out = stringify({ a: 1 });
  assert.equal(out, '{\n  "a": 1\n}\n');
});

console.log('\n' + (fail ? fail + ' of ' + n + ' FAILED' : 'all ' + n + ' passed'));
process.exit(fail ? 1 : 0);
