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
    chrome.storage.local.set({ pbToken: token || '', pbUser: user || null }, function () { cb && cb(); });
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
    poll();
  });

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
              var isMailProxy = /GoogleImageProxy|YahooMailProxy|Microsoft Outlook|Thunderbird|Zimbra/i.test(ua);
              var isDirectBrowser = /Mozilla\//i.test(ua) && !isMailProxy;
              if (/OpenCode|Electron/i.test(ua) || isDirectBrowser) return;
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

  function updateRules() {
    getUid(function (uid) {
      chrome.tabs.query({ url: 'https://mail.google.com/*' }, function (tabs) {
        var tabIds = tabs.map(function (t) { return t.id; });
        var rules = [];
        if (tabIds.length) {
          var px = '\\\\/pixel\\\\/[0-9a-fA-F]+\\\\.png.*[?&]u=' + uid + '(?:$|&)';
          rules.push({ id: 2, priority: 1, action: { type: 'block' },
            condition: { regexFilter: '.*' + px, resourceTypes: ['image'], tabIds: tabIds } });
          rules.push({ id: 1, priority: 2,
            action: { type: 'redirect', redirect: { regexSubstitution: '\\\\1' } },
            condition: { regexFilter: '.*(?:meips|proxy).*#(.*' + px + '.*)', resourceTypes: ['image'], tabIds: tabIds } });
        }
        chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [1, 2], addRules: rules }, function () {
          if (chrome.runtime.lastError) console.warn('SMT rules:', chrome.runtime.lastError.message);
        });
      });
    });
  }
  chrome.runtime.onInstalled.addListener(updateRules);
  chrome.runtime.onStartup.addListener(updateRules);
  chrome.tabs.onUpdated.addListener(function (id, info, tab) {
    if (tab && tab.url && tab.url.indexOf('https://mail.google.com') === 0) updateRules();
  });
  chrome.tabs.onRemoved.addListener(updateRules);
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
  });
})();
