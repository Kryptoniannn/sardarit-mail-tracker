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
                  if (item && !(item.ts && o.time < item.ts + 90000)) item.opened = true;
                });
                chrome.storage.local.set({ tracked: list });
              });
            }
          })
          .catch(function () {});
      });
    });
  }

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
