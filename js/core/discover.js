// Finding new creators without search: follow the links between channels, at 1 quota unit a step instead of 100.
// Starting from channels you like, five routes lead to channels you haven't seen:
//   feat  channels a creator features on their channel page
//   subs  the public subscriptions of a creator you like
//   ment  @mentions and channel links in a creator's Shorts (collabs, "ft.")
//   com   active commenters on their Shorts who make videos themselves
//   pl    the creators in a channel's public playlists (their videos come along as candidates too)
// Found channels go into a frontier. Each time, Drift fetches the Shorts of one frontier channel, and your
// likes and skips decide which routes and which channels it keeps following.
import Algo from '../engine/algo.js';
import { S } from './store.js';
import { api, related, region } from './youtube.js';

const METHODS = ['feat', 'subs', 'ment', 'com', 'pl'];
const now = () => Date.now();
const F = () => S.disc || (S.disc = {});           // frontier: cid -> { s: score, via, from, n: times fetched }
const X = () => S.dx || (S.dx = {});               // seed:route -> when it was last followed
const hard = e => /quota|key|offline|searchCooling/i.test(e.message);

function pick(entries, temp = 1) {
  if (!entries.length) return null;
  const ex = entries.map(([, v]) => Math.exp(Math.min(v, 6) / temp));
  let r = Math.random() * ex.reduce((a, b) => a + b, 0);
  for (let i = 0; i < entries.length; i++) { r -= ex[i]; if (r <= 0) return entries[i]; }
  return entries[entries.length - 1];
}

/** Channels you like, strongest first: liked channels, follows, and channels in your likes and watch history. */
export function seeds() {
  const sc = {};
  const add = (c, x) => { if (c && !S.blocked[c] && !((S.ch[c] || 0) < 0)) sc[c] = (sc[c] || 0) + x; };
  for (const [c, v] of Object.entries(S.ch)) if (v > 0) add(c, v);
  for (const c of Object.keys(S.subs || {})) add(c, 3);
  for (const v of S.likes.slice(0, 200)) add(v.cid, 1);
  for (const v of S.watched.slice(0, 300)) add(v.cid, (v.pct || 0) >= 60 ? 0.5 : 0.1);
  for (const [c, v] of Object.entries(S.bseed || {})) add(c, v);
  for (const [c, x] of Object.entries(S.ytSubs || {})) add(c, (x && x.w) || 1);   // your YouTube subscriptions, recent ones first
  return Object.entries(sc).sort((a, b) => b[1] - a[1]);
}

/** A channel's recent uploads (Shorts-only playlist first). */
async function uploads(cid, part, n = 25) {
  for (const pre of S.noSH[cid] ? ['UU'] : ['UUSH', 'UU']) {
    try { return (await api('playlistItems', { part, playlistId: pre + cid.slice(2), maxResults: n }, 1)).items || []; }
    catch (e) { if (hard(e)) throw e; if (pre === 'UUSH') S.noSH[cid] = 1; }
  }
  return [];
}

async function handleToId(h) {
  S.hdl = S.hdl || {};
  if (h in S.hdl) return S.hdl[h];
  let id = '';
  try { const j = await api('channels', { part: 'id', forHandle: '@' + h }, 1); id = (j.items && j.items[0] && j.items[0].id) || ''; }
  catch (e) { if (hard(e)) throw e; }
  S.hdl[h] = id;
  const k = Object.keys(S.hdl); if (k.length > 400) delete S.hdl[k[0]];
  return id;
}

