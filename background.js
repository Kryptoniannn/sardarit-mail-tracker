/* Sardarit Mail Tracker - service worker. */
(function () {
  'use strict';

  var DEFAULT_BASE = 'https://smt.srv2197079.hstgr.cloud';
  var DEFAULT_TOKEN = '_6SJQQz2Bbufdc8dTkoUGur-ilBnrcEKA45ESBukYv0';

  function ensureAlarm() {
    chrome.alarms.get('smt-poll', function (a) {
      if (!a) chrome.alarms.create('smt-poll', { periodInMinutes: 1 });
    });
  }

  chrome.runtime.onInstalled.addListener(function () {
    chrome.storage.sync.set({ trackerBase: DEFAULT_BASE, trackerToken: DEFAULT_TOKEN });
    ensureAlarm();
  });

  chrome.runtime.onStartup.addListener(ensureAlarm);
  ensureAlarm();

  chrome.alarms.onAlarm.addListener(function (a) {
    if (a.name !== 'smt-poll') return;
    poll();
  });

  function poll() {
    chrome.storage.sync.get({ trackerBase: DEFAULT_BASE, trackerToken: DEFAULT_TOKEN }, function (s) {
      var base = (s.trackerBase || DEFAULT_BASE).replace(/\/$/, '');
      var token = s.trackerToken || DEFAULT_TOKEN;
      chrome.storage.local.get({ lastCheck: 0 }, function (st) {
        fetch(base + '/api/opens?since=' + encodeURIComponent(st.lastCheck || 0), {
          headers: { 'x-smt-token': token }
        })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            var opens = data.opens || [];
            if (!opens.length) return;
            var newest = st.lastCheck || 0;
            var realOpens = [];
            opens.forEach(function (o) {
              if (o.time > newest) newest = o.time;
              var ua = String(o.ua || '');
              var isMailProxy = /GoogleImageProxy|YahooMailProxy|Microsoft Outlook|Thunderbird|Zimbra/i.test(ua);
              var isDirectBrowser = /Mozilla\//i.test(ua) && !isMailProxy;
              if (/OpenCode|Electron/i.test(ua) || isDirectBrowser) return; // ignore self-opens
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

  // ---- Self-open blocking (like Mailtrack's pixel interceptor) ----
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
          var px = '\\/pixel\\/[0-9a-fA-F]+\\.png.*[?&]u=' + uid + '(?:$|&)';
          rules.push({ id: 2, priority: 1, action: { type: 'block' },
            condition: { regexFilter: '.*' + px, resourceTypes: ['image'], tabIds: tabIds } });
          rules.push({ id: 1, priority: 2,
            action: { type: 'redirect', redirect: { regexSubstitution: '\\1' } },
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

  chrome.runtime.onMessage.addListener(function (msg) {
    if (msg && msg.type === 'SMT_OPEN_POPUP') {
      chrome.action.openPopup && chrome.action.openPopup();
    }
  });
})();
