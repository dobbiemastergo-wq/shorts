// Keeps your algorithm, likes and settings the same across devices, through one secret Gist in your GitHub account.
import Algo from '../engine/algo.js';
import { S, save, hooks } from './store.js';

const YKEY = 'shortsfeed.sync', GFILE = 'shorts-sync.json', GH = 'https://api.github.com/';
export const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=Scroll%20sync';
const SYNCED = ['key', 'w', 'ch', 'cats', 'q', 'blocked', 'seen', 'seeds', 'tok', 'v2', 'histImported', 'sound', 'updated',
  'm', 'n', 'dq', 'sb', 'noSH', 'chf', 'likes', 'saved', 'watched', 'stats', 'set', 'subs', 'subSeen'];

export let Y = {};
try { Y = JSON.parse(localStorage.getItem(YKEY) || '{}'); } catch (e) { Y = {}; }
const saveY = () => { try { localStorage.setItem(YKEY, JSON.stringify(Y)); } catch (e) { /* ignore */ } };
const listeners = new Set();
export const onSync = fn => listeners.add(fn);
const emit = changed => listeners.forEach(fn => fn(changed));

let pushT = 0, syncing = false;
hooks.changed = () => { if (!Y.token) return; clearTimeout(pushT); pushT = setTimeout(() => sync().catch(() => {}), 15000); };

async function gh(path, opt = {}) {
  const r = await fetch(GH + path, { ...opt, headers: { Authorization: 'Bearer ' + Y.token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' } });
  if (r.status === 401) throw new Error('GitHub rejected the token. Make a new one with the gist box ticked.');
  if (!r.ok) throw new Error('GitHub error ' + r.status);
  return r.json();
}
async function findGist() {
  if (Y.gist) return Y.gist;
  for (let page = 1; page <= 5; page++) {
    const list = await gh('gists?per_page=100&page=' + page);
    const g = list.find(g => g.files && g.files[GFILE]);
    if (g) { Y.gist = g.id; saveY(); return g.id; }
    if (list.length < 100) break;
  }
  return null;
}
async function readRemote() {
  const id = await findGist(); if (!id) return null;
  const g = await gh('gists/' + id); const f = g.files[GFILE]; if (!f) return null;
  let txt = f.content; if (f.truncated) txt = await (await fetch(f.raw_url)).text();
  try { return JSON.parse(txt); } catch (e) { return null; }
}
async function writeRemote() {
  const data = {}; for (const k of SYNCED) data[k] = S[k];
  const body = JSON.stringify({ description: 'Scroll sync (private data for your Shorts feed)', files: { [GFILE]: { content: JSON.stringify(data) } } });
  if (Y.gist) await gh('gists/' + Y.gist, { method: 'PATCH', body, keepalive: body.length < 60000 });
  else { const g = await gh('gists', { method: 'POST', body: body.replace(/^\{/, '{"public":false,') }); Y.gist = g.id; }
}
const byId = (a, b, cap, key = 'at') => { const m = new Map(); for (const x of [...(a || []), ...(b || [])]) { const o = m.get(x.id); if (!o || (x[key] || 0) > (o[key] || 0)) m.set(x.id, x); } return [...m.values()].sort((x, y) => (y[key] || 0) - (x[key] || 0)).slice(0, cap); };
function mergeIn(R) {
  const localNewer = (S.updated || 0) > (R.updated || 0);
  for (const m of ['w', 'ch', 'cats', 'q']) {
    const a = S[m] || {}, b = R[m] || {}, o = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) o[k] = k in a && k in b ? (localNewer ? a[k] : b[k]) : (k in a ? a[k] : b[k]);
    S[m] = o;
  }
  S.blocked = { ...(R.blocked || {}), ...S.blocked };
  S.seen = [...new Set([...(R.seen || []), ...S.seen])].slice(-4000);
  S.seeds = [...new Set([...(localNewer ? S.seeds : R.seeds || []), ...(localNewer ? R.seeds || [] : S.seeds)])].slice(0, 40);
  S.tok = { ...(R.tok || {}), ...S.tok };
  // the learned model: per feature, keep whichever device has seen more evidence for it
  if (R.m && R.n) {
    const n0 = S.n || {}, n1 = R.n, m = { e: {}, s: {}, l: {} }, n = {};
    const keys = new Set([...Object.keys(n0), ...Object.keys(n1)]);
    for (const h of ['e', 's', 'l']) { for (const k in (S.m || {})[h] || {}) keys.add(k); for (const k in R.m[h] || {}) keys.add(k); }
    for (const k of keys) {
      const a = n0[k] || 0, b = n1[k] || 0, useR = b > a || (b === a && !localNewer);
      for (const h of ['e', 's', 'l']) {
        const mine = ((S.m || {})[h] || {})[k], theirs = (R.m[h] || {})[k];
        const v = useR ? (theirs ?? mine) : (mine ?? theirs);
        if (v != null) m[h][k] = v;
      }
      n[k] = Math.max(a, b);
    }
    S.m = m; S.n = n;
  }
  for (const k of ['dq', 'sb', 'set', 'subs']) if (!localNewer && R[k]) S[k] = R[k];
  S.subSeen = Math.max(S.subSeen || 0, R.subSeen || 0);
  S.noSH = { ...(R.noSH || {}), ...S.noSH }; S.chf = { ...(R.chf || {}), ...S.chf };
  S.likes = byId(S.likes, R.likes, 1000); S.watched = byId(S.watched, R.watched, 300);
  if (R.stats) {
    const days = { ...(R.stats.days || {}) };
    for (const [k, v] of Object.entries(S.stats.days || {})) days[k] = Math.max(days[k] || 0, v);
    if ((R.stats.total || 0) > (S.stats.total || 0)) S.stats = R.stats;
    S.stats.days = days;
  }
  if (!S.key && R.key) S.key = R.key;
  if (!localNewer && R.sound != null) S.sound = R.sound;
  S.v2 = S.v2 || R.v2; S.histImported = Math.max(S.histImported || 0, R.histImported || 0);
}

export async function sync() {
  if (!Y.token || syncing) return;
  syncing = true;
  try {
    const R = await readRemote();
    const localChanged = (S.updated || 0) > (Y.at || 0), remoteChanged = R && (R.updated || 0) > (Y.at || 0);
    let changed = false;
    if (R && remoteChanged) {
      if (localChanged) mergeIn(R);
      else { for (const k of SYNCED) if (k in R && k !== 'key') S[k] = R[k]; if (R.key && !S.key) S.key = R.key; }
      changed = true;
    }
    if (!R || localChanged) { S.updated = Math.max(Date.now(), S.updated || 0); await writeRemote(); }
    Y.at = Math.max(S.updated || 0, (R && R.updated) || 0); Y.ok = Date.now(); Y.err = ''; saveY();
    Algo.init(S); save(true);
    emit(changed);
  } catch (e) { Y.err = e.message; saveY(); emit(false); throw e; }
  finally { syncing = false; }
}

export async function connect(token) {
  Y = { token: token.trim() }; saveY();
  try { await sync(); } catch (e) { Y = {}; saveY(); throw e; }
}
export function disconnect() { Y = {}; saveY(); emit(false); }
export const looksLikeToken = t => /^(ghp_|github_pat_)\w{20,}$/.test(t.trim());

document.addEventListener('visibilitychange', () => {
  if (!Y.token) return;
  if (document.hidden) { clearTimeout(pushT); if ((S.updated || 0) > (Y.at || 0)) sync().catch(() => {}); }
  else sync().catch(() => {});
});
setInterval(() => { if (Y.token && !document.hidden) sync().catch(() => {}); }, 90000);
