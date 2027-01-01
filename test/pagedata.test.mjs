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

t('books come back with the facts about them, and never the cover', () => {
  const v = readPanel(panelFor('content/05-books-and-publications.md'), BOOKS);
  assert.deepEqual(Object.keys(v.objects.books[0]),
    ['_i', 'title', 'publisher', 'year', 'isbn', 'url', 'blurb']);
  assert.equal(v.objects.books[0].cover, undefined);
  assert.equal(v.objects.books[0]._i, 0, 'which row it was');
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

t('an edited book keeps the cover he never sees', () => {
  const spec = panelFor('content/05-books-and-publications.md');
  const next = mergePanel(spec, BOOKS, { objects: { books: [{ _i: 0, title: 'Making It in IT', blurb: 'Rewritten by Terry.' }] } });
  assert.equal(next.books[0].blurb, 'Rewritten by Terry.');
  assert.equal(next.books[0].cover, 'a.png');
  assert.equal(next._note, BOOKS._note);
});

t('the audience panels are fixed, because there the count is layout', () => {
  const home = mergePanel(panelFor('content/01-home.md'), HOME, { pairs: { audience: [['a', 'b']] } });
  assert.equal(home.audience.length, 2);
});

console.log('\nadding and removing books');
const SPEC = panelFor('content/05-books-and-publications.md');

t('a book can be added, and starts with no cover', () => {
  const next = mergePanel(SPEC, BOOKS, { objects: { books: [
    { _i: 0, title: 'Making It in IT', blurb: 'A career from the inside.' },
    { title: 'Open Systems: The Reality', publisher: 'BCS', year: '1998',
      isbn: '', url: 'example.com/book', blurb: 'As sold, and as it turned out.' },
  ] } });
  assert.equal(next.books.length, 2);
  assert.equal(next.books[1].title, 'Open Systems: The Reality');
  assert.equal(next.books[1].cover, undefined, 'a new book has no jacket yet');
  assert.equal(next.books[0].cover, 'a.png', 'the old one kept its jacket');
});

t('a web address typed without https still works as a link', () => {
  const next = mergePanel(SPEC, BOOKS, { objects: { books: [
    { _i: 0, title: 'Making It in IT', url: 'routledge.com/x' },
  ] } });
  assert.equal(next.books[0].url, 'https://routledge.com/x');
});

t('an address he leaves empty stays empty, not https://', () => {
  const next = mergePanel(SPEC, BOOKS, { objects: { books: [{ _i: 0, title: 'Making It in IT', url: '  ' }] } });
  assert.equal(next.books[0].url, '');
});

t('a book can be removed', () => {
  const next = mergePanel(SPEC, BOOKS, { objects: { books: [] } });
  assert.equal(next.books.length, 0);
  assert.equal(next._note, BOOKS._note, 'the note above them survives');
});

t('a row with no title is not a book', () => {
  const next = mergePanel(SPEC, BOOKS, { objects: { books: [
    { _i: 0, title: 'Making It in IT' },
    { title: '   ', blurb: 'he tabbed through and left it' },
  ] } });
  assert.equal(next.books.length, 1);
});

t('reordering follows the list he sends, covers and all', () => {
  const two = { books: [
    { title: 'One', cover: 'one.png', blurb: 'a' },
    { title: 'Two', cover: 'two.png', blurb: 'b' },
  ] };
  const next = mergePanel(SPEC, two, { objects: { books: [
    { _i: 1, title: 'Two', blurb: 'b' },
    { _i: 0, title: 'One', blurb: 'a' },
  ] } });
  assert.deepEqual(next.books.map((b) => b.title), ['Two', 'One']);
  assert.deepEqual(next.books.map((b) => b.cover), ['two.png', 'one.png']);
});

t('the list cannot be grown without end', () => {
  const many = [];
  for (let i = 0; i < 40; i++) many.push({ title: 'Book ' + i });
  const next = mergePanel(SPEC, BOOKS, { objects: { books: many } });
  assert.equal(next.books.length, 24);
});

t('a made-up row index cannot borrow another book\u2019s cover', () => {
  const next = mergePanel(SPEC, BOOKS, { objects: { books: [{ _i: 99, title: 'Nope' }] } });
  assert.equal(next.books[0].cover, undefined);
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
