import { toHtml, toMarkdown } from '/studio/markdown.mjs';

/* ---------------------------------------------------------------------------
   Studio front end.

   This file knows nothing secret. Every decision that matters is taken on the
   server: the browser asks, the function answers yes or no. All this does is
   show the right half of the page and keep the wording plain.
--------------------------------------------------------------------------- */
(function () {
  'use strict';

  var gate    = document.getElementById('signin');
  var studio  = document.getElementById('studio');
  var form    = document.getElementById('signin-form');
  var pwd     = document.getElementById('password');
  var btn     = document.getElementById('signin-btn');
  var msg     = document.getElementById('signin-msg');
  var signout = document.getElementById('signout');

  function show(which) {
    gate.hidden   = which !== 'gate';
    studio.hidden = which !== 'studio';
    if (which === 'gate') {
      pwd.value = '';
      closePages();
      setTimeout(function () { pwd.focus(); }, 0);
    } else if (!loaded) {
      loaded = true;
      loadList();
    }
  }

  function say(text, ok) {
    msg.textContent = text || '';
    msg.className = ok ? 'msg ok' : 'msg';
  }

  /* Ask the server whether the cookie we may or may not have is still good.
     Never trust anything held in the browser to answer that. */
  function check() {
    return fetch('/api/auth', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) { show(d && d.signedIn ? 'studio' : 'gate'); })
      .catch(function () { show('gate'); say('Could not reach the site. Try again in a moment.'); });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!pwd.value) return;
    btn.disabled = true;
    say('Checking…', true);
    fetch('/api/auth', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: pwd.value })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (res.ok && res.d.signedIn) { say(''); show('studio'); return; }
        say((res.d && res.d.error) || 'That did not work.');
        pwd.select();
      })
      .catch(function () { say('Could not reach the site. Try again in a moment.'); })
      .then(function () { btn.disabled = false; });
  });

  /* ------------------------------------------------------------- the pages */

  var list    = document.getElementById('page-list');
  var listMsg = document.getElementById('page-list-msg');
  var empty   = document.getElementById('stage-empty');
  var editor  = document.getElementById('editor');
  var edName  = document.getElementById('ed-name');
  var edChips = document.getElementById('ed-chips');
  var edMsg   = document.getElementById('ed-msg');
  var edTitle = document.getElementById('ed-title');
  var edLede  = document.getElementById('ed-lede');
  var edBody  = document.getElementById('ed-body');
  var edSave  = document.getElementById('ed-save');

  var artList    = document.getElementById('article-list');
  var artListMsg = document.getElementById('article-list-msg');
  var newArtBtn  = document.getElementById('new-article');
  var whereBox   = document.getElementById('article-where');
  var pageOnly   = document.getElementById('page-only');
  var fullBlock  = document.getElementById('full-block');
  var arFull     = document.getElementById('ar-full');
  var edDelete   = document.getElementById('ed-delete');
  var edUp       = document.getElementById('ed-up');
  var edDown     = document.getElementById('ed-down');
  var edHistory  = document.getElementById('ed-history');
  var bodyLabel  = document.getElementById('ed-body-label');
  var bodyHint   = document.getElementById('ed-body-hint');
  var panelBox   = document.getElementById('panel');
  var panelTitle = document.getElementById('panel-title');
  var panelField = document.getElementById('panel-fields');
  var panelState = null;   /* what was loaded, so a save can send it back */

  var current = null;   /* the page on screen, with the sha it was loaded at */
  var loaded  = false;  /* the list is fetched once per sign-in, not per click */
  var creating = false; /* a new article that has no file behind it yet */

  function whereHere() {
    var on = whereBox.querySelector('input[value="here"]');
    return !on || on.checked;
  }
  function setWhere(here) {
    whereBox.querySelector('input[value="' + (here ? 'here' : 'away') + '"]').checked = true;
    fullBlock.hidden = !here;
  }

  /* One editor, three shapes. Showing the right boxes is all that separates
     a page from an article from an article that does not exist yet. */
  function dress(kind) {
    var article = kind !== 'page';
    pageOnly.hidden  = article;
    whereBox.hidden  = !article;
    edDelete.hidden  = kind !== 'article';
    edUp.hidden      = kind !== 'article';
    edDown.hidden    = kind !== 'article';
    edHistory.hidden = kind === 'new';
    bodyLabel.textContent = article ? 'The introduction' : 'The page';
    bodyHint.hidden = article;
    if (article) fullBlock.hidden = !whereHere();
    else fullBlock.hidden = true;
  }

  function edSay(text, kind) {
    edMsg.textContent = text || '';
    edMsg.className = 'msg' + (kind ? ' ' + kind : '');
  }

  /* Anything the server sends is somebody's text, so it goes in through
     textContent and value. Nothing here builds HTML from it. */
  function loadList() {
    listMsg.hidden = false;
    listMsg.textContent = 'Loading…';
    list.textContent = '';

    return fetch('/api/content', { credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) { show('gate'); return null; }
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (res) {
        if (!res) return;
        if (!res.ok) { listMsg.textContent = res.d.error || 'The pages could not be listed.'; return; }
        listMsg.hidden = true;
        res.d.pages.forEach(function (p) {
          var li = document.createElement('li');
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'page-btn';
          b.textContent = p.nav || p.title;
          b.setAttribute('data-path', p.path);
          if (!p.inNav) {
            var tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = 'not in the menu';
            b.appendChild(tag);
          }
          b.addEventListener('click', function () { openPage(p.path, b); });
          li.appendChild(b);
          list.appendChild(li);
        });
        if (!res.d.pages.length) { listMsg.hidden = false; listMsg.textContent = 'No pages found.'; }

        var articles = res.d.articles || [];
        artList.textContent = '';
        artListMsg.hidden = articles.length > 0;
        if (!articles.length) artListMsg.textContent = 'No articles yet.';
        articles.forEach(function (a) {
          var li = document.createElement('li');
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'page-btn';
          b.textContent = a.title;
          b.setAttribute('data-path', a.path);
          if (!a.here) {
            var tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = 'published elsewhere';
            b.appendChild(tag);
          }
          b.addEventListener('click', function () { openPage(a.path, b); });
          li.appendChild(b);
          artList.appendChild(li);
        });
      })
      .catch(function () { listMsg.textContent = 'Could not reach the site. Try again in a moment.'; });
  }

  function selectOnly(button) {
    Array.prototype.forEach.call(
      document.querySelectorAll('.sidebar .page-btn'), function (b) {
        b.classList.toggle('on', b === button);
      });
  }

  function openPage(path, button) {
    selectOnly(button);
    creating = false;
    versions.hidden = true;
    edSay('Loading…');
    empty.hidden = true;
    editor.hidden = false;

    fetch('/api/content?path=' + encodeURIComponent(path), { credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) { show('gate'); return null; }
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (res) {
        if (!res) return;
        if (!res.ok) { edSay(res.d.error || 'That page could not be opened.', 'bad'); return; }
        current = { path: res.d.path, sha: res.d.sha, type: res.d.type || 'page' };
        edSay('');
        edName.textContent = res.d.fields.title || res.d.path;
        edTitle.value = res.d.fields.title || '';
        edSave.textContent = 'Save';

        if (current.type === 'article') {
          dress('article');
          renderPanel(null);
          edBody.innerHTML = toHtml(res.d.intro || '');
          arFull.innerHTML = toHtml(res.d.full  || '');
          setWhere(Boolean((res.d.full || '').trim()));
        } else {
          dress('page');
          renderPanel(res.d.panel || null);
          edLede.value = res.d.fields.lede || '';
          edBody.innerHTML = toHtml(res.d.body || '');
          arFull.innerHTML = '';
        }

        dirty = false;
        edSave.disabled = true;

        /* The locked keys are shown so he can see what a page is without
           being offered a box to break it in. */
        edChips.textContent = '';
        var locked = res.d.locked || {};
        [['Address', locked.slug ? '/' + (locked.slug === 'home' ? '' : locked.slug + '/') : ''],
         ['In the menu as', locked.nav],
         ['Position', locked.order]].forEach(function (pair) {
          if (!pair[1] && pair[1] !== 0) return;
          var chip = document.createElement('span');
          chip.className = 'chip';
          chip.textContent = pair[0] + ': ' + pair[1];
          edChips.appendChild(chip);
        });
      })
      .catch(function () { edSay('Could not reach the site. Try again in a moment.', 'bad'); });
  }

  /* ------------------------------------------------------- the data panels */

  /* Built from what the server sent rather than written out here, so adding
     a box is a change in one place on the server and not two. Everything
     goes in through textContent and value: nothing here builds HTML out of
     somebody's words. */
  function field(kind, label, hint, value) {
    var wrap = document.createElement('div');
    var id = 'pf-' + (field.n = (field.n || 0) + 1);

    var l = document.createElement('label');
    l.setAttribute('for', id);
    l.textContent = label;
    wrap.appendChild(l);

    var input = document.createElement(kind === 'long' ? 'textarea' : 'input');
    if (kind === 'long') input.rows = 3; else input.type = 'text';
    input.id = id;
    input.spellcheck = true;
    input.value = value || '';
    input.addEventListener('input', markDirty);
    wrap.appendChild(input);

    if (hint) {
      var h = document.createElement('p');
      h.className = 'hint';
      h.textContent = hint;
      wrap.appendChild(h);
    }
    return { wrap: wrap, input: input };
  }

  function renderPanel(panel) {
    panelState = null;
    panelField.textContent = '';
    if (!panel) { panelBox.hidden = true; return; }

    panelBox.hidden = false;
    panelTitle.textContent = panel.title || '';

    var state = { path: panel.path, sha: panel.sha, text: {}, pairs: {}, objects: {} };
    var labels = panel.labels || {};
    var values = panel.values || {};

    (labels.text || []).forEach(function (spec) {
      var key = spec[0];
      var f = field(key === 'lede' || key === 'quote' ? 'long' : 'short',
                    spec[1], spec[2], (values.text || {})[key]);
      panelField.appendChild(f.wrap);
      state.text[key] = f.input;
    });

    (labels.pairs || []).forEach(function (spec) {
      var key = spec[0];
      var rows = (values.pairs || {})[key] || [];
      state.pairs[key] = [];
      if (!rows.length) return;
      var h = document.createElement('p');
      h.className = 'row-n';
      h.textContent = spec[1];
      panelField.appendChild(h);
      rows.forEach(function (row) {
        var box = document.createElement('div');
        box.className = 'row';
        var a = field('short', spec[2], '', row[0]);
        var b = field('long', spec[3], '', row[1]);
        box.appendChild(a.wrap); box.appendChild(b.wrap);
        panelField.appendChild(box);
        state.pairs[key].push([a.input, b.input]);
      });
    });

    (labels.objects || []).forEach(function (spec) {
      var key = spec[0], fields = spec[2], names = spec[3] || {}, opts = spec[4] || {};
      var rows = (values.objects || {})[key] || [];
      state.objects[key] = [];

      var h = document.createElement('p');
      h.className = 'row-n';
      h.textContent = spec[1];
      panelField.appendChild(h);

      /* Where the rows go, so a new one can be put at the end of them and
         not after the Add button. */
      var holder = document.createElement('div');
      panelField.appendChild(holder);

      function addRow(row, isNew) {
        var box = document.createElement('div');
        box.className = 'row';
        var held = { _i: row && Number.isInteger(row._i) ? row._i : null, inputs: {}, box: box };

        fields.forEach(function (f) {
          var g = field(f === 'blurb' ? 'long' : 'short', names[f] || f, '', row && row[f]);
          box.appendChild(g.wrap);
          held.inputs[f] = g.input;
        });

        if (opts.growable) {
          var rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'ghost-dark small';
          rm.textContent = 'Remove this one';
          rm.addEventListener('click', function () {
            var named = held.inputs[opts.requires || 'title'];
            if (named && named.value.trim() &&
                !window.confirm('Take ' + named.value.trim() + ' off the page?')) return;
            held.removed = true;
            box.remove();
            markDirty();
          });
          box.appendChild(rm);
        }

        holder.appendChild(box);
        state.objects[key].push(held);
        if (isNew) {
          markDirty();
          var first = held.inputs[fields[0]];
          if (first) first.focus();
        }
      }

      rows.forEach(function (row) { addRow(row, false); });

      if (opts.growable) {
        var add = document.createElement('button');
        add.type = 'button';
        add.className = 'ghost-dark small wide';
        add.textContent = opts.add || 'Add another';
        add.addEventListener('click', function () {
          if (opts.max && state.objects[key].filter(function (r) { return !r.removed; }).length >= opts.max) {
            edSay('That is as many as the page will take.', 'bad');
            return;
          }
          addRow(null, true);
        });
        panelField.appendChild(add);

        var note = document.createElement('p');
        note.className = 'hint';
        note.textContent = opts.note || '';
        if (note.textContent) panelField.appendChild(note);
      }
    });

    panelState = state;
  }

  function collectPanel() {
    if (!panelState) return null;
    var out = { path: panelState.path, sha: panelState.sha, text: {}, pairs: {}, objects: {} };
    Object.keys(panelState.text).forEach(function (k) { out.text[k] = panelState.text[k].value; });
    Object.keys(panelState.pairs).forEach(function (k) {
      out.pairs[k] = panelState.pairs[k].map(function (pair) { return [pair[0].value, pair[1].value]; });
    });
    Object.keys(panelState.objects).forEach(function (k) {
      out.objects[k] = panelState.objects[k]
        .filter(function (held) { return !held.removed; })
        .map(function (held) {
          var o = {};
          if (held._i !== null) o._i = held._i;
          Object.keys(held.inputs).forEach(function (f) { o[f] = held.inputs[f].value; });
          return o;
        });
    });
    return out;
  }

  function closePages() {
    loaded = false;
    current = null;
    creating = false;
    list.textContent = '';
    artList.textContent = '';
    editor.hidden = true;
    empty.hidden = false;
  }

  /* ------------------------------------------------------- a new article */

  newArtBtn.addEventListener('click', function () {
    if (dirty && !window.confirm(
      'You have changes that are not saved. Start a new article anyway?')) return;
    selectOnly(null);
    creating = true;
    current = null;
    versions.hidden = true;
    empty.hidden = true;
    editor.hidden = false;
    dress('new');
    renderPanel(null);
    edName.textContent = 'New article';
    edChips.textContent = '';
    edTitle.value = '';
    edBody.innerHTML = '';
    arFull.innerHTML = '';
    setWhere(true);
    edSave.textContent = 'Add the article';
    edSave.disabled = false;
    dirty = false;
    /* Plain guidance, not a warning: .msg on its own is the red one. */
    edSay('It appears at the end of the Articles page once you add it.', 'ok');
    edTitle.focus();
  });

  Array.prototype.forEach.call(whereBox.querySelectorAll('input[name="where"]'),
    function (r) {
      r.addEventListener('change', function () {
        fullBlock.hidden = !whereHere();
        markDirty();
      });
    });

  /* ------------------------------------------------------------- formatting */

  var dirty = false;

  function markDirty() {
    if (!current && !creating) return;
    dirty = true;
    edSave.disabled = false;
    if (edMsg.textContent === 'Saved.') edSay('');
  }

  /* execCommand is deprecated and has no replacement. For one person editing
     one small site it is still the shortest path to a Bold button that works
     in every browser he might open, and everything it produces is thrown
     through the serialiser on the way out, so its untidiness never reaches
     the repository. */
  /* Two rich text boxes now, so the toolbar has to know which one it is
     pointed at. Whichever was last focused wins, and the introduction is
     the sensible default because every article has one. */
  var activeBody = edBody;
  [edBody, arFull].forEach(function (el) {
    el.addEventListener('focus', function () { activeBody = el; });
  });

  function exec(cmd, value) {
    activeBody.focus();
    try { document.execCommand(cmd, false, value); } catch (e) { /* nothing to do */ }
    markDirty();
  }

  function setBlock(tag) {
    /* Leaving a quote is a separate action from changing the heading level,
       because formatBlock cannot take you out of a blockquote on its own. */
    if (tag !== 'blockquote') {
      var q = document.queryCommandState ? null : null;
      try { if (document.queryCommandValue('formatBlock').toLowerCase() === 'blockquote')
        document.execCommand('outdent'); } catch (e) { /* nothing to do */ }
    }
    exec('formatBlock', tag === 'p' ? '<p>' : '<' + tag + '>');
  }

  Array.prototype.forEach.call(document.querySelectorAll('.toolbar button'), function (b) {
    b.addEventListener('mousedown', function (e) { e.preventDefault(); });
    b.addEventListener('click', function () {
      var cmd = b.getAttribute('data-cmd');
      var block = b.getAttribute('data-block');
      if (block) return setBlock(block);
      if (cmd === 'link') return openLinkBar();
      if (cmd === 'picture') return pickPicture();
      exec(cmd);
    });
  });

  /* ------------------------------------------------------------------ links */

  var linkbar = document.getElementById('linkbar');
  var linkUrl = document.getElementById('link-url');
  var savedRange = null;

  function currentLink() {
    var sel = window.getSelection();
    if (!sel || !sel.anchorNode) return null;
    var n = sel.anchorNode;
    while (n && n !== activeBody) {
      if (n.nodeType === 1 && n.nodeName === 'A') return n;
      n = n.parentNode;
    }
    return null;
  }

  function openLinkBar() {
    var sel = window.getSelection();
    savedRange = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    var a = currentLink();
    linkUrl.value = a ? a.getAttribute('href') : '';
    linkbar.hidden = false;
    linkUrl.focus();
    linkUrl.select();
  }

  function closeLinkBar() { linkbar.hidden = true; savedRange = null; }

  function restoreSelection() {
    if (!savedRange) return false;
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(savedRange);
    return true;
  }

  document.getElementById('link-apply').addEventListener('click', function () {
    var url = linkUrl.value.trim();
    if (!url) return;
    /* A bare domain typed without a scheme would otherwise be read as a path
       on this site and quietly 404. */
    if (!/^(https?:|mailto:|\/|#)/i.test(url)) url = 'https://' + url;
    activeBody.focus();
    if (restoreSelection()) exec('createLink', url);
    closeLinkBar();
  });

  document.getElementById('link-remove').addEventListener('click', function () {
    activeBody.focus();
    if (restoreSelection()) exec('unlink');
    closeLinkBar();
  });

  document.getElementById('link-cancel').addEventListener('click', function () {
    activeBody.focus(); restoreSelection(); closeLinkBar();
  });

  linkUrl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); document.getElementById('link-apply').click(); }
    if (e.key === 'Escape') { e.preventDefault(); document.getElementById('link-cancel').click(); }
  });

  /* --------------------------------------------------------------- pictures */

  /* Opening the file chooser takes the cursor away, so where he was typing
     is put aside first and restored before the picture is dropped in. */
  var pictureFile = document.getElementById('picture-file');
  var pictureAt = null;

  function pickPicture() {
    if (!current && !creating) return;
    var sel = window.getSelection();
    pictureAt = sel && sel.rangeCount && activeBody.contains(sel.anchorNode)
      ? sel.getRangeAt(0).cloneRange() : null;
    pictureFile.value = '';
    pictureFile.click();
  }

  pictureFile.addEventListener('change', function () {
    var file = pictureFile.files && pictureFile.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      edSay('That picture is larger than 2 MB. Save a smaller copy and try again.', 'bad');
      return;
    }

    edSay('Adding the picture\u2026');

    var reader = new FileReader();
    reader.onerror = function () { edSay('That file could not be read.', 'bad'); };
    reader.onload = function () {
      fetch('/api/upload', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: file.name, data: String(reader.result) })
      })
        .then(function (r) {
          if (r.status === 401) { show('gate'); return null; }
          return r.json().then(function (d) { return { ok: r.ok, d: d }; });
        })
        .then(function (res) {
          if (!res) return;
          if (!res.ok) { edSay(res.d.error || 'That picture could not be added.', 'bad'); return; }

          activeBody.focus();
          if (pictureAt) {
            var sel2 = window.getSelection();
            sel2.removeAllRanges();
            sel2.addRange(pictureAt);
          }
          /* The alt text is the file name to begin with, because an empty
             alt is worse than an imperfect one and he can change it. */
          var alt = String(res.d.name || '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');

          /* The commit has landed, but the site has not rebuilt yet, and that
             takes about a minute. Pointing at the real address now would draw
             a broken icon with the alt text beside it, which reads as failure
             and invites him to upload the same picture again. So he is shown
             the copy already on his machine, and the real address is put in
             data-path, which is what a save writes down. When the site has
             caught up the two are swapped and nothing was ever wrong. */
          var local = URL.createObjectURL(file);
          var img = '<img src="' + local + '" data-path="' + res.d.url
                  + '" alt="' + alt.replace(/"/g, '&quot;') + '">';
          try { document.execCommand('insertHTML', false, img); }
          catch (e) { activeBody.insertAdjacentHTML('beforeend', img); }
          markDirty();
          waitForPicture(res.d.url, local);
          edSay('Picture added. It takes a minute to reach the site; carry on and remember to Save.', 'ok');
        })
        .catch(function () { edSay('Could not reach the site. The picture was not added.', 'bad'); });
    };
    reader.readAsDataURL(file);
  });

  /* ------------------------------------------------- removing a picture

     Chrome no longer selects an image when it is clicked inside a
     contenteditable. The caret lands in the text beside it instead, so
     Backspace takes a letter off a paragraph and the picture stays where it
     is. There is no way to get rid of one at all, short of double-clicking
     and guessing, which is not a thing to ask of anybody.

     So clicking a picture selects it visibly and offers the one thing he
     wants done to it. The button is appended to the page rather than to the
     editable, because anything inside the editable is content and would be
     written into his article on the next save. */

  var picked = null;
  var pickedBtn = null;

  function sitBtnUnder() {
    if (!picked || !pickedBtn) return;
    var r = picked.getBoundingClientRect();
    pickedBtn.style.top = (window.pageYOffset + r.bottom + 8) + 'px';
    pickedBtn.style.left = (window.pageXOffset + r.left) + 'px';
  }

  function dropPicked() {
    if (picked) picked.classList.remove('picked');
    if (pickedBtn && pickedBtn.parentNode) pickedBtn.parentNode.removeChild(pickedBtn);
    picked = null;
    pickedBtn = null;
  }

  function pickPicked(img) {
    if (picked === img) return;
    dropPicked();
    picked = img;
    img.classList.add('picked');

    pickedBtn = document.createElement('button');
    pickedBtn.type = 'button';
    pickedBtn.className = 'pic-remove';
    pickedBtn.textContent = 'Remove this picture';
    /* Keeping the caret where it is means the editable never loses focus,
       so the click lands on the button rather than dismissing it first. */
    pickedBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
    pickedBtn.addEventListener('click', removePicked);
    document.body.appendChild(pickedBtn);
    sitBtnUnder();
  }

  function removePicked() {
    if (!picked) return;
    var box = (picked.closest && picked.closest('[contenteditable]')) || activeBody;
    var holder = picked.parentNode;
    holder.removeChild(picked);
    /* A paragraph the browser wrapped round the picture and nothing else is
       litter once the picture has gone, and an empty one leaves a gap on the
       page that he would then have to find and delete himself. */
    if (holder !== box && holder.parentNode
        && !holder.textContent.trim() && !holder.querySelector('img')) {
      holder.parentNode.removeChild(holder);
    }
    dropPicked();
    box.focus();
    markDirty();
    edSay('Picture removed. Remember to Save.', 'ok');
  }

  [edBody, arFull].forEach(function (box) {
    box.addEventListener('click', function (e) {
      if (e.target && e.target.nodeName === 'IMG') pickPicked(e.target);
      else dropPicked();
    });
    box.addEventListener('keydown', function (e) {
      if (!picked) return;
      if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); removePicked(); }
      else if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Meta' && e.key !== 'Alt') {
        dropPicked();
      }
    });
  });

  /* Anywhere else on the page, and the picture is no longer the subject. */
  document.addEventListener('mousedown', function (e) {
    if (!picked) return;
    if (e.target === picked || e.target === pickedBtn) return;
    dropPicked();
  });
  window.addEventListener('scroll', sitBtnUnder, true);
  window.addEventListener('resize', sitBtnUnder);

  /* Asks the site for the picture until it answers, then swaps the local copy
     for the real one. The probe carries a changing query so a cached 404 is
     never the answer; the address written into the document stays clean. */
  function waitForPicture(url, local) {
    var tries = 0;

    function settle() {
      var shown = document.querySelectorAll('[data-path="' + url + '"]');
      for (var i = 0; i < shown.length; i++) {
        shown[i].removeAttribute('data-path');
        shown[i].removeAttribute('src');
        shown[i].setAttribute('src', url);
      }
      if (local) URL.revokeObjectURL(local);
    }

    (function again() {
      /* Three minutes. A build that has not finished by then has failed, and
         the picture is in the history either way, so the local copy stays on
         screen rather than turning into a broken icon in front of him. */
      if (++tries > 45) { if (local) URL.revokeObjectURL(local); return; }
      var probe = new Image();
      probe.onload = settle;
      probe.onerror = function () { setTimeout(again, 4000); };
      probe.src = url + '?await=' + Date.now();
    })();
  }

  /* ------------------------------------------------------------------ paste */

  /* Everything arrives as plain words. Terry's most likely source is Word,
     and a Word paste carries its own typefaces, colours and sizes with it.
     Letting those in is exactly the drift the site is built to prevent, so
     the formatting is dropped at the door and the buttons put it back. */
  [edBody, arFull].forEach(function (el) {
    el.addEventListener('paste', function (e) {
      e.preventDefault();
      var text = (e.clipboardData || window.clipboardData).getData('text/plain');
      if (!text) return;
      var html = toHtml(text);
      try { document.execCommand('insertHTML', false, html); }
      catch (err) { document.execCommand('insertText', false, text); }
      markDirty();
    });

    el.addEventListener('input', markDirty);

    el.addEventListener('keydown', function (e) {
      var meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === 'b') { e.preventDefault(); exec('bold'); }
      if (meta && e.key.toLowerCase() === 'i') { e.preventDefault(); exec('italic'); }
      if (meta && e.key.toLowerCase() === 'k') { e.preventDefault(); openLinkBar(); }
    });
  });

  [edTitle, edLede].forEach(function (el) { el.addEventListener('input', markDirty); });

  /* ---------------------------------------------------------------- saving */

  /* An article is one file on the server but two boxes here, so it is put
     back together on the way out. The marker is the same one build.mjs
     splits on, and a piece published elsewhere simply has nothing after
     it. */
  function articleBody() {
    var intro = toMarkdown(edBody).trim();
    if (!whereHere()) return intro;
    var full = toMarkdown(arFull).trim();
    return full ? intro + '\n\n<!-- full article -->\n\n' + full : intro;
  }

  function pendingEdit() {
    var article = current && current.type === 'article';
    var edit = {
      path: current && current.path,
      sha: current && current.sha,
      fields: article ? { title: edTitle.value } : { title: edTitle.value, lede: edLede.value },
      body: article ? articleBody() : toMarkdown(edBody)
    };
    var panel = article ? null : collectPanel();
    if (panel) edit.panel = panel;
    return edit;
  }
  window.__pendingEdit = pendingEdit;   /* used by the tests, harmless here */

  /* A new article is a different request to a different function, so the
     Save button forks here rather than pretending one shape fits both. */
  function createArticle() {
    if (!edTitle.value.trim()) { edSay('The article needs a title.', 'bad'); edTitle.focus(); return; }
    if (!toMarkdown(edBody).trim()) { edSay('The introduction is empty.', 'bad'); edBody.focus(); return; }
    if (whereHere() && !toMarkdown(arFull).trim()) {
      edSay('The full article is empty. If the piece is published elsewhere, say so above.', 'bad');
      arFull.focus();
      return;
    }

    edSave.disabled = true;
    edSay('Adding\u2026');

    fetch('/api/article', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: edTitle.value,
        here: whereHere(),
        intro: toMarkdown(edBody),
        full: whereHere() ? toMarkdown(arFull) : ''
      })
    })
      .then(function (r) {
        if (r.status === 401) { show('gate'); return null; }
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (res) {
        if (!res) return;
        if (!res.ok) { edSay(res.d.error || 'That could not be added.', 'bad'); edSave.disabled = false; return; }
        creating = false;
        dirty = false;
        var added = res.d.path;
        /* Read it back from the repository rather than trusting what is on
           screen, so what he edits next is what was actually written. */
        loadList().then(function () {
          var b = artList.querySelector('.page-btn[data-path="' + added + '"]');
          if (b) openPage(added, b);
          edSay('Added. The site updates itself in a minute or two.', 'ok');
        });
      })
      .catch(function () {
        edSay('Could not reach the site. Nothing was added. Try again in a moment.', 'bad');
        edSave.disabled = false;
      });
  }

  edSave.addEventListener('click', function () {
    if (creating) return createArticle();
    if (!current) return;
    edSave.disabled = true;
    edSay('Saving\u2026');

    fetch('/api/save', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(pendingEdit())
    })
      .then(function (r) {
        if (r.status === 401) { show('gate'); return null; }
        return r.json().then(function (d) { return { ok: r.ok, status: r.status, d: d }; });
      })
      .then(function (res) {
        if (!res) return;
        if (!res.ok) {
          edSay(res.d.error || 'That could not be saved.', 'bad');
          edSave.disabled = false;
          return;
        }
        if (res.d.unchanged) { dirty = false; edSay('Nothing had changed.'); return; }

        /* The new sha becomes the version this tab is holding, so he can go
           on editing and save again without reloading. */
        current.sha = res.d.sha || current.sha;
        if (panelState && res.d.panelSha) panelState.sha = res.d.panelSha;
        dirty = false;
        edName.textContent = edTitle.value || edName.textContent;
        edSay('Saved. The site updates itself in a minute or two.', 'ok');
        refreshNavName(current.path, edTitle.value);
      })
      .catch(function () {
        edSay('Could not reach the site. Nothing was saved. Try again in a moment.', 'bad');
        edSave.disabled = false;
      });
  });

  /* ------------------------------------------------------------- versions */

  var versions    = document.getElementById('versions');
  var versionList = document.getElementById('version-list');
  var versionMsg  = document.getElementById('version-msg');

  document.getElementById('ed-history').addEventListener('click', function () {
    if (!current) return;
    if (!versions.hidden) { versions.hidden = true; return; }
    versions.hidden = false;
    versionList.textContent = '';
    versionMsg.hidden = false;
    versionMsg.textContent = 'Looking…';

    fetch('/api/versions?path=' + encodeURIComponent(current.path), { credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) { show('gate'); return null; }
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (res) {
        if (!res) return;
        if (!res.ok) { versionMsg.textContent = res.d.error || 'Could not look those up.'; return; }
        if (!res.d.versions.length) {
          versionMsg.textContent = 'This page has not been saved since it was written.';
          return;
        }
        versionMsg.hidden = true;
        res.d.versions.forEach(function (v) {
          var li = document.createElement('li');
          var left = document.createElement('div');
          var when = document.createElement('span');
          when.className = 'when';
          when.textContent = prettyDate(v.date);
          var what = document.createElement('span');
          what.className = 'what';
          what.textContent = v.message;
          left.appendChild(when); left.appendChild(what);
          li.appendChild(left);

          if (v.sha === res.d.current) {
            var live = document.createElement('span');
            live.className = 'live';
            live.textContent = 'live now';
            li.appendChild(live);
          } else {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'ghost-dark small';
            b.textContent = 'Put this back';
            b.addEventListener('click', function () { restore(v, b); });
            li.appendChild(b);
          }
          versionList.appendChild(li);
        });
      })
      .catch(function () { versionMsg.textContent = 'Could not reach the site. Try again in a moment.'; });
  });

  document.getElementById('version-close').addEventListener('click', function () {
    versions.hidden = true;
  });

  function prettyDate(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return iso || '';
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
         + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  function restore(v, button) {
    if (dirty && !window.confirm(
      'You have changes on this page that are not saved. Putting an earlier version back will lose them. Carry on?')) return;

    button.disabled = true;
    button.textContent = 'Putting it back…';

    fetch('/api/versions', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: current.path, sha: v.sha })
    })
      .then(function (r) {
        if (r.status === 401) { show('gate'); return null; }
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (res) {
        if (!res) return;
        if (!res.ok) {
          edSay(res.d.error || 'That version could not be put back.', 'bad');
          button.disabled = false; button.textContent = 'Put this back';
          return;
        }
        versions.hidden = true;
        dirty = false;
        /* Reload rather than patch the screen: what is on the page now came
           from the repository, so it should be read back from there. */
        var b = document.querySelector('.sidebar .page-btn[data-path="' + current.path + '"]');
        openPage(current.path, b);
        edSay(res.d.unchanged
          ? 'That version is the one already live.'
          : 'Put back. The site updates itself in a minute or two.', 'ok');
      })
      .catch(function () {
        edSay('Could not reach the site. Nothing was changed.', 'bad');
        button.disabled = false; button.textContent = 'Put this back';
      });
  }

  /* If the title changed, the list on the left is now telling him something
     that is not true. */
  function refreshNavName(path, title) {
    var b = document.querySelector('.sidebar .page-btn[data-path="' + path + '"]');
    if (!b) return;
    var tag = b.querySelector('.tag');
    b.textContent = title;
    if (tag) b.appendChild(tag);
  }

  /* ------------------------------------------------------------- reordering */

  /* Position is stored in the file, so moving is a save like any other and
     lands in the history with the rest. Both neighbours move in one commit,
     so the list is never briefly holding two articles in one place. */
  function moveArticle(direction) {
    if (!current || current.type !== 'article') return;
    if (dirty && !window.confirm(
      'You have changes on this article that are not saved. Moving it will lose them. Carry on?')) return;

    edUp.disabled = edDown.disabled = true;
    edSay('Moving\u2026');

    fetch('/api/article', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ move: direction, path: current.path })
    })
      .then(function (r) {
        if (r.status === 401) { show('gate'); return null; }
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (res) {
        if (!res) return;
        edUp.disabled = edDown.disabled = false;
        if (!res.ok) { edSay(res.d.error || 'That could not be moved.', 'bad'); return; }
        if (res.d.unchanged) {
          edSay(direction === 'up'
            ? 'That is already the first article.'
            : 'That is already the last article.', 'ok');
          return;
        }
        dirty = false;
        var was = current.path;
        loadList().then(function () {
          var b = artList.querySelector('.page-btn[data-path="' + was + '"]');
          if (b) openPage(was, b);
          edSay('Moved. The site updates itself in a minute or two.', 'ok');
        });
      })
      .catch(function () {
        edUp.disabled = edDown.disabled = false;
        edSay('Could not reach the site. Nothing was moved.', 'bad');
      });
  }

  edUp.addEventListener('click', function () { moveArticle('up'); });
  edDown.addEventListener('click', function () { moveArticle('down'); });

  /* ------------------------------------------------------------- removing */

  edDelete.addEventListener('click', function () {
    if (!current || current.type !== 'article') return;
    var name = edTitle.value || 'this article';
    if (!window.confirm('Remove ' + name + ' from the Articles page?\n\n' +
      'It comes off the site at the next update. Earlier versions are still in the history, so it can be put back.')) return;

    edDelete.disabled = true;
    edSay('Removing\u2026');

    fetch('/api/article', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: current.path, sha: current.sha })
    })
      .then(function (r) {
        if (r.status === 401) { show('gate'); return null; }
        return r.json().then(function (d) { return { ok: r.ok, d: d }; });
      })
      .then(function (res) {
        if (!res) return;
        if (!res.ok) { edSay(res.d.error || 'That could not be removed.', 'bad'); edDelete.disabled = false; return; }
        dirty = false;
        current = null;
        editor.hidden = true;
        empty.hidden = false;
        edDelete.disabled = false;
        loadList();
      })
      .catch(function () {
        edSay('Could not reach the site. Nothing was removed.', 'bad');
        edDelete.disabled = false;
      });
  });

  /* Losing an afternoon's typing to a stray click on Sign out is the kind of
     thing that ends an experiment like this. */
  window.addEventListener('beforeunload', function (e) {
    if (!dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  signout.addEventListener('click', function () {
    if (dirty && !window.confirm('You have changes that are not saved. Sign out anyway?')) return;
    dirty = false;
    signout.disabled = true;
    fetch('/api/auth', { method: 'DELETE', credentials: 'same-origin' })
      .catch(function () { /* clearing locally is enough to get back to the gate */ })
      .then(function () { signout.disabled = false; show('gate'); });
  });

  check();
}());
