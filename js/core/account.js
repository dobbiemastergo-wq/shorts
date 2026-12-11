// Sign in with Google (read-only) so Drift can start from what you actually watch on YouTube:
// your subscriptions and the videos you liked. Uses Google's own sign-in window; Drift only ever gets a
// short-lived read-only token, kept in memory and never stored. Costs about 1 quota unit per 50 items.
import Algo from '../engine/algo.js';
import { S, save, spend } from './store.js';
import { dur } from './youtube.js';

const SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
let token = null, tokenUntil = 0;

export const looksLikeClientId = id => /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test((id || '').trim());

function loadGis() {
  if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => res();
    s.onerror = () => rej(new Error('Couldn’t load Google sign-in. Check your connection, or turn off an ad or tracker blocker for this site.'));
    document.head.appendChild(s);
  });
}

/** Opens Google's sign-in window (must be called from a tap or click). */
async function signIn() {
  if (token && Date.now() < tokenUntil - 60e3) return token;
  await loadGis();
  return new Promise((res, rej) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: S.set.oauthId.trim(), scope: SCOPE,
      callback: r => {
        if (r.error) return rej(new Error(r.error === 'access_denied' ? 'You didn’t allow access, so nothing was imported.' : 'Google sign-in said: ' + (r.error_description || r.error)));
        if (google.accounts.oauth2.hasGrantedAllScopes && !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return rej(new Error('Please tick the box to let Drift see your YouTube account, then try again.'));
        token = r.access_token; tokenUntil = Date.now() + (+r.expires_in || 3600) * 1000; res(token);
      },
      error_callback: e => rej(new Error(
        e.type === 'popup_closed' ? 'The sign-in window was closed before finishing. If it showed an error like “origin_mismatch” or “invalid_client”, check step 4 of the setup.'
        : e.type === 'popup_failed_to_open' ? 'The sign-in window was blocked. Allow pop-ups for this site and try again.'
        : 'Sign-in failed: ' + (e.message || e.type))),
    });
    client.requestAccessToken({ prompt: S.yt && S.yt.at ? '' : 'consent' });
  });
}

async function yt(path, params) {
  const u = new URL('https://www.googleapis.com/youtube/v3/' + path);
  for (const k in params) u.searchParams.set(k, params[k]);
  spend(1);
  const r = await fetch(u, { headers: { Authorization: 'Bearer ' + token } });
  const j = await r.json().catch(() => ({}));
  if (j.error) {
    if (r.status === 401) { token = null; throw new Error('Your Google sign-in expired. Tap the button again.'); }
    const reason = (j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || '';
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason + j.error.message)) throw new Error('The YouTube Data API v3 isn’t turned on in the Google Cloud project of this client ID. Turn it on there (APIs & Services → Library) and try again.');
    throw new Error('YouTube said: ' + (j.error.message || reason || r.status));
  }
  return j;
}

async function pages(path, params, max, say, label) {
  const out = []; let pageToken = '';
  for (let i = 0; i < max; i++) {
    const j = await yt(path, { ...params, maxResults: 50, ...(pageToken ? { pageToken } : {}) });
    out.push(...(j.items || []));
    say(`Reading your ${label}… ${out.length}`);
    pageToken = j.nextPageToken; if (!pageToken) break;
  }
  return out;
}

