(function () {
  var BASE = 'https://smt.srv2197079.hstgr.cloud';
  var filter = 'all', data = { sent: [], opens: [] };
  var token = '', user = null;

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
  var $ = function (id) { return document.getElementById(id); };
  var PROXY = { test: smtIsRecipientUA };

  try { chrome.action.setBadgeText({ text: '' }); } catch (e) {}
  try { $('ver').textContent = 'v' + chrome.runtime.getManifest().version; } catch (e) {}

  function ago(ts) {
    var d = Math.max(0, Date.now() - ts), m = Math.floor(d / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    var h = Math.floor(m / 60);
    if (h < 24) return h + ' hr ago';
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function clock(ts) { return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }

  // Same rule as the Gmail page: when a phone mail app opens a conversation it
  // loads every message's pixel at once, so only the first open of a burst counts.
  var BURST_MS = 120000;
  function baseSubject(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/^((re|fwd|fw|aw|sv|tr)\s*:\s*)+/i, ''); }

  function build() {
    var real = {};
    var burst = [];
    (data.opens || []).slice().sort(function (a, b) { return a.time - b.time; }).forEach(function (o) {
      var ua = String(o.ua || '');
      if (!PROXY.test(ua)) return;
      var s = (data.sent || []).find(function (x) { return x.id === o.id; });
      // proxy opens are real recipient opens; don't suppress by clock
      var key = 's:' + baseSubject(o.subject || (s && s.subject) || '');
      burst = burst.filter(function (b) { return o.time - b.time <= BURST_MS; });
      var same = null;
      for (var i = 0; i < burst.length; i++) if (burst[i].key === key) { same = burst[i]; break; }
      if (same && same.id !== o.id) return; // collateral load from the same thread
      if (!same) burst.push({ key: key, id: o.id, time: o.time });
      (real[o.id] = real[o.id] || []).push(o.time);
    });
    return (data.sent || []).map(function (s) {
      var t = real[s.id] || [];
      return { id: s.id, subject: s.subject, ts: s.ts, opens: t.length, last: t.length ? Math.max.apply(null, t) : 0 };
    });
  }

  var TICK1 = '<svg viewBox="0 0 24 24"><path fill="#9aa0a6" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>';
  var TICK2 = '<svg viewBox="0 0 30 24"><path fill="#16d3a0" d="M7.5 16.2 3.3 12l-1.4 1.4L7.5 19 19 7l-1.4-1.4z"/><path fill="#16d3a0" d="M17.5 16.2 13.3 12l-1.4 1.4 4.6 4.6L23 7l-1.4-1.4z"/></svg>';

  function render() {
    var rows = build();
    var opened = rows.filter(function (r) { return r.opens > 0; }).length;
    $('nSent').textContent = rows.length;
    $('nOpen').textContent = opened;
    $('nRate').textContent = rows.length ? Math.round(opened * 100 / rows.length) + '%' : '0%';
    var view = rows.filter(function (r) {
      return filter === 'all' || (filter === 'opened' ? r.opens > 0 : r.opens === 0);
    });
    var list = $('list');
    if (!token) {
      list.innerHTML = '<div class="empty">Sign in with Google to see your tracking history.</div>';
      return;
    }
    if (!view.length) {
      list.innerHTML = '<div class="empty">' + (rows.length ? 'Nothing here yet.' : 'No tracked emails yet.<br>Send an email from Gmail!') + '</div>';
      return;
    }
    list.innerHTML = '';
    view.slice(0, 50).forEach(function (r) {
      var row = document.createElement('div'); row.className = 'row';
      var tick = document.createElement('div'); tick.className = 'tick' + (r.opens ? ' op' : '');
      tick.innerHTML = r.opens ? TICK2 : TICK1;
      var info = document.createElement('div'); info.className = 'info';
      var subj = document.createElement('div'); subj.className = 'subj';
      subj.textContent = r.subject || '(no subject)'; subj.title = subj.textContent;
      var meta = document.createElement('div'); meta.className = 'meta';
      meta.innerHTML = r.opens
        ? '<span class="g">Opened ' + ago(r.last) + '</span> · sent ' + clock(r.ts)
        : 'Sent ' + ago(r.ts) + ' · not opened';
      info.appendChild(subj); info.appendChild(meta);
      row.appendChild(tick); row.appendChild(info);
      if (r.opens) { var c = document.createElement('span'); c.className = 'cnt'; c.textContent = r.opens + '×'; row.appendChild(c); }
      list.appendChild(row);
    });
  }

  function showAuthState() {
    $('signedOut').style.display = token ? 'none' : 'block';
    $('signedIn').style.display = token ? 'flex' : 'none';
    $('whoEmail').textContent = (user && (user.email || user.name)) || '';
  }

  function load() {
    if (!token) {
      $('conn').className = 'conn bad';
      $('connTxt').textContent = 'Sign in required';
      $('sync').textContent = '';
      data = { sent: [], opens: [] };
      render();
      return;
    }
    fetch(BASE + '/api/list', { headers: { 'Authorization': 'Bearer ' + token }, cache: 'no-store' })
      .then(function (r) {
        if (r.status === 401) {
          token = ''; user = null;
          chrome.storage.local.remove(['pbToken', 'pbUser']);
          showAuthState();
          throw new Error('auth');
        }
        if (!r.ok) throw new Error('http');
        return r.json();
      })
      .then(function (j) {
        data = j || { sent: [], opens: [] };
        if (j && j.user) { user = j.user; $('whoEmail').textContent = user.email || user.name || ''; }
        $('conn').className = 'conn ok';
        $('connTxt').textContent = 'Live · connected';
        $('sync').textContent = 'synced ' + clock(Date.now());
        render();
      })
      .catch(function (e) {
        if (e && e.message === 'auth') {
          $('conn').className = 'conn bad';
          $('connTxt').textContent = 'Sign in required';
        } else {
          $('conn').className = 'conn bad';
          $('connTxt').textContent = 'Server unreachable';
        }
      });
  }

  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
    b.addEventListener('click', function () {
      filter = b.getAttribute('data-f');
      Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (x) { x.classList.toggle('active', x === b); });
      render();
    });
  });
  $('refresh').addEventListener('click', load);
  $('goGmail').addEventListener('click', function () {
    chrome.tabs.query({ url: 'https://mail.google.com/*' }, function (tabs) {
      if (tabs && tabs.length) { chrome.tabs.update(tabs[0].id, { active: true }); chrome.windows.update(tabs[0].windowId, { focused: true }); }
      else chrome.tabs.create({ url: 'https://mail.google.com/mail/u/0/#sent' });
      window.close();
    });
  });
  $('clearCache').addEventListener('click', function () {
    var msg = $('clearMsg'); msg.textContent = 'Clearing…';
    chrome.storage.local.set({ tracked: [], lastCheck: 0 }, function () {
      chrome.tabs.query({ url: 'https://mail.google.com/*' }, function (tabs) {
        (tabs || []).forEach(function (t) { try { chrome.tabs.sendMessage(t.id, { type: 'SMT_CLEAR_CACHE' }); } catch (e) {} });
        msg.textContent = 'Cache cleared. Gmail tabs will refresh.';
      });
    });
  });

  function cmpVer(a,b){ var pa=String(a||'').split('.').map(Number), pb=String(b||'').split('.').map(Number); for(var i=0;i<Math.max(pa.length,pb.length);i++){ var x=pa[i]||0,y=pb[i]||0; if(x>y) return 1; if(x<y) return -1; } return 0; }
  function checkUpdate(manual) {
    var msg = $('updateMsg'); if (manual) msg.textContent = 'Checking update…';
    var local = chrome.runtime.getManifest().version;
    fetch('https://raw.githubusercontent.com/Kryptoniannn/sardarit-mail-tracker/main/manifest.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (remote) {
        var rv = remote.version || '0.0.0';
        if (cmpVer(rv, local) > 0) {
          msg.innerHTML = '<b style="color:#f9ab00">Update available: v' + rv + '</b> (current v' + local + ').<br>1) Run <b>UPDATE_EXTENSION.cmd</b> in extension folder<br>2) Open <b>edge://extensions</b> and click <b>Reload</b><br>3) Refresh Gmail tab';
          $('checkUpdate').querySelector('svg').style.fill = '#f9ab00';
        } else {
          if (manual) msg.textContent = 'Up to date (v' + local + ').';
        }
      })
      .catch(function () { if (manual) msg.textContent = 'Could not check update (GitHub unreachable).'; });
  }
  $('checkUpdate').addEventListener('click', function () { checkUpdate(true); });
  checkUpdate(false);

  $('btnLogin').addEventListener('click', function () {
    $('loginMsg').textContent = 'Opening Google sign-in…';
    chrome.runtime.sendMessage({ type: 'SMT_LOGIN' }, function (res) {
      if (chrome.runtime.lastError) { $('loginMsg').textContent = 'Could not start sign-in.'; return; }
      if (res && res.ok) $('loginMsg').textContent = 'Complete sign-in in the opened tab…';
      else $('loginMsg').textContent = (res && res.error) ? res.error : 'Sign-in failed.';
    });
  });

  $('btnLogout').addEventListener('click', function () {
    chrome.runtime.sendMessage({ type: 'SMT_LOGOUT' }, function () {
      token = ''; user = null; data = { sent: [], opens: [] };
      showAuthState(); load();
    });
  });

  // Diagnostics: ask the Gmail tab's content script what it currently sees.
  function loadDiag() {
    var el = $('diagMsg');
    if (!el) return;
    chrome.tabs.query({ url: 'https://mail.google.com/*' }, function (tabs) {
      if (!tabs || !tabs.length) { el.textContent = 'Gmail tab: none open'; return; }
      chrome.tabs.sendMessage(tabs[0].id, { type: 'SMT_DIAG' }, function (res) {
        if (chrome.runtime.lastError || !res) { el.textContent = 'Gmail tab: not responding - refresh Gmail once'; return; }
        el.textContent = 'Gmail tab: db ' + res.db + ' · rows ' + res.rows + ' · matched ' + res.matched + ' · badges ' + res.badges + (res.loggedIn ? '' : ' · NOT LOGGED IN');
      });
    });
  }
  loadDiag();

  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== 'local') return;
    if (changes.pbToken || changes.pbUser) {
      chrome.storage.local.get({ pbToken: '', pbUser: null }, function (d) {
        token = d.pbToken || ''; user = d.pbUser || null;
        showAuthState(); load();
      });
    }
  });

  chrome.storage.local.get({ pbToken: '', pbUser: null }, function (d) {
    token = d.pbToken || ''; user = d.pbUser || null;
    showAuthState();
    load();
  });

  setInterval(load, 5000);
})();
