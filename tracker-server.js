/*
 * Sardarit Mail Tracker - minimal local tracking server (Node.js, zero dependencies).
 * Run: node tracker-server.js   then set the extension URL to http://localhost:8787
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.SMT_PORT || 8787;
const TOKEN = process.env.SMT_TOKEN || '';
const DATA = path.join(__dirname, 'tracker-data.json');

let db = { sent: [], opens: [] };
try {
  if (fs.existsSync(DATA)) db = JSON.parse(fs.readFileSync(DATA, 'utf8'));
} catch (e) {
  console.error('Could not read data file, starting empty:', e.message);
}

function save() {
  fs.writeFileSync(DATA, JSON.stringify(db, null, 2));
}

// 1x1 transparent GIF
const PIXEL = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  'base64'
);

function json(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-smt-token',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost' + ':' + PORT);
  if (req.method === 'OPTIONS') return json(res, 204, {});

  // Protect write/read APIs when a token is configured.
  // The pixel endpoint stays public: recipients do not have the token.
  if (u.pathname.indexOf('/api/') === 0 && TOKEN) {
    if ((req.headers['x-smt-token'] || '') !== TOKEN) {
      return json(res, 401, { error: 'unauthorized' });
    }
  }

  // Tracking pixel: /pixel/<id>.png
  let m = u.pathname.match(/^\/pixel\/([0-9a-fA-F]+)\.png$/);
  if (m && req.method === 'GET') {
    const id = m[1];
    const entry = db.sent.find(s => s.id === id);
    db.opens.push({
      id,
      subject: entry ? entry.subject : '',
      time: Date.now(),
      ip: req.socket.remoteAddress,
      ua: (req.headers['user-agent'] || '').slice(0, 200)
    });
    save();
    res.writeHead(200, {
      'Content-Type': 'image/gif',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Content-Length': PIXEL.length
    });
    return res.end(PIXEL);
  }

  // Register a sent mail
  if (u.pathname === '/api/send' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try {
        const rec = JSON.parse(body);
        if (!rec.id) return json(res, 400, { error: 'id required' });
        if (!db.sent.find(s => s.id === rec.id)) {
          db.sent.unshift({ id: rec.id, subject: rec.subject || '', to: rec.to || '', ts: rec.ts || Date.now() });
          db.sent = db.sent.slice(0, 1000);
          save();
        }
        json(res, 200, { ok: true });
      } catch (e) {
        json(res, 400, { error: 'invalid json' });
      }
    });
    return;
  }

  // List everything
  if (u.pathname === '/api/list' && req.method === 'GET') {
    return json(res, 200, { sent: db.sent, opens: db.opens });
  }

  // Opens since a timestamp
  if (u.pathname === '/api/opens' && req.method === 'GET') {
    const since = Number(u.searchParams.get('since') || 0);
    return json(res, 200, { opens: db.opens.filter(o => o.time > since).slice(-100) });
  }

  if (u.pathname === '/' && req.method === 'GET') {
    return json(res, 200, { name: 'Sardarit Mail Tracker', sent: db.sent.length, opens: db.opens.length });
  }

  json(res, 404, { error: 'not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Sardarit Mail Tracker server listening on http://127.0.0.1:' + PORT);
});
