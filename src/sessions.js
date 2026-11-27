'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'sessions.json');

/** sid -> { sid, token, refreshToken, cepToken, svcToken, user, createdAt, updatedAt } */
const sessions = new Map();

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function load() {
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
  const sid = crypto.randomBytes(18).toString('hex');
  const now = Date.now();
  const s = Object.assign({ sid, createdAt: now, updatedAt: now }, payload);
  sessions.set(sid, s);
  save();
  return s;
}

function get(sid) {
  if (!sid) return null;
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