const ROUTES = {
  async feat(seed) { return { cids: await related(seed) }; },
  async subs(seed) {
    try {
      const j = await api('subscriptions', { part: 'snippet', channelId: seed, maxResults: 50 }, 1);
      return { cids: (j.items || []).map(x => x.snippet && x.snippet.resourceId && x.snippet.resourceId.channelId).filter(Boolean) };
    } catch (e) { if (hard(e)) throw e; return { cids: [] }; }      // most channels keep their subscriptions private
  },
  async ment(seed) {
    const items = await uploads(seed, 'snippet', 25);
    const text = items.map(x => ((x.snippet || {}).title || '') + '\n' + ((x.snippet || {}).description || '')).join('\n');
    const ids = new Set([...text.matchAll(/youtube\.com\/channel\/(UC[\w-]{22})/g)].map(m => m[1]));
    const handles = [...new Set([...text.matchAll(/(?:^|[\s(/])@([A-Za-z0-9._-]{3,30})/g)].map(m => m[1].replace(/[._-]+$/, '').toLowerCase()))];
    // count how often each handle appears: real collaborators come up again and again
    const cnt = h => (text.toLowerCase().match(new RegExp('@' + h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
    for (const h of handles.sort((a, b) => cnt(b) - cnt(a)).slice(0, 4)) { const id = await handleToId(h); if (id) ids.add(id); }
    return { cids: [...ids] };
  },
  async com(seed) {
    const items = await uploads(seed, 'contentDetails', 8);
    if (!items.length) return { cids: [] };
    const vid = (items[Math.floor(Math.random() * items.length)].contentDetails || {}).videoId;
    if (!vid) return { cids: [] };
    let authors = [];
    try {
      const j = await api('commentThreads', { part: 'snippet', videoId: vid, maxResults: 50, order: 'relevance' }, 1);
      authors = [...new Set((j.items || []).map(x => x.snippet?.topLevelComment?.snippet?.authorChannelId?.value).filter(Boolean))];
    } catch (e) { if (hard(e)) throw e; return { cids: [] }; }
    if (!authors.length) return { cids: [] };
    // keep only commenters who are creators themselves
    const j = await api('channels', { part: 'statistics', id: authors.slice(0, 50).join(','), maxResults: 50 }, 1);
    return { cids: (j.items || []).filter(x => +(x.statistics || {}).videoCount >= 8).map(x => x.id) };
  },
  async pl(seed) {
    let j;
    try { j = await api('playlists', { part: 'contentDetails', channelId: seed, maxResults: 25 }, 1); }
    catch (e) { if (hard(e)) throw e; return { cids: [] }; }
    const pls = (j.items || []).filter(x => ((x.contentDetails || {}).itemCount || 0) >= 4);
    if (!pls.length) return { cids: [] };
    const p = pls[Math.floor(Math.random() * pls.length)];
    const k = await api('playlistItems', { part: 'snippet', playlistId: p.id, maxResults: 50 }, 1);
    const its = k.items || [];
    return {
      cids: [...new Set(its.map(x => x.snippet?.videoOwnerChannelId).filter(c => c && c !== seed))],
      vids: its.filter(x => x.snippet?.videoOwnerChannelId && x.snippet.videoOwnerChannelId !== seed).map(x => x.snippet.resourceId?.videoId).filter(Boolean),
    };
  },
};

function addFound(cids, via, from, w) {
  const f = F();
  for (const c of cids) {
    if (!c || c === from || S.blocked[c] || (S.ch[c] || 0) < 0) continue;
    const e = f[c] || (f[c] = { s: 0, via, from, n: 0 });
    e.s = Math.min(6, e.s + w);                       // found again from another channel you like: stronger lead
  }
  const keys = Object.keys(f);
  if (keys.length > 500) keys.sort((a, b) => f[a].s - f[b].s).slice(0, keys.length - 500).forEach(k => delete f[k]);
}

/** Follow one route from one channel you like. Returns what it found. */
export async function expand() {
  const sd = seeds().slice(0, 40);
  if (!sd.length) return null;
  const x = X();
  for (let tries = 0; tries < 4; tries++) {
    const [seed, sw] = pick(sd.map(([c, v]) => [c, Math.log1p(v)]), 0.7);
    const open = METHODS.filter(m => !(x[seed + ':' + m] > now() - 7 * 864e5));
    if (!open.length) continue;
    let m = open[0], best = -1;
    for (const o of open) { const sb = S.sb['d:' + o] || { a: 1, b: 1 }; const s = Algo.betaS(sb.a + 1, sb.b + 1, Math.random); if (s > best) { best = s; m = o; } }
    x[seed + ':' + m] = now();
    const ks = Object.keys(x); if (ks.length > 800) ks.sort((a, b) => x[a] - x[b]).slice(0, ks.length - 800).forEach(k => delete x[k]);
    let r;
    try { r = await ROUTES[m](seed); } catch (e) { if (hard(e)) throw e; console.warn(e); r = { cids: [] }; }
    const w = Math.min(2, 0.6 + 0.3 * Math.log1p(Math.max(0, sw)));
    addFound(r.cids, m, seed, w);
    if (!r.cids.length) { const sb = S.sb['d:' + m] || (S.sb['d:' + m] = { a: 1, b: 1 }); sb.b += 0.3; }
    return { ...r, via: m };
  }
  return null;
}

const ready = () => Object.entries(F()).filter(([c, e]) => e.s > 0.05 && !(S.chf[c] > now() - 6 * 36e5) && !((S.ch[c] || 0) > 0.4) && !S.blocked[c]);

/* Starting points when Drift knows no channels you like yet (new profile, or after Reset interests), found
   without search: channels it has met before, the channels of Shorts you have seen, and creators trending in
   categories you like whose videos match your interests. About 1-4 quota units, at most every 6 hours. */
const interest = (title, tags) => Algo.terms({ title: title || '', tags: tags || [] }).reduce((a, t) => a + Math.max(0, S.w[t] || 0), 0);
export async function bootstrap() {
  if (S.boot > now() - 6 * 36e5) return 0;
  S.boot = now();
  const b = S.bseed = S.bseed || {};
  let n = 0;
  const add = (c, x) => { if (!c || S.blocked[c] || (S.ch[c] || 0) < 0) return; if (!b[c]) n++; b[c] = Math.min(1.5, Math.max(b[c] || 0, x)); };
  for (const [c, e] of Object.entries(S.rel || {})) { add(c, 0.3); for (const x of (e.c || []).slice(0, 5)) add(x, 0.15); }
  const scored = items => items.filter(x => x.snippet).map(x => [x.snippet.channelId, interest(x.snippet.title, x.snippet.tags)]);
  try {
    const ids = S.seen.slice(-50);
    if (ids.length) for (const [c, i] of scored((await api('videos', { part: 'snippet', id: ids.join(','), maxResults: 50 }, 1)).items || [])) add(c, 0.3 + 0.2 * Math.min(3, i));
    if (n < 8) {
      const cats = Object.entries(S.cats || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(x => x[0]);
      for (const cat of [...new Set([...cats, '20', '28', '24'])].slice(0, 3)) {
        let items = [];
        try { items = (await api('videos', { part: 'snippet', chart: 'mostPopular', regionCode: region(), videoCategoryId: cat, maxResults: 50 }, 1)).items || []; }
        catch (e) { if (hard(e)) throw e; continue; }
        const sc = scored(items).sort((a, b) => b[1] - a[1]);
        const good = sc.filter(([, i]) => i > 0).slice(0, 10);
        for (const [c, i] of good.length ? good : sc.slice(0, 4)) add(c, good.length ? 0.4 + 0.2 * Math.min(3, i) : 0.2);
        if (n >= 12) break;
      }
    }
  } catch (e) { if (hard(e)) throw e; console.warn(e); }
  const k = Object.keys(b); if (k.length > 200) k.sort((x, y) => b[x] - b[y]).slice(0, k.length - 200).forEach(c => delete b[c]);
  return n;
}

/** The discovery source: candidate video ids from a channel you have not seen (or a playlist's videos). */
export async function discoverPlan() {
  if (!seeds().length) await bootstrap();
  let cands = ready();
  if (cands.length < 15 || Math.random() < 0.15) {
    const r = await expand();
    if (r && r.vids && r.vids.length) return { ids: r.vids.slice(0, 50), key: 'dc:pl', via: 'pl' };
    cands = ready();
  }
  if (!cands.length) return { ids: [], key: 'dc' };
  const [c] = pick(cands.map(([c, e]) => [c, e.s / (1 + e.n)]), 0.8);
  const e = F()[c];
  e.n++; S.chf[c] = now();
  const items = await uploads(c, 'contentDetails', 25);
  return { ids: items.map(x => x.contentDetails?.videoId).filter(Boolean), key: 'dc:' + c, via: e.via, cid: c };
}

/** After a discovered channel's Shorts were filtered: channels with nothing to show fade from the frontier. */
export function noteFetched(cid, kept) { const e = cid && F()[cid]; if (e && !kept) e.s *= 0.3; }

/** Learn from one view of a discovered Short: which routes and leads pay off. */
export function noteView(v, L) {
  if (!v.via) return;
  const win = L.q >= 0.5 && !L.skip ? 1 : 0;
  const sb = S.sb['d:' + v.via] || (S.sb['d:' + v.via] = { a: 1, b: 1 });
  sb.a = sb.a * 0.995 + win; sb.b = sb.b * 0.995 + (1 - win);
  const e = F()[v.cid];
  if (e) e.s = win ? Math.min(6, e.s + 0.5) : e.s * 0.75;
}
