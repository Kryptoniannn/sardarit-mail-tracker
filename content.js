/* Sardarit Mail Tracker - Content Script (MV3, per-user) */
(function () {
  if (window.__smtInitialized) return;
  window.__smtInitialized = true;
  var GEN = (window.__smtGen = (window.__smtGen || 0) + 1);
  function alive() { return window.__smtGen === GEN; }

  var BASE = 'https://smt.srv2197079.hstgr.cloud';
  var AUTH_TOKEN = '';
  var acct = (location.pathname.match(/\/u\/(\d+)/) || [0, '0'])[1];
  var KEY = 'smtTracked_' + acct;
  var SCHEMA = '6';
  var UID = '';
  function syncToken(v) {
    AUTH_TOKEN = v || '';
    try { if (AUTH_TOKEN) localStorage.setItem('smtPbToken', AUTH_TOKEN); else localStorage.removeItem('smtPbToken'); } catch (e) {}
  }
  function storeUid(v) {
    UID = v || '';
    try { if (UID) localStorage.setItem('smtUid', UID); } catch (e) {}
  }
  function ensureUid(cb) {
    if (UID) return cb(UID);
    try {
      chrome.runtime.sendMessage({ type: 'SMT_GET_UID' }, function (res) {
        if (chrome.runtime.lastError) res = null;
        if (res && res.uid) { storeUid(res.uid); return cb(UID); }
        chrome.storage.local.get('smtUid', function (d) { storeUid((d && d.smtUid) || ''); cb(UID); });
      });
    } catch (e) {
      // Extension context is gone (reloaded): fall back to the mirrored value.
      try { storeUid(localStorage.getItem('smtUid') || ''); } catch (e2) {}
      cb(UID);
    }
  }
  function authFromStorage() {
    try {
      chrome.storage.local.get(['smtUid','pbToken'], function (d) {
        if (chrome.runtime.lastError) { authFallback(); return; }
        storeUid((d && d.smtUid) || '');
        syncToken((d && d.pbToken) || '');
        if (!UID) ensureUid(function(){});
      });
    } catch (e) { authFallback(); }
  }
  function authFallback() {
    // The extension was reloaded while this tab stayed open: chrome.* is dead,
    // but the page can still use the token mirrored in localStorage.
    try {
      if (!AUTH_TOKEN) AUTH_TOKEN = localStorage.getItem('smtPbToken') || '';
      if (!UID) UID = localStorage.getItem('smtUid') || '';
    } catch (e) {}
  }
  authFromStorage();
  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local') return;
      if (changes.pbToken) { syncToken(changes.pbToken.newValue || ''); if (AUTH_TOKEN) mergeServerSent(true); scanRows(); }
      if (changes.smtUid && changes.smtUid.newValue) UID = changes.smtUid.newValue;
    });
  } catch (e) {}
  try {
    if (localStorage.getItem('smtSchema') !== SCHEMA) {
      Object.keys(localStorage).forEach(function (k) { if (k.indexOf('smtTracked_') === 0) localStorage.removeItem(k); });
      localStorage.setItem('smtSchema', SCHEMA);
    }
  } catch (e) {}

  try {
    if (localStorage.getItem('smtIdFix1') !== '1') {
      Object.keys(localStorage).forEach(function (k) {
        if (k.indexOf('smtTracked_') === 0 && k.indexOf('_since') === -1) {
          try {
            var arr = JSON.parse(localStorage.getItem(k) || '[]') || [];
            arr.forEach(function (x) { delete x.threadId; delete x.messageId; });
            localStorage.setItem(k, JSON.stringify(arr));
          } catch (e) {}
        }
      });
      localStorage.setItem('smtIdFix1', '1');
    }
  } catch (e) {}

  function authHeaders(extra) {
    var h = Object.assign({}, extra || {});
    if (AUTH_TOKEN) h['Authorization'] = 'Bearer ' + AUTH_TOKEN;
    return h;
  }
  function isLoggedIn() { return !!AUTH_TOKEN; }

  function loadDB() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]') || []; } catch (e) { return []; }
  }
  function saveDB(db) {
    try { localStorage.setItem(KEY, JSON.stringify(db.slice(0, 500))); } catch (e) {}
  }
  function getSince() { return Number(localStorage.getItem(KEY + '_since') || 0); }
  function setSince(v) { try { localStorage.setItem(KEY + '_since', String(v)); } catch (e) {} }

  function newId() {
    try { return crypto.randomUUID().replace(/-/g, ''); }
    catch (e) {
      var out = '';
      for (var i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
      return out;
    }
  }
  function norm(s) { return (s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }

  function markRegistered(id) {
    var db = loadDB();
    var it = db.find(function (x) { return x.id === id; });
    if (it && !it.registered) { it.registered = true; saveDB(db); }
  }

  function register(rec) {
    if (!isLoggedIn()) return;
    try {
      fetch(BASE + '/api/send', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(rec), mode: 'cors', keepalive: true
      }).then(function (r) {
        if (r && r.ok) markRegistered(rec.id);
      }).catch(function () {});
    } catch (e) {}
  }

  // Retry registrations that failed (offline, expired token, server hiccup)
  function retryPending() {
    if (!isLoggedIn()) return;
    var db = loadDB();
    var pending = db.filter(function (x) { return !x.registered && (x.attempts || 0) < 30; }).slice(0, 3);
    if (!pending.length) return;
    pending.forEach(function (x) { x.attempts = (x.attempts || 0) + 1; });
    saveDB(db);
    pending.forEach(register);
  }

  // Page-world bridge: captures Gmail's real thread/message ids at send time.
  function injectBridge() {
    try {
      if (document.getElementById('smt-bridge')) return;
      var sc = document.createElement('script');
      sc.id = 'smt-bridge';
      sc.src = chrome.runtime.getURL('gmail-inject.js');
      (document.head || document.documentElement).appendChild(sc);
      sc.onload = function () { sc.remove(); };
    } catch (e) {}
  }
  injectBridge();
  document.addEventListener('smt-sent', function (ev) {
    var d = ev && ev.detail;
    if (!d || !d.id) return;
    var db = loadDB();
    var item = db.find(function (x) { return x.id === d.id; });
    if (!item) return;
    // bridge ids are heuristic guesses: not trusted (rows are matched by time+subject)
    scanRows();
  });

  var BLANK_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  function ensureComposePixel(body) {
    var pixel = body.querySelector('img[data-smt-pending="1"]');
    if (pixel) return pixel;
    var id = newId();
    pixel = document.createElement('img');
    pixel.src = BLANK_PIXEL;
    pixel.width = 1; pixel.height = 1; pixel.alt = '';
    pixel.style.cssText = 'width:1px!important;height:1px!important;border:0!important;opacity:0!important;display:inline!important;max-width:1px!important;max-height:1px!important;';
    pixel.setAttribute('data-smt-pending', '1');
    pixel.setAttribute('data-smt-id', id);
    body.appendChild(pixel);
    return pixel;
  }

  function findComposeBody(btn) {
    if (btn && btn.closest) {
      var dlg = btn.closest('[role="dialog"]');
      if (dlg) {
        var b = dlg.querySelector('div[contenteditable="true"][role="textbox"]');
        if (b) return b;
      }
    }
    var bodies = Array.prototype.slice.call(document.querySelectorAll('div[contenteditable="true"][role="textbox"]'));
    for (var i = 0; i < bodies.length; i++) if (bodies[i].offsetParent !== null) return bodies[i];
    return null;
  }

  function trackCurrentCompose(btn) {
    if (!isLoggedIn()) return; // don't track until signed in
    var body = findComposeBody(btn);
    if (!body) return;

    // Never reuse a pixel from quoted text (reply/forward of one of your own tracked
    // mails): that would give the new mail the OLD mail's id. Strip old pixels from
    // the quote and always use a fresh pending pixel for this send.
    Array.prototype.forEach.call(body.querySelectorAll('img[data-smt-id]'), function (im) {
      if (im.getAttribute('data-smt-pending') !== '1') im.remove();
    });
    var pixel = ensureComposePixel(body);
    var id = pixel.getAttribute('data-smt-id');
    if (!id) return;
    if (body.dataset.smtTracked === '1') return;

    body.dataset.smtTracked = '1';
    ensureUid(function (uid) {
      pixel.src = BASE + '/pixel/' + id + '.png?u=' + encodeURIComponent(uid || '') + '&t=' + Date.now();
      pixel.removeAttribute('data-smt-pending');
    });

    var scope = body.closest('[role="dialog"]') || document;
    var subjectInput = scope.querySelector('input[name="subjectbox"]') || scope.querySelector('input[aria-label="Subject"]');
    var subject = subjectInput ? (subjectInput.value || '') : '';
    var snippet = norm((body.innerText || '').slice(0, 120));
    var rec = { id: id, subject: subject, to: '', ts: Date.now(), opened: false, snippet: snippet };
    try { document.dispatchEvent(new CustomEvent('smt-pending', { detail: { id: id, subject: subject } })); } catch (e) {}
    var db = loadDB();
    if (!db.find(function (x) { return x.id === id; })) {
      db.unshift(rec);
      saveDB(db);
      register(rec);
    }

    [1500, 4000, 8000, 15000].forEach(function (ms) { setTimeout(scanRows, ms); });
  }

  document.addEventListener('mousedown', function (ev) {
    var el = ev.target;
    if (!el || !el.closest) return;
    var btn = el.closest('[role="button"], [data-tooltip], button');
    if (!btn) return;
    var label = (btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('data-tooltip') || '') + ' ' + (btn.textContent || '');
    if (/\bsend\b|পাঠান|भेजें|senden|enviar|envoyer/i.test(label)) {
      trackCurrentCompose(btn);
    }
  }, true);

  document.addEventListener('keydown', function (ev) {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') trackCurrentCompose(null);
  }, true);

  // Track threads the user opens in Gmail so their own opens can be ignored
  // even when they arrive through Gmail's image proxy (which DNR cannot block).
  var selfViews = [];
  var serverOffset = 0;
  function pushSelfView() {
    var h = document.querySelector('h2.hP') || document.querySelector('.hP');
    var subj = norm(h ? h.textContent : '');
    if (!subj) return;
    selfViews.push({ at: Date.now(), subject: subj });
    if (selfViews.length > 25) selfViews.shift();
  }
  window.addEventListener('hashchange', function () { setTimeout(pushSelfView, 800); });
  document.addEventListener('click', function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest('.zA')) setTimeout(pushSelfView, 1200);
  }, true);

  function isSelfViewOpen(o, item) {
    var subj = norm(o.subject || (item && item.subject) || '');
    if (!subj) return false;
    for (var i = 0; i < selfViews.length; i++) {
      var v = selfViews[i];
      // open must be close to the moment you viewed that thread (server clock)
      if (Math.abs((v.at + serverOffset) - o.time) > 180000) continue;
      if (v.subject.indexOf(subj) !== -1 || subj.indexOf(v.subject) !== -1) return true;
    }
    return false;
  }


  // Recipient open vs. your own browser: your own browsers (incl. phone Chrome/Vivaldi,
  // "Mobile Safari") are NOT recipient opens. Mail proxies / mail apps / webviews are.
  function smtIsRecipientUA(ua) {
    ua = String(ua || '');
    if (/OpenCode|Electron/i.test(ua)) return false;
    if (/GoogleImageProxy|ggpht|YahooMailProxy|Microsoft Outlook|Thunderbird|Zimbra|CFNetwork|Edge\/12\.246/i.test(ua)) return true;
    if (!/Mozilla\//i.test(ua)) return true;
    if (/;\s*wv\)/i.test(ua)) return true;
    if (/(Chrome|CriOS|Firefox|FxiOS|Safari|Edg|OPR|Vivaldi)\//i.test(ua)) return false;
    return true;
  }

  // Gmail app on the phone renders every message of a conversation, so opening
  // ONE mail loads the pixels of ALL mails in that thread within seconds. Only
  // the first open of such a burst is the mail the user actually opened.
  var BURST_MS = 120000;
  var burstRecent = [];
  function baseSubject(s) {
    return norm(s).replace(/^((re|fwd|fw|aw|sv|tr)\s*:\s*)+/i, '');
  }
  function burstKey(item, o) {
    if (item && item.threadId) return 't:' + item.threadId;
    return 's:' + baseSubject(o.subject || (item && item.subject) || '');
  }
  function isCollateralOpen(item, o) {
    var key = burstKey(item, o);
    burstRecent = burstRecent.filter(function (b) { return o.time - b.time <= BURST_MS; });
    var same = null;
    for (var i = 0; i < burstRecent.length; i++) {
      if (burstRecent[i].key === key) { same = burstRecent[i]; break; }
    }
    if (same && same.id !== o.id) return true;
    if (!same) burstRecent.push({ key: key, id: o.id, time: o.time });
    return false;
  }

  // Local cache can be wiped (schema bump, extension reload) and mails can be
  // sent from another device, so the server's sent list is the source of truth.
  var lastSentSync = 0;
  function mergeServerSent(force) {
    if (!isLoggedIn()) return;
    if (!force && loadDB().length && Date.now() - lastSentSync < 60000) return;
    lastSentSync = Date.now();
    fetch(BASE + '/api/list', { headers: authHeaders({}), cache: 'no-store' })
      .then(function (r) {
        if (r.status === 401) { requestTokenRefresh(); return null; }
        return r.ok ? r.json() : null;
      })
      .then(function (j) {
        if (!j || !j.sent) return;
        var db = loadDB();
        var changed = false;
        j.sent.forEach(function (s) {
          if (!s || !s.id) return;
          var it = db.find(function (x) { return x.id === s.id; });
          if (!it) {
            db.push({ id: s.id, subject: s.subject || '', to: s.to || '', ts: s.ts || 0, opened: false });
            changed = true;
          } else if ((s.subject && s.subject !== it.subject) || (s.ts && s.ts !== it.ts)) {
            it.subject = s.subject || it.subject;
            it.ts = s.ts || it.ts;
            changed = true;
          }
        });
        if (changed) { saveDB(db); scanRows(); }
      })
      .catch(function () {});
  }

  var lastRefreshAsk = 0;
  function requestTokenRefresh() {
    if (Date.now() - lastRefreshAsk < 60000) return;
    lastRefreshAsk = Date.now();
    try { chrome.runtime.sendMessage({ type: 'SMT_REFRESH_AUTH' }, function () { void chrome.runtime.lastError; }); } catch (e) {}
  }

  function pollOpens() {
    if (!isLoggedIn()) return;
    mergeServerSent(false);
    var since = getSince();
    fetch(BASE + '/api/opens?since=' + since, { headers: authHeaders({}), cache: 'no-store' })
      .then(function (r) {
        if (r.status === 401) { requestTokenRefresh(); return null; }
        if (!r.ok) return null;
        var d = r.headers.get('date');
        if (d) { var t = new Date(d).getTime(); if (!isNaN(t)) serverOffset = t - Date.now(); }
        return r.json();
      })
      .then(function (data) {
        if (!data) return;
        var opens = data.opens || [];
        if (!opens.length) return;
        var db = loadDB();
        var updated = false;
        var newest = since;
        opens.forEach(function (o) {
          if (o.time > newest) newest = o.time;
          var ua = String(o.ua || '');
          var isMailProxy = smtIsRecipientUA(ua);
          var isSelf = !isMailProxy;
          if (isSelf) return;
          var item = db.find(function (x) { return x.id === o.id; });
          if (isSelfViewOpen(o, item)) return;
          if (!(item && item.opened) && isCollateralOpen(item, o)) return;
          if (item) {
            // Only suppress very fast non-proxy opens: proxy opens are real recipient
            // opens and must count even if the local clock is skewed.
            if (!isMailProxy && item.ts && o.time < item.ts + 10000) return;
            if (!item.opened) { item.opened = true; updated = true; }
          } else {
            db.push({ id: o.id, subject: o.subject || '', to: '', ts: o.time, opened: true, phantom: true });
            updated = true;
          }
        });
        // small overlap so two opens arriving around the same moment are never skipped
        setSince(newest > 5000 ? newest - 5000 : 0);
        if (updated) { saveDB(db); scanRows(); }
      })
      .catch(function () {});
  }

  setInterval(function(){ if(alive()) { retryPending(); pollOpens(); } }, 2500);
  retryPending();
  mergeServerSent(true);
  pollOpens();

  function createBadge(t) {
    var b = document.createElement('span');
    b.className = 'smt-check smt-check-wrap';
    b.title = t.opened ? 'Opened by recipient (Sardarit Mail Tracker)' : 'Sent - not opened yet';
    var green = '#188038', gray = '#9aa0a6';
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    if (t.opened) {
      svg.setAttribute('viewBox', '0 0 30 24');
      svg.setAttribute('width', '20'); svg.setAttribute('height', '14');
      var p1 = document.createElementNS(svgNS, 'path'); p1.setAttribute('fill', green);
      p1.setAttribute('d', 'M7.5 16.2 3.3 12l-1.4 1.4L7.5 19 19 7l-1.4-1.4z');
      var p2 = document.createElementNS(svgNS, 'path'); p2.setAttribute('fill', green);
      p2.setAttribute('d', 'M17.5 16.2 13.3 12l-1.4 1.4 4.6 4.6L23 7l-1.4-1.4z');
      svg.appendChild(p1); svg.appendChild(p2);
    } else {
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '14'); svg.setAttribute('height', '14');
      var p = document.createElementNS(svgNS, 'path'); p.setAttribute('fill', gray);
      p.setAttribute('d', 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z');
      svg.appendChild(p);
    }
    b.appendChild(svg);
    b.style.cssText = 'position:absolute;left:2px;top:50%;transform:translateY(-50%);z-index:3;display:inline-flex;align-items:center;pointer-events:auto;';
    return b;
  }

  function clearBadges() {
    Array.prototype.forEach.call(document.querySelectorAll('.smt-check'), function (b) {
      var cell = b.parentNode;
      b.remove();
      if (cell && cell.style && cell.querySelector && !cell.querySelector('.smt-check')) {
        cell.style.paddingLeft = '';
      }
    });
  }

  var lastScan = { at: 0, rows: 0, matched: 0, badges: 0 };

  function rowTime(row) {
    var el = row.querySelector('td.xW span[title], .xW span[title], td.xW span');
    if (!el) return 0;
    var t = el.getAttribute('title') || el.textContent || '';
    var d = new Date(t);
    if (!isNaN(d.getTime())) return d.getTime();
    var m = String(t).match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (!m) return 0;
    var h = +m[1];
    if (m[3]) { var pm = /pm/i.test(m[3]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
    var n = new Date(); n.setHours(h, +m[2], 0, 0);
    return n.getTime();
  }

  function scanRows() {
    // The extension is inactive until the user signs in with Google.
    if (!isLoggedIn()) { clearBadges(); return; }
    var db = loadDB();
    if (!db.length) { clearBadges(); return; }
    var bySubject = {};
    var noSubject = [];
    db.forEach(function (t) {
      // phantom = an open for a mail we have no send record for (old mail,
      // another device). It must never paint a tick on a different row.
      if (t.phantom) return;
      if (t.subject) {
        var sk = norm(t.subject);
        (bySubject[sk] = bySubject[sk] || []).push(t);
      } else noSubject.push(t);
    });

    function firstUnused(list, wantOpened) {
      var fallback = null;
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (used[it.id]) continue;
        if (!!it.opened === wantOpened) return it;
        if (!fallback) fallback = it;
      }
      return fallback;
    }
    function matchSubject(text, wantOpened) {
      var exact = bySubject[text];
      var m = exact && firstUnused(exact, wantOpened);
      if (m) return m;
      for (var k in bySubject) {
        if (!k) continue;
        // Gmail truncates long subjects in the list ("Subjec..."), so also
        // match when the row text is a prefix of the stored subject.
        if (text.indexOf(k) !== -1 || (text.length >= 8 && k.indexOf(text) === 0)) {
          m = firstUnused(bySubject[k], wantOpened);
          if (m) return m;
        }
      }
      return null;
    }

    var used = {};
    var dirty = false;
    var rows = document.querySelectorAll('.zA');
    lastScan.rows = rows.length;
    lastScan.matched = 0;
    Array.prototype.forEach.call(rows, function (row) {
      var existing = row.querySelector('.smt-check');
      var snippetEl = row.querySelector('.y6, .y2');
      var subjectEl = row.querySelector('.bqe, .bog');
      var subjText = norm(subjectEl ? subjectEl.textContent : '');
      var snipText = norm(snippetEl ? snippetEl.textContent : '');
      var keyText = subjText + ' ' + snipText;

      var idEl = row.querySelector('.bqe[data-thread-id], .bqe[data-legacy-thread-id]');
      var tid = idEl ? (idEl.getAttribute('data-legacy-thread-id') || idEl.getAttribute('data-thread-id') || '') : '';
      var mid = idEl ? (idEl.getAttribute('data-legacy-last-message-id') || tid) : '';

      var matched = null;
      if (tid) {
        // A Gmail row is a whole thread. Show the status of the NEWEST tracked
        // mail in it, never an older mail's (opened) state.
        var best = null;
        for (var q = 0; q < db.length; q++) {
          var it = db[q];
          if (used[it.id]) continue;
          if (it.threadId === tid || it.messageId === tid || it.id === tid) {
            if (!best || (it.ts || 0) > (best.ts || 0)) best = it;
          }
        }
        matched = best;
      }
      // Same-subject mails are common: tell rows apart by the send time shown in the row.
      if (!matched) {
        var rowTs = rowTime(row);
        if (rowTs && subjText) {
          var bestT = null, bestD = Infinity;
          for (var z = 0; z < db.length; z++) {
            var c = db[z];
            if (used[c.id] || c.phantom || !c.ts) continue;
            var cs = norm(c.subject);
            if (!cs || !(cs === subjText || (subjText.length >= 8 && cs.indexOf(subjText) === 0) || subjText.indexOf(cs) !== -1)) continue;
            var dd = Math.abs(c.ts - (rowTs + 30000));
            if (dd <= 120000 && dd < bestD) { bestD = dd; bestT = c; }
          }
          matched = bestT;
        }
      }
      var rowGreen = !!(existing && existing.title.indexOf('Opened') !== -1);
      if (!matched) matched = matchSubject(keyText, rowGreen);

      if (!matched && snipText.length >= 6) {
        for (var k = 0; k < db.length; k++) {
          var r = db[k];
          if (used[r.id] || r.phantom || !r.snippet || r.snippet.length < 6) continue;
          var head = r.snippet.slice(0, 30);
          if (snipText.indexOf(head) !== -1 || (snipText.length >= 12 && head.indexOf(snipText.slice(0, 30)) === 0)) { matched = r; break; }
        }
      }

      if (!matched && noSubject.length && (subjText === '(no subject)' || subjText === '')) {
        for (var i = 0; i < noSubject.length; i++) {
          var t = noSubject[i];
          if (used[t.id]) continue;
          if (t.snippet && snipText && (snipText.indexOf(t.snippet.slice(0, 30)) !== -1 || t.snippet.indexOf(snipText.slice(0, 30)) !== -1)) {
            matched = t; break;
          }
        }
      }

      if (!matched) return;
      used[matched.id] = true;
      lastScan.matched++;

      if (tid && (!matched.threadId || !matched.messageId)) {
        matched.threadId = matched.threadId || tid;
        matched.messageId = matched.messageId || mid;
        dirty = true;
      }

      if (existing) {
        var wantGreen = matched.opened;
        var isGreen = existing.title.indexOf('Opened') !== -1;
        if (wantGreen !== isGreen) existing.remove();
        else return;
      }

      var cell = row.querySelector('.yX, .xY.a4W, .xY, td.yX');
      if (!cell) {
        // Layout changed: fall back to the subject cell so the tick still shows.
        var subjEl = row.querySelector('.y6, .bog');
        cell = subjEl ? subjEl.parentNode : null;
        if (cell) cell.style.display = 'inline-flex';
      }
      if (!cell) return;
      cell.style.position = 'relative';
      cell.style.paddingLeft = '22px';
      cell.insertBefore(createBadge(matched), cell.firstChild);
    });
    lastScan.badges = document.querySelectorAll('.smt-check').length;
    lastScan.at = Date.now();
    if (dirty) saveDB(db);
  }

  var mo = new MutationObserver(function () {
    clearTimeout(window.__smtTimer);
    window.__smtTimer = setTimeout(scanRows, 350);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  setInterval(function(){ if(alive()) scanRows(); }, 2000);
  scanRows();

  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (msg && msg.type === 'SMT_DIAG') {
        sendResponse({
          loggedIn: isLoggedIn(),
          db: loadDB().length,
          since: getSince(),
          rows: lastScan.rows,
          matched: lastScan.matched,
          badges: document.querySelectorAll('.smt-check').length,
          scanAgeS: lastScan.at ? Math.round((Date.now() - lastScan.at) / 1000) : null,
          orphan: !(chrome.runtime && chrome.runtime.id)
        });
      }
      if (msg && msg.type === 'SMT_CLEAR_CACHE') {
        try {
          Object.keys(localStorage).forEach(function (k) { if (k.indexOf('smtTracked_') === 0) localStorage.removeItem(k); });
        } catch (e) {}
        location.reload();
      }
    });
  } catch (e) {}
})();
