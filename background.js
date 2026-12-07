/* Sardarit Mail Tracker - service worker (per-user via PocketBase). */
(function () {
  'use strict';

  var API_BASE = 'https://smt.srv2197079.hstgr.cloud';
  var PB_BASE = 'https://pb.srv2197079.hstgr.cloud';

  function ensureAlarm() {
    chrome.alarms.get('smt-poll', function (a) {
      if (!a) chrome.alarms.create('smt-poll', { periodInMinutes: 1 });
    });
  }

  chrome.runtime.onInstalled.addListener(function () {
    chrome.storage.sync.set({ trackerBase: API_BASE });
    ensureAlarm();
  });
  chrome.runtime.onStartup.addListener(ensureAlarm);
  ensureAlarm();

  function getAuth(cb) {
    chrome.storage.local.get({ pbToken: '', pbUser: null }, function (d) {
      cb(d.pbToken || '', d.pbUser || null);
    });
  }

  function setAuth(token, user, cb) {
    chrome.storage.local.set({ pbToken: token || '', pbUser: user || null, pbRefreshedAt: token ? Date.now() : 0 }, function () { cb && cb(); });
  }

  // Keep the PocketBase session alive: refresh the token every few days.
  function refreshAuth(force) {
    getAuth(function (token, user) {
      if (!token) return;
      chrome.storage.local.get({ pbRefreshedAt: 0 }, function (d) {
        if (!force && Date.now() - (d.pbRefreshedAt || 0) < 3 * 24 * 3600 * 1000) return;
        fetch(PB_BASE + '/api/collections/users/auth-refresh', {
          method: 'POST',
          headers: { 'Authorization': token }
        })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) {
            if (j && j.token && j.record) {
              setAuth(j.token, { id: j.record.id, email: j.record.email, name: j.record.name || '', avatar: j.record.avatar || '' });
            }
          })
          .catch(function () {});
      });
    });
  }

  function clearAuth(cb) {
    chrome.storage.local.remove(['pbToken', 'pbUser'], function () { cb && cb(); });
  }

  // ---- OAuth (Google via PocketBase) ----
  function startOAuth(sendResponse) {
    fetch(PB_BASE + '/api/collections/users/auth-methods')
      .then(function (r) { return r.json(); })
      .then(function (methods) {
        var provider = (methods.oauth2 && methods.oauth2.providers || []).find(function (p) { return p.name === 'google'; });
        if (!provider) { sendResponse({ ok: false, error: 'Google provider not configured' }); return; }
        var redirectURL = PB_BASE + '/api/oauth2-redirect';
        var authURL = provider.authURL + encodeURIComponent(redirectURL);
        chrome.storage.local.set({ pbOAuthPending: { state: provider.state, codeVerifier: provider.codeVerifier, redirectURL: redirectURL, startedAt: Date.now() } }, function () {
          chrome.tabs.create({ url: authURL }, function (tab) {
            chrome.storage.local.set({ pbOAuthTabId: tab && tab.id });
            sendResponse({ ok: true, started: true });
          });
        });
      })
      .catch(function (e) { sendResponse({ ok: false, error: String(e) }); });
  }

  chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
    var url = (changeInfo && changeInfo.url) || (tab && tab.url) || '';
    if (url.indexOf(PB_BASE + '/api/oauth2-redirect') !== 0) return;
    chrome.storage.local.get({ pbOAuthPending: null, pbOAuthTabId: null }, function (d) {
      var pending = d.pbOAuthPending;
      if (!pending) return;
      // only handle the tab we opened (or any redirect if pending)
      if (d.pbOAuthTabId && tabId !== d.pbOAuthTabId) return;
      try {
        var u = new URL(url);
        var code = u.searchParams.get('code');
        var state = u.searchParams.get('state');
        var err = u.searchParams.get('error');
        if (err || !code) {
          chrome.storage.local.remove(['pbOAuthPending', 'pbOAuthTabId']);
          return;
        }
        if (pending.state && state !== pending.state) return;
        // exchange code for token
        fetch(PB_BASE + '/api/collections/users/auth-with-oauth2', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'google',
            code: code,
            codeVerifier: pending.codeVerifier,
            redirectURL: pending.redirectURL
          })
        })
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res && res.token && res.record) {
              setAuth(res.token, { id: res.record.id, email: res.record.email, name: res.record.name || '', avatar: res.record.avatar || '' }, function () {
                chrome.storage.local.remove(['pbOAuthPending', 'pbOAuthTabId']);
                chrome.tabs.remove(tabId, function () { chrome.runtime.lastError; });
                poll();
              });
            } else {
              chrome.storage.local.remove(['pbOAuthPending', 'pbOAuthTabId']);
            }
          })
          .catch(function () {
            chrome.storage.local.remove(['pbOAuthPending', 'pbOAuthTabId']);
          });
      } catch (e) {
        chrome.storage.local.remove(['pbOAuthPending', 'pbOAuthTabId']);
      }
    });
  });

  // ---- Poll opens (per-user) ----
  chrome.alarms.onAlarm.addListener(function (a) {
    if (a.name !== 'smt-poll') return;
    refreshAuth();
    poll();
  });
  chrome.runtime.onStartup.addListener(refreshAuth);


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

  function poll() {
    getAuth(function (token) {
      if (!token) return;
      chrome.storage.local.get({ lastCheck: 0 }, function (st) {
        fetch(API_BASE + '/api/opens?since=' + encodeURIComponent(st.lastCheck || 0), {
          headers: { 'Authorization': 'Bearer ' + token }
        })
          .then(function (r) {
            if (r.status === 401) { clearAuth(); return null; }
            return r.json();
          })
          .then(function (data) {
            if (!data) return;
            var opens = data.opens || [];
            if (!opens.length) return;
            var newest = st.lastCheck || 0;
            var realOpens = [];
            opens.forEach(function (o) {
              if (o.time > newest) newest = o.time;
              var ua = String(o.ua || '');
              if (!smtIsRecipientUA(ua)) return;
              realOpens.push(o);
            });
            chrome.storage.local.set({ lastCheck: newest });
            if (realOpens.length) {
              chrome.action.setBadgeText({ text: String(realOpens.length) });
              chrome.storage.local.get({ tracked: [] }, function (d) {
                var list = d.tracked || [];
                realOpens.forEach(function (o) {
                  var item = list.find(function (x) { return x.id === o.id; });
                  if (item && !(item.ts && o.time < item.ts + 10000)) item.opened = true;
                });
                chrome.storage.local.set({ tracked: list });
              });
            }
          })
          .catch(function () {});
      });
    });
  }

  // ---- Self-open blocking ----
  function getUid(cb) {
    chrome.storage.local.get('smtUid', function (d) {
      if (d && d.smtUid) return cb(d.smtUid);
      var id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      chrome.storage.local.set({ smtUid: id }, function () { cb(id); });
    });
  }

  // Block our own tracking pixel everywhere in this browser profile, so opening
  // your own sent mail (any Gmail tab/window) never reaches the server as an "open".
  function updateRules() {
    getUid(function (uid) {
      if (!uid) return;
      // NOTE: Chrome DNR uses RE2, which does NOT support non-capturing groups
      // (?:...). Using them made the whole rule set invalid and nothing was
      // installed. Keep only plain groups; the redirect substitution refers to
      // group 2 (the captured original pixel URL).
      var px = '\\/pixel\\/[0-9a-fA-F]+\\.png.*[?&]u=' + uid + '($|&)';
      var addRules = [
        { id: 2, priority: 1, action: { type: 'block' },
          condition: { regexFilter: '.*' + px, resourceTypes: ['image'] } },
        { id: 1, priority: 2,
          action: { type: 'redirect', redirect: { regexSubstitution: '\\2' } },
          condition: { regexFilter: '.*(meips|proxy).*#(.*' + px + '.*)', resourceTypes: ['image'] } }
      ];
      chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [1, 2], addRules: addRules }, function () {
        if (chrome.runtime.lastError) console.warn('SMT rules:', chrome.runtime.lastError.message);
      });
    });
  }
  chrome.runtime.onInstalled.addListener(updateRules);
  chrome.runtime.onStartup.addListener(updateRules);
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'local' && changes.smtUid && changes.smtUid.newValue) updateRules();
  });
  updateRules();

  chrome.notifications.onClicked.addListener(function (id) {
    chrome.action.openPopup && chrome.action.openPopup();
    chrome.notifications.clear(id);
  });

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (msg && msg.type === 'SMT_OPEN_POPUP') {
      chrome.action.openPopup && chrome.action.openPopup();
    }
    if (msg && msg.type === 'SMT_LOGIN') {
      startOAuth(sendResponse);
      return true;
    }
    if (msg && msg.type === 'SMT_LOGOUT') {
      clearAuth(function () { sendResponse({ ok: true }); });
      return true;
    }
    if (msg && msg.type === 'SMT_GET_AUTH') {
      getAuth(function (token, user) { sendResponse({ ok: !!token, token: token, user: user }); });
      return true;
    }
    if (msg && msg.type === 'SMT_GET_UID') {
      getUid(function (uid) { sendResponse({ uid: uid }); });
      return true;
    }
    if (msg && msg.type === 'SMT_REFRESH_AUTH') {
      // API said 401: the token expired, renew it now.
      refreshAuth(true);
      sendResponse({ ok: true });
      return true;
    }
  });
})();
