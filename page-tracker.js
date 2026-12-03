/* Sardarit Mail Tracker - page-world fallback used for live tests.
 * Self-contained: talks directly to the tracker API, stores state per Gmail
 * account in localStorage, and paints the double-tick marks in Gmail rows. */
(function () {
  if (window.__smtPageTracker) return 'already:' + window.__smtPageTracker;
  var BASE = 'https://smt.srv2197079.hstgr.cloud';
  var TOKEN = '_6SJQQz2Bbufdc8dTkoUGur-ilBnrcEKA45ESBukYv0';
  var acct = (location.pathname.match(/\/u\/(\d+)/) || [0, '0'])[1];
  var KEY = 'smtPageTracked_' + acct;
  var db = [];
  try { db = JSON.parse(localStorage.getItem(KEY) || '[]') || []; } catch (e) { db = []; }
  var since = Number(localStorage.getItem(KEY + '_since') || 0);
  window.__smtPageTracker = db.length;

  function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} }
  function newId() {
    try { return crypto.randomUUID().replace(/-/g, ''); }
    catch (e) { return Date.now().toString(36) + Math.random().toString(36).slice(2, 12); }
  }
  function norm(s) { return (s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function register(rec) {
    try {
      fetch(BASE + '/api/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-smt-token': TOKEN },
        body: JSON.stringify(rec), mode: 'cors', keepalive: true
      }).catch(function () {});
    } catch (e) {}
  }

  function track() {
    var bodies = Array.prototype.slice.call(document.querySelectorAll('div[contenteditable="true"][role="textbox"]'));
    var body = null;
    for (var i = 0; i < bodies.length; i++) if (bodies[i].offsetParent !== null) { body = bodies[i]; break; }
    if (!body || body.dataset.smtTracked === '1') return;
    var subjectInput = document.querySelector('input[aria-label="Subject"]');
    var subject = subjectInput ? (subjectInput.value || '') : '';
    var id = newId();

    var pixel = document.createElement('img');
    pixel.src = BASE + '/pixel/' + id + '.png?t=' + Date.now();
    pixel.width = 1; pixel.height = 1; pixel.alt = '';
    pixel.style.cssText = 'width:1px;height:1px;border:0;';
    pixel.setAttribute('data-smt-id', id);
    body.appendChild(pixel);

    var sig = document.createElement('div');
    sig.textContent = 'Sent with Sardarit Mail Tracker';
    sig.style.cssText = 'font-size:11px;color:#777;margin-top:6px;';
    body.appendChild(sig);

    body.dataset.smtTracked = '1';
    var rec = { id: id, subject: subject, to: '', ts: Date.now(), opened: false };
    db.unshift(rec); save(); register(rec);
    window.__smtPageTracker = db.length;
    setTimeout(scan, 1500);
    setTimeout(scan, 4500);
    setTimeout(scan, 9000);
  }

  document.addEventListener('mousedown', function (ev) {
    var el = ev.target;
    if (!el || !el.getAttribute) return;
    var label = (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('data-tooltip') || '') + ' ' + (el.textContent || '');
    if (/\bsend\b/i.test(label) && !/send later|schedule/i.test(label)) track();
  }, true);
  document.addEventListener('keydown', function (ev) {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') track();
  }, true);

  function poll() {
    fetch(BASE + '/api/opens?since=' + since, { headers: { 'x-smt-token': TOKEN } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var opens = data.opens || [];
        if (!opens.length) return;
        opens.forEach(function (o) {
          if (o.time > since) since = o.time;
          var item = db.find(function (x) { return x.id === o.id; });
          if (item) item.opened = true;
        });
        localStorage.setItem(KEY + '_since', String(since));
        save(); scan();
      }).catch(function () {});
  }
  setInterval(poll, 2500);
  poll();

  function badge(t, absolute) {
    var b = document.createElement('span');
    b.className = 'smt-check' + (absolute ? ' smt-check-wrap' : '');
    b.title = t.opened ? 'Opened by recipient (Sardarit Mail Tracker)' : 'Sent - not opened yet';
    var green = '#188038', gray = '#9aa0a6';
    b.innerHTML = t.opened
      ? '<svg viewBox="0 0 26 24" width="17" height="14"><path fill="' + green + '" d="M7.5 16.2 3.3 12l-1.4 1.4L7.5 19 19 7l-1.4-1.4z"/><path fill="' + green + '" d="M14.5 16.2 10.3 12l-1.4 1.4 4.6 4.6L20 7l-1.4-1.4z"/></svg>'
      : '<svg viewBox="0 0 24 24" width="14" height="14"><path fill="' + gray + '" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>';
    return b;
  }

  function scan() {
    var byId = {}, bySubject = {};
    db.forEach(function (t) {
      if (t.threadId) byId[t.threadId] = t;
      if (t.messageId) byId[t.messageId] = t;
      bySubject[norm(t.subject)] = t;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.zA'), function (row) {
      if (row.querySelector('.smt-check')) return;
      var el = row.querySelector('.bqe[data-thread-id], .bqe[data-legacy-thread-id]');
      var tid = el ? (el.getAttribute('data-legacy-thread-id') || el.getAttribute('data-thread-id') || '') : '';
      var mid = el ? (el.getAttribute('data-legacy-last-message-id') || tid) : '';
      var t = byId[tid] || byId[mid];
      if (!t) {
        var s = row.querySelector('.bog');
        var key = s ? norm(s.textContent) : '';
        if (key) t = bySubject[key];
      }
      if (!t) return;
      if (tid && (!t.threadId || !t.messageId)) {
        t.threadId = t.threadId || tid;
        t.messageId = t.messageId || mid;
        byId[tid] = t; save();
      }
      var cell = row.querySelector('.yX');
      if (!cell) return;
      cell.style.position = 'relative';
      var b = badge(t, true);
      b.style.cssText = 'position:absolute;left:0;top:50%;transform:translateY(-50%);z-index:3;display:inline-flex;align-items:center;';
      cell.insertBefore(b, cell.firstChild);
      cell.style.paddingLeft = '20px';
    });
  }

  var mo = new MutationObserver(function () {
    clearTimeout(window.__smtT);
    window.__smtT = setTimeout(scan, 400);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  scan();
  return 'installed:' + db.length;
})();