/** Sign in, read subscriptions and liked videos, and learn from them. */
export async function importAccount(say = () => {}) {
  if (!looksLikeClientId(S.set.oauthId)) throw new Error('Add your OAuth client ID first (it ends in .apps.googleusercontent.com).');
  say('Waiting for Google sign-in…');
  await signIn();

  const subs = await pages('subscriptions', { part: 'snippet', mine: 'true', order: 'relevance' }, 20, say, 'subscriptions');
  let liked = [];
  try { liked = await pages('videos', { part: 'snippet,contentDetails', myRating: 'like' }, 10, say, 'liked videos'); }
  catch (e) { if (!/expired|turned on/.test(e.message)) console.warn(e); else throw e; }
  let disliked = [];
  try { disliked = await pages('videos', { part: 'snippet,contentDetails', myRating: 'dislike' }, 4, say, 'disliked videos'); }
  catch (e) { if (/expired/.test(e.message)) throw e; console.warn(e); }

  // subscriptions: channels you chose to follow. Recent ones say much more about your taste now than ones
  // from years ago: weight falls from 2.4 (just subscribed) to about 1.1 after a year and 0.6 for very old ones.
  S.ytSubs = {};
  for (const x of subs) {
    const c = x.snippet && x.snippet.resourceId && x.snippet.resourceId.channelId;
    if (!c || S.blocked[c]) continue;
    const days = Math.max(0, (Date.now() - (Date.parse(x.snippet.publishedAt) || 0)) / 864e5);
    const w = +(0.6 + 1.8 * Math.exp(-days / 240)).toFixed(2);
    S.ytSubs[c] = { n: x.snippet.title || '', w, at: Date.parse(x.snippet.publishedAt) || 0 };
    S.ch[c] = Math.max(S.ch[c] || 0, w);
  }

  // liked videos: what you like, newest first; liked Shorts count most
  const term = {}, ch = {}, cat = {}, docs = {}, termDocs = []; let shorts = 0;
  S.ytLikes = [];
  liked.forEach((it, i) => {
    const d = dur(it.contentDetails && it.contentDetails.duration), isShort = d > 0 && d <= 180;
    const wt = (1 - 0.5 * i / Math.max(1, liked.length)) * (isShort ? 1 : 0.3);
    const ts = Algo.terms({ title: it.snippet.title, tags: it.snippet.tags || [] }); termDocs.push(ts);
    for (const t of ts) { term[t] = (term[t] || 0) + wt; docs[t] = (docs[t] || 0) + 1; }
    ch[it.snippet.channelId] = (ch[it.snippet.channelId] || 0) + wt;
    cat[it.snippet.categoryId] = (cat[it.snippet.categoryId] || 0) + wt;
    if (isShort) {
      shorts++;
      if (!S.seen.includes(it.id)) S.seen.push(it.id);
      if (S.ytLikes.length < 200) S.ytLikes.push({ id: it.id, title: it.snippet.title, ch: it.snippet.channelTitle, cid: it.snippet.channelId, dur: d });
    }
  });
  const scale = (obj, max, keep, minDocs) => {
    const e = Object.entries(obj).filter(([k]) => !minDocs || docs[k] >= minDocs).sort((a, b) => b[1] - a[1]).slice(0, keep);
    const top = e.length ? e[0][1] : 1;
    return e.map(([k, v]) => [k, max * Math.sqrt(v / top)]);
  };
  if (liked.length) {
    for (const [k, v] of scale(term, 4, 250, liked.length > 20 ? 2 : 1)) if (!(S.dropped || {})[k]) S.w[k] = Math.max(S.w[k] || 0, v);
    for (const [k, v] of scale(ch, 3, 200)) if (!S.blocked[k]) S.ch[k] = Math.max(S.ch[k] || 0, v);
    for (const [k, v] of scale(cat, 2, 20)) S.cats[k] = Math.max(S.cats[k] || 0, v);
    S.seeds = [...new Set([...S.seeds, ...scale(term, 5, 10, 2).map(x => x[0])])].slice(-30);
    Algo.buildContext(S, termDocs);
  }
  // disliked videos: things to avoid. Only words that show up in what you dislike far more than in what you
  // like turn negative, so one disliked Minecraft video doesn't turn you off Minecraft
  if (disliked.length) {
    const bad = {}, badCh = {};
    for (const it of disliked) {
      for (const t of Algo.terms({ title: it.snippet.title, tags: it.snippet.tags || [] })) bad[t] = (bad[t] || 0) + 1;
      badCh[it.snippet.channelId] = (badCh[it.snippet.channelId] || 0) + 1;
      if (!S.seen.includes(it.id)) S.seen.push(it.id);
    }
    const likeN = Math.max(1, liked.length), badN = disliked.length;
    for (const [t, n] of Object.entries(bad)) {
      if (n < 2 && badN > 3) continue;
      const lr = (term[t] || 0) / likeN, br = n / badN;
      if (br > 3 * lr + 0.05) S.w[t] = Math.min(S.w[t] ?? 0, -Math.min(2, 0.5 + 1.5 * br));
    }
    for (const [c, n] of Object.entries(badCh)) if (!(ch[c] > 0) && !(S.ytSubs[c])) S.ch[c] = Math.min(S.ch[c] ?? 0, -Math.min(3, 1 + n));
  }
  Algo.seedFromProfile(S, 0.35);
  S.yt = { at: Date.now(), subs: Object.keys(S.ytSubs).length, likes: liked.length, dislikes: disliked.length, shorts };
  save();
  return S.yt;
}

/** Forget the account data (the profile Drift learned from it stays). */
export function forgetAccount() { token = null; delete S.ytSubs; delete S.ytLikes; delete S.yt; save(); }
