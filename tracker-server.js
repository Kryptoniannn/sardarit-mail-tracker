/*
 * Sardarit Mail Tracker server v2 - per-user via PocketBase.
 * Public:  GET /pixel/:id.png
 * Auth'd:  POST /api/send, GET /api/list, GET /api/opens?since=
 * Auth:    Authorization: Bearer <pocketbase_user_token>
 *          (legacy x-smt-token accepted only for migration/healthcheck if SMT_TOKEN matches)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.SMT_PORT || 8787;
const PB = (process.env.PB_URL || 'https://pb.srv2197079.hstgr.cloud').replace(/\/$/, '');
const PB_ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || 'admin@sardarit.tech';
const PB_ADMIN_PASS = process.env.PB_ADMIN_PASS || ''; // required: set via env, never commit it
const LEGACY_TOKEN = process.env.SMT_TOKEN || '';
const DATA = path.join(__dirname, 'tracker-data.json');

let legacy = { sent: [], opens: [] };
try { if (fs.existsSync(DATA)) legacy = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (e) { console.error('legacy read:', e.message); }
function saveLegacy() { try { fs.writeFileSync(DATA, JSON.stringify(legacy, null, 2)); } catch (e) {} }

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');

function json(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-smt-token',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2e6) req.destroy(); });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

async function pbFetch(p, opts) {
  const r = await fetch(PB + p, opts);
  const txt = await r.text();
  let j; try { j = JSON.parse(txt); } catch (e) { j = { raw: txt }; }
  return { status: r.status, json: j };
}

// admin token cache
let adminToken = null;
let adminTokenExp = 0;
async function getAdminToken() {
  if (!PB_ADMIN_PASS) throw new Error('PB_ADMIN_PASS env is not set');
  const now = Date.now() / 1000;
  if (adminToken && adminTokenExp - 60 > now) return adminToken;
  const r = await pbFetch('/api/collections/_superusers/auth-with-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: PB_ADMIN_EMAIL, password: PB_ADMIN_PASS })
  });
  if (r.status !== 200 || !r.json.token) throw new Error('admin auth failed: ' + r.status);
  adminToken = r.json.token;
  try {
    const payload = JSON.parse(Buffer.from(adminToken.split('.')[1], 'base64url').toString());
    adminTokenExp = payload.exp || (now + 3600);
  } catch (e) { adminTokenExp = now + 3600; }
  return adminToken;
}

async function getUserFromReq(req) {
  const h = req.headers['authorization'] || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const token = m[1].trim();
  // verify by calling auth-refresh
  const r = await pbFetch('/api/collections/users/auth-refresh', {
    method: 'POST',
    headers: { 'Authorization': token }
  });
  if (r.status === 200 && r.json && r.json.record && r.json.record.id) {
    return { id: r.json.record.id, email: r.json.record.email, token: r.json.token || token, name: r.json.record.name || '' };
  }
  return null;
}

async function findSentByMailId(mailId) {
  const token = await getAdminToken();
  const filter = encodeURIComponent(`mail_id="${mailId.replace(/"/g,'')}" && direction="sent"`);
  const r = await pbFetch(`/api/collections/mail_events/records?perPage=1&filter=${filter}`, {
    headers: { 'Authorization': token }
  });
  if (r.status === 200 && r.json.items && r.json.items.length) return r.json.items[0];
  return null;
}

async function createEvent(record) {
  const token = await getAdminToken();
  return pbFetch('/api/collections/mail_events/records', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': token },
    body: JSON.stringify(record)
  });
}

function isSelfOpen(ua, sentTs, openTime) {
  const U = String(ua || '');
  const isMailProxy = /GoogleImageProxy|YahooMailProxy|Microsoft Outlook|Thunderbird|Zimbra/i.test(U);
  const isDirectBrowser = /Mozilla\//i.test(U) && !isMailProxy;
  if (/OpenCode|Electron/i.test(U) || isDirectBrowser) return true;
  if (sentTs && openTime < sentTs + 10000) return true;
  return false;
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost:' + PORT);
  if (req.method === 'OPTIONS') return json(res, 204, {});

  try {
    // Pixel: /pixel/<id>.png (public)
    let m = u.pathname.match(/^\/pixel\/([0-9a-fA-F]+)\.png$/);
    if (m && req.method === 'GET') {
      const mailId = m[1];
      const ua = (req.headers['user-agent'] || '').slice(0, 300);
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().slice(0, 100);
      const now = new Date().toISOString();
      // find owner
      let owner = null;
      let subject = '';
      let sentTs = 0;
      try {
        const sent = await findSentByMailId(mailId);
        if (sent) {
          owner = sent.user;
          subject = sent.subject || '';
          sentTs = sent.event_time ? new Date(sent.event_time).getTime() : 0;
        }
      } catch (e) { console.error('pixel lookup err', e.message); }

      // Always store legacy copy too (backward compat / audit)
      legacy.opens.push({ id: mailId, subject, time: Date.now(), ip, ua });
      if (legacy.opens.length > 5000) legacy.opens = legacy.opens.slice(-5000);
      saveLegacy();

      if (owner) {
        try {
          await createEvent({ user: owner, mail_id: mailId, subject, recipient: '', direction: 'open', event_time: now, ip, ua });
        } catch (e) { console.error('pixel pb create err', e.message); }
      }
      // if no owner (old pixel), we just keep legacy

      res.writeHead(200, {
        'Content-Type': 'image/gif',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Length': PIXEL.length
      });
      return res.end(PIXEL);
    }

    // Authenticated APIs
    if (u.pathname.startsWith('/api/')) {
      const user = await getUserFromReq(req);

      // POST /api/send
      if (u.pathname === '/api/send' && req.method === 'POST') {
        if (!user) return json(res, 401, { error: 'unauthorized' });
        const body = await readBody(req);
        let rec;
        try { rec = JSON.parse(body); } catch (e) { return json(res, 400, { error: 'invalid json' }); }
        if (!rec.id) return json(res, 400, { error: 'id required' });
        // dedupe: check if this user already has this mail_id sent
        const token = user.token;
        const filter = encodeURIComponent(`mail_id="${String(rec.id).replace(/"/g,'')}" && direction="sent"`);
        const existing = await pbFetch(`/api/collections/mail_events/records?perPage=1&filter=${filter}`, { headers: { 'Authorization': token } });
        if (existing.status === 200 && existing.json.items && existing.json.items.length) {
          return json(res, 200, { ok: true, deduped: true });
        }
        const eventTime = rec.ts ? new Date(rec.ts).toISOString() : new Date().toISOString();
        const cr = await pbFetch('/api/collections/mail_events/records', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': token },
          body: JSON.stringify({ user: user.id, mail_id: String(rec.id), subject: String(rec.subject || ''), recipient: String(rec.to || ''), direction: 'sent', event_time: eventTime, ip: '', ua: '' })
        });
        if (cr.status >= 200 && cr.status < 300) return json(res, 200, { ok: true });
        return json(res, 500, { error: 'pb_create_failed', detail: cr.json });
      }

      // GET /api/list
      if (u.pathname === '/api/list' && req.method === 'GET') {
        if (!user) return json(res, 401, { error: 'unauthorized' });
        const token = user.token;
        // fetch sent and opens for this user (RLS enforces, but filter by direction for clarity)
        const sentR = await pbFetch('/api/collections/mail_events/records?perPage=500&sort=-event_time&filter=' + encodeURIComponent('direction="sent"'), { headers: { 'Authorization': token } });
        const openR = await pbFetch('/api/collections/mail_events/records?perPage=1000&sort=-event_time&filter=' + encodeURIComponent('direction="open"'), { headers: { 'Authorization': token } });
        const sent = (sentR.json.items || []).map(r => ({ id: r.mail_id, subject: r.subject || '', to: r.recipient || '', ts: r.event_time ? new Date(r.event_time).getTime() : 0 }));
        const opens = (openR.json.items || []).map(r => ({ id: r.mail_id, subject: r.subject || '', time: r.event_time ? new Date(r.event_time).getTime() : 0, ip: r.ip || '', ua: r.ua || '' }));
        return json(res, 200, { sent, opens, user: { email: user.email, name: user.name } });
      }

      // GET /api/opens?since=
      if (u.pathname === '/api/opens' && req.method === 'GET') {
        if (!user) return json(res, 401, { error: 'unauthorized' });
        const since = Number(u.searchParams.get('since') || 0);
        const sinceIso = new Date(since > 0 ? since : 0).toISOString().replace('T', ' ');
        const filter = encodeURIComponent(`direction="open" && event_time>"${sinceIso}"`);
        // Oldest first: with a long gap since the last check there may be more
        // than one page of opens. Returning the oldest batch lets the client
        // advance its watermark page by page instead of skipping the backlog.
        const openR = await pbFetch('/api/collections/mail_events/records?perPage=200&sort=event_time&filter=' + filter, { headers: { 'Authorization': user.token } });
        const opens = (openR.json.items || []).map(r => ({ id: r.mail_id, subject: r.subject || '', time: r.event_time ? new Date(r.event_time).getTime() : 0, ip: r.ip || '', ua: r.ua || '' }));
        return json(res, 200, { opens });
      }

      // GET /api/me
      if (u.pathname === '/api/me' && req.method === 'GET') {
        if (!user) return json(res, 401, { error: 'unauthorized' });
        return json(res, 200, { ok: true, user: { id: user.id, email: user.email, name: user.name } });
      }

      return json(res, 404, { error: 'not found' });
    }

    if (u.pathname === '/' && req.method === 'GET') {
      return json(res, 200, { name: 'Sardarit Mail Tracker', version: 2, pb: PB });
    }

    json(res, 404, { error: 'not found' });
  } catch (e) {
    console.error('handler error', e);
    json(res, 500, { error: 'internal_error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Sardarit Mail Tracker v2 listening on http://0.0.0.0:' + PORT + ' (pb=' + PB + ')');
});
