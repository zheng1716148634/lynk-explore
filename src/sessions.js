'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');

const DATA_DIR = cfg.DATA_DIR;
const FILE = path.join(DATA_DIR, 'sessions.json');
// Serverless 无共享磁盘：把会话直接编码进 cookie，任何实例都能还原
const STATELESS = cfg.IS_SERVERLESS;
const COOKIE_PREFIX = 's1.';
const SECRET = process.env.LYNK_SESSION_SECRET || cfg.H5_APP_SECRET;

/** sid -> { sid, token, refreshToken, cepToken, svcToken, user, createdAt, updatedAt } */
const sessions = new Map();

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function slimUser(user) {
  if (!user || typeof user !== 'object') return null;
  return {
    id: user.id,
    displayName: user.displayName || user.nickName || user.name || '',
    avatarUrl: user.avatarUrl || '',
    mobile: user.mobile || '',
    email: user.email || '',
  };
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(str) {
  return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function sign(body) {
  return crypto.createHmac('sha256', SECRET).update(body).digest('hex').slice(0, 32);
}

function encodeSession(s) {
  const payload = JSON.stringify({
    tk: s.token,
    rt: s.refreshToken || '',
    ct: s.cepToken || '',
    st: s.svcToken || '',
    usr: s.user || null,
    iat: s.createdAt,
    upd: s.updatedAt,
  });
  const body = b64url(payload);
  return COOKIE_PREFIX + body + '.' + sign(body);
}

function decodeSession(sid) {
  if (typeof sid !== 'string' || !sid.startsWith(COOKIE_PREFIX)) return null;
  const rest = sid.slice(COOKIE_PREFIX.length);
  const dot = rest.lastIndexOf('.');
  if (dot < 0) return null;
  const body = rest.slice(0, dot);
  if (sign(body) !== rest.slice(dot + 1)) return null;
  try {
    const p = JSON.parse(fromB64url(body));
    const updatedAt = p.upd || p.iat || 0;
    if (!p.tk || Date.now() - updatedAt > cfg.SESSION_TTL) return null;
    return {
      sid,
      token: p.tk,
      refreshToken: p.rt || '',
      cepToken: p.ct || '',
      svcToken: p.st || '',
      user: p.usr || null,
      createdAt: p.iat || updatedAt,
      updatedAt,
    };
  } catch (_) {
    return null;
  }
}

function load() {
  if (STATELESS) return;
  try {
    ensureDir();
    if (!fs.existsSync(FILE)) return;
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const now = Date.now();
    for (const s of raw.sessions || []) {
      if (now - (s.updatedAt || s.createdAt || 0) < cfg.SESSION_TTL) sessions.set(s.sid, s);
    }
  } catch (e) {
    console.warn('[session] 读取本地会话失败：', e.message);
  }
}

let saveTimer = null;
function save() {
  if (STATELESS) return;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      ensureDir();
      fs.writeFileSync(FILE, JSON.stringify({ sessions: [...sessions.values()] }, null, 2));
    } catch (e) {
      console.warn('[session] 写入本地会话失败：', e.message);
    }
  }, 200);
}

function create(payload) {
  const now = Date.now();
  const s = Object.assign({ createdAt: now, updatedAt: now }, payload);
  s.user = slimUser(payload.user);
  s.sid = STATELESS ? encodeSession(s) : crypto.randomBytes(18).toString('hex');
  sessions.set(s.sid, s);
  save();
  return s;
}

function get(sid) {
  if (!sid) return null;
  if (STATELESS) {
    const s = decodeSession(sid);
    if (s && sessions.size > 500) sessions.clear();
    if (s) sessions.set(s.sid, s);
    return s;
  }
  const s = sessions.get(sid);
  if (!s) return null;
  if (Date.now() - (s.updatedAt || s.createdAt) > cfg.SESSION_TTL) {
    sessions.delete(sid);
    save();
    return null;
  }
  return s;
}

function update(sid, patch) {
  const s = get(sid);
  if (!s) return null;
  Object.assign(s, patch, { updatedAt: Date.now() });
  if (patch.user) s.user = slimUser(patch.user);
  if (STATELESS) {
    sessions.delete(sid);
    s.sid = encodeSession(s);
    sessions.set(s.sid, s);
    return s;
  }
  save();
  return s;
}

function destroy(sid) {
  sessions.delete(sid);
  save();
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

load();

module.exports = { sessions, create, get, update, destroy, parseCookies };
