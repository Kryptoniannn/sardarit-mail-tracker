/* Sardarit Mail Tracker - page-world bridge.
 * Runs inside Gmail's JS context (injected by content.js) so it can observe
 * Gmail's own XHR traffic and recover the real message/thread IDs. */
(function () {
  'use strict';

  var pending = null;

  // Content script -> page world: a send is about to happen.
  document.addEventListener('smt-pending', function (e) {
    if (e && e.detail) pending = e.detail;
  });

  var origOpen = XMLHttpRequest.prototype.open;
  var origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__smtIsSend = /\/sync\/(u\/\d+\/)?i\/s/i.test(url || '');
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    if (this.__smtIsSend && pending) {
      var self = this;
      var p = pending;
      pending = null;
      this.addEventListener('load', function () {
        try {
          var text = self.responseText || '';
          var idx = text.indexOf(p.id);
          var near = idx >= 0
            ? text.slice(Math.max(0, idx - 6000), idx + 6000)
            : text;
          var ids = near.match(/\b[0-9a-f]{16}\b/gi) || [];
          var counts = {};
          ids.forEach(function (x) {
            x = x.toLowerCase();
            counts[x] = (counts[x] || 0) + 1;
          });
          var ranked = Object.keys(counts).sort(function (a, b) {
            return counts[b] - counts[a];
          });
          var threadId = ranked[0] || null;
          var messageId = ranked[1] || ranked[0] || null;
          document.dispatchEvent(new CustomEvent('smt-sent', {
            detail: {
              id: p.id,
              subject: p.subject,
              messageId: messageId,
              threadId: threadId
            }
          }));
        } catch (e) {}
      });
    }
    return origSend.apply(this, arguments);
  };
})();
