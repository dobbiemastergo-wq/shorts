// YouTube Data API v3: lookups and the candidate sources the engine can ask for.
import Algo from '../engine/algo.js';
import { S, spend, quotaOut, quotaDay, save, hoursToReset } from './store.js';

const API = 'https://www.googleapis.com/youtube/v3/';
const navRegion = ((navigator.language || 'en-US').split('-')[1] || 'US').toUpperCase();
const LANG_REGION = { en: 'US', nl: 'NL', de: 'DE', fr: 'FR', es: 'ES', it: 'IT', pt: 'BR', ja: 'JP', ko: 'KR' };
/** Country for trending: follows the chosen result language (English -> US), not where the browser is. */
export const region = () => LANG_REGION[S.set.lang] || navRegion;

/* YouTube sometimes limits how fast one key may search (HTTP 429 / rateLimitExceeded). Back off searches only;
   other sources (channels, trending) keep working meanwhile. */
let searchUntil = 0, searchBackoff = 0, lastSearch = 0;
/** Searches made today (YouTube's day, Pacific time). */
export const searchesToday = () => (S.qs && S.qs.day === quotaDay() ? S.qs.n : 0);
/* If YouTube once cut searches off after n of them in a day, stay a little under that from then on. */
const overBudget = () => S.qcap && searchesToday() >= S.qcap;
export const searchCooling = () => Math.max(overBudget() ? hoursToReset() * 3600 : 0, Math.ceil((Math.max(searchUntil, S.searchOut || 0) - Date.now()) / 1000));
/** YouTube's own words from the last refused search. */
export let searchMsg = '';
const RATE = /rateLimitExceeded|userRateLimitExceeded|RESOURCE_EXHAUSTED|429/i;

export async function api(path, params, cost) {
  const u = new URL(API + path);
  for (const k in params) u.searchParams.set(k, params[k]);
  u.searchParams.set('key', S.key);
  if (quotaOut()) throw new Error('quotaExceeded');          // don't waste requests until it resets
  if (!navigator.onLine) throw new Error('offline');
  spend(cost);
  let j;
  let status = 0;
  try { const res = await fetch(u); status = res.status; j = await res.json(); } catch (e) { throw new Error(status === 429 ? 'rateLimitExceeded' : navigator.onLine ? 'network' : 'offline'); }
  if (j.error) {
    const reason = (j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || j.error.message || (status === 429 ? 'rateLimitExceeded' : 'error ' + status);
    if (path === 'search' && (status === 429 || RATE.test(reason))) {
      searchMsg = j.error.message || reason;
      // a daily search limit (YouTube may report it as a rate limit) won't clear in minutes: wait for the reset
      const daily = /day|daily/i.test(searchMsg) || searchBackoff >= 4 * 60e3;
      searchBackoff = Math.min(15 * 60e3, searchBackoff ? searchBackoff * 2 : 60e3);
      searchUntil = Date.now() + searchBackoff;
      if (daily) { S.searchOut = Date.now() + hoursToReset() * 36e5; if (searchesToday() >= 10) S.qcap = Math.max(10, searchesToday() - 3); save(true); }
      const err = new Error('searchCooling'); err.detail = reason; throw err;   // not a key problem: don't show it as one
    }
    if (/quotaExceeded|dailyLimitExceeded/i.test(reason)) { S.quota.out = quotaDay(); save(true); }
    const err = new Error(reason); err.detail = j.error.message || ''; lastApiError = err;
    throw err;
  }
  lastApiError = null;
  if (path === 'search') { searchBackoff = 0; if (S.searchOut) { S.searchOut = 0; save(true); } }
  return j;
}
/** The last error YouTube sent back (null after a request that worked). */
export let lastApiError = null;
/** A YouTube error in plain words, with what to do about it. */
export function explainError(e) {
  if (!e) return '';
  const r = e.message + ' ' + (e.detail || '');
  if (/referer|referrer|API_KEY_HTTP_REFERRER_BLOCKED/i.test(r)) return `Your API key doesn’t allow this website (${location.host}). In Google Cloud Console → Credentials → your key → Website restrictions, add https://${location.host}/* (or pick “None”), save, wait a minute and swipe again.`;
  if (/keyInvalid|API_KEY_INVALID|API key not valid|keyExpired/i.test(r)) return 'YouTube says this API key isn’t valid (was it regenerated or deleted?). Open Settings → Change API key and paste the current one.';
  if (/accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(r)) return 'The YouTube Data API v3 isn’t turned on for this key’s project. In Google Cloud Console → APIs & Services → Library, enable “YouTube Data API v3”, then swipe again.';
  if (/API_KEY_SERVICE_BLOCKED|blocked/i.test(r)) return 'This API key is restricted to other APIs. In Google Cloud Console → Credentials → your key → API restrictions, allow “YouTube Data API v3”.';
  if (/searchCooling/.test(r)) return '';
  if (RATE.test(r)) return 'YouTube is limiting how fast this API key can make requests. Wait a minute, then swipe again.';
  if (/forbidden/i.test(r)) return 'YouTube refused the request (forbidden): ' + (e.detail || 'check your API key’s restrictions in Google Cloud Console') + '.';
  return '';
}

export const dur = s => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s || '') || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); };

/** Full details for up to 50 ids, keeping only embeddable Shorts (3 minutes or less). */
export async function details(ids, src) {
  if (!ids.length) return [];
  // part=player with maxHeight returns the embed size, i.e. the video's shape: Shorts are vertical (or square)
  const j = await api('videos', { part: 'snippet,contentDetails,statistics,status,player', id: ids.join(','), maxResults: 50, maxHeight: 1000 }, 1);
  const shape = x => (x.player && x.player.embedWidth && x.player.embedHeight) ? x.player.embedWidth / x.player.embedHeight : 0;
  // count why videos are dropped, so an empty feed can say what happened
  const f = { asked: ids.length, got: j.items.length, embed: 0, long: 0, wide: 0, lang: 0, kept: 0 };
  const keep = j.items.filter(x => {
    const d = dur(x.contentDetails.duration);
    if (!x.status.embeddable) { f.embed++; return false; }
    if (!(d > 0 && d <= 180)) { f.long++; return false; }
    if (shape(x) > 1.1) { f.wide++; return false; }
    if (!langOk(x.snippet)) { f.lang++; return false; }
    f.kept++; return true;
  });
  lastFilter = f;
  return keep.map(x => {
    const st = x.statistics || {};
    const v = { id: x.id, title: x.snippet.title, ch: x.snippet.channelTitle, cid: x.snippet.channelId, cat: x.snippet.categoryId,
      tags: x.snippet.tags || [], views: +(st.viewCount || 0), likes: st.likeCount != null ? +st.likeCount : null, comments: st.commentCount != null ? +st.commentCount : null,
      pub: Date.parse(x.snippet.publishedAt) || 0, dur: dur(x.contentDetails.duration), src,
      desc: (x.snippet.description || '').slice(0, 600), al: audioLang(x.snippet) };
    v.t = Algo.terms(v);
    return v;
  });
}

/** What the last details() call kept and dropped (for the "nothing came back" message). */
export let lastFilter = null;

/** Comments for a video (1 unit a page). order: 'relevance' (top) or 'time' (newest).
    Returns { items, next } or null when comments are turned off. */
export async function comments(id, order = 'relevance', pageToken = '') {
  try {
    const q = { part: 'snippet', videoId: id, order, maxResults: 30, textFormat: 'plainText' };
    if (pageToken) q.pageToken = pageToken;
    const j = await api('commentThreads', q, 1);
    return { next: j.nextPageToken || '', items: j.items.map(x => { const c = x.snippet.topLevelComment.snippet;
      return { a: c.authorDisplayName, img: c.authorProfileImageUrl, t: c.textDisplay, l: c.likeCount || 0, at: Date.parse(c.publishedAt) || 0, r: x.snippet.totalReplyCount || 0 }; }) };
  } catch (e) { if (/disabled|forbidden/i.test(e.message)) return null; throw e; }
}

/** A channel's name, picture and numbers (1 unit). */
export async function channelInfo(cid) {
  const j = await api('channels', { part: 'snippet,statistics', id: cid }, 1);
  const c = j.items && j.items[0]; if (!c) return null;
  const st = c.statistics || {};
  return { cid, name: c.snippet.title, handle: c.snippet.customUrl || '', img: ((c.snippet.thumbnails || {}).medium || (c.snippet.thumbnails || {}).default || {}).url || '',
    desc: (c.snippet.description || '').slice(0, 300), subs: st.hiddenSubscriberCount ? null : +(st.subscriberCount || 0), videos: +(st.videoCount || 0) };
}
/** A channel's latest Shorts (2 units). */
export async function channelShorts(cid) {
  const r = await fetchPlan({ type: 'ch', cid });
  return details(r.ids.slice(0, 40), 'channel:' + cid);
}
/** Search Shorts (100 units a page). Returns { items, next }. */
export async function searchShorts(q, pageToken = '') {
  const p = { part: 'id', type: 'video', videoDuration: 'short', videoEmbeddable: 'true', maxResults: 50, q: q + ' #shorts', safeSearch: S.set.safe || 'moderate' };
  const l = lang(); if (l) p.relevanceLanguage = l;
  if (pageToken) p.pageToken = pageToken;
  const j = await api('search', p, 100);
  const items = await details(j.items.map(x => x.id.videoId).filter(Boolean), 'search:' + q);
  return { items: items.filter(v => !S.blocked[v.cid]), next: j.nextPageToken || '' };
}

export async function checkKey(key) {
  const old = S.key; S.key = key;
  try { await api('videos', { part: 'id', chart: 'mostPopular', maxResults: 1, regionCode: region() }, 1); }
  catch (e) { S.key = old; throw e; }
}

/* ----- language filter: only Shorts in the language you chose (Settings → Language of results) ----- */
const audioLang = sn => (sn.defaultAudioLanguage || sn.defaultLanguage || '').split('-')[0].toLowerCase();
// scripts that are not used to write English/Dutch/German/French/Spanish: Indic, Arabic, Cyrillic, Thai, CJK, Hangul…
const OTHER_SCRIPT = /[\u0400-\u04FF\u0600-\u06FF\u0750-\u077F\u0900-\u0DFF\u0E00-\u0E7F\u1100-\u11FF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g;
const LATIN = new Set(['en', 'nl', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'sv', 'da', 'no', 'fi', 'tr', 'id']);
// languages you understand: the one you picked, or (on "same as this device") your browser's languages plus English
function allowedLangs() {
  if (S.set.lang && S.set.lang !== 'auto' && S.set.lang !== 'any') return new Set([S.set.lang]);
  return new Set(['en', ...(navigator.languages || [navigator.language || 'en']).map(l => l.split('-')[0].toLowerCase())]);
}
function langOk(sn) {
  if (S.set.lang === 'any' || S.set.langOnly === false) return true;
  const ok = allowedLangs(), al = audioLang(sn);
  if (al && al !== 'zxx' && al !== 'und' && !ok.has(al)) return false;            // audio marked as a language you don't speak
  if ([...ok].every(l => LATIN.has(l))) {
    const t = sn.title || '', n = (t.match(OTHER_SCRIPT) || []).length;
    if (n >= 3 && n > t.replace(/\s/g, '').length * 0.2) return false;            // title mostly in another script
  }
  return true;
}
const lang = () => S.set.lang === 'any' ? '' : S.set.lang === 'auto' ? (navigator.language || 'en').split('-')[0] : S.set.lang;

/** Channels a creator features on their channel page: "if you like them, try these". Cached for a week. */
export async function related(cid) {
  S.rel = S.rel || {};
  const e = S.rel[cid];
  if (e && Date.now() - e.at < 7 * 864e5) return e.c;
  let c = [];
  try {
    const j = await api('channelSections', { part: 'contentDetails', channelId: cid }, 1);
    c = [...new Set(j.items.flatMap(x => (x.contentDetails && x.contentDetails.channels) || []))].filter(x => x !== cid).slice(0, 40);
  } catch (err) { if (/quota|key/i.test(err.message)) throw err; }
  S.rel[cid] = { at: Date.now(), c };
  const keys = Object.keys(S.rel); if (keys.length > 300) delete S.rel[keys[0]];
  return c;
}

/** Run one plan from Algo.plan: returns candidate ids and a key naming the source. */
export async function fetchPlan(p) {
  if (p.type === 'rc') {
    const fresh = (await related(p.cid)).filter(c => !S.blocked[c] && !(S.chf[c] > Date.now() - 4 * 36e5) && !((S.ch[c] || 0) < -1));
    // prefer featured channels you have not seen much yet
    fresh.sort((a, b) => (S.ch[a] || 0) - (S.ch[b] || 0) + (Math.random() - 0.5));
    if (!fresh.length) { S.chf[p.cid] = Date.now(); return { ids: [], key: 'rc:' + p.cid }; }
    const r = await fetchPlan({ type: 'ch', cid: fresh[0] });
    return { ids: r.ids, key: 'rc:' + fresh[0] };
  }
  if (p.type === 'ch') {
    S.chf[p.cid] = Date.now();
    const list = async id => (await api('playlistItems', { part: 'contentDetails', playlistId: id, maxResults: 25 }, 1)).items.map(x => x.contentDetails.videoId);
    let ids;
    // UUSH… is a channel's Shorts-only playlist; fall back to all uploads (UU…) when it has none
    if (!S.noSH[p.cid]) { try { ids = await list('UUSH' + p.cid.slice(2)); } catch (e) { if (/quota|key/i.test(e.message)) throw e; S.noSH[p.cid] = 1; } }
    if (!ids) ids = await list('UU' + p.cid.slice(2));
    return { ids, key: 'ch:' + p.cid };
  }
  if (p.type === 'tr') {
    const q = { part: 'id', chart: 'mostPopular', regionCode: region(), maxResults: 50 };
    if (p.cat) q.videoCategoryId = p.cat;
    let j;
    try { j = await api('videos', q, 1); }
    catch (e) { if (/quota|key/i.test(e.message) || !p.cat) throw e; delete q.videoCategoryId; j = await api('videos', q, 1); }
    return { ids: j.items.map(x => x.id), key: 'tr' };
  }
  const q = { part: 'id', type: 'video', videoDuration: 'short', videoEmbeddable: 'true', maxResults: 50, q: p.q + ' #shorts', safeSearch: S.set.safe || 'moderate' };
  const l = lang(); if (l) q.relevanceLanguage = l;
  let tk = p.type + ':' + p.q;
  if (p.type === 'fresh') { q.order = 'date'; q.publishedAfter = new Date(Date.now() - 14 * 864e5).toISOString(); }
  // sometimes: the most-watched Shorts of the past year on this topic, i.e. what the crowd that likes it watched most
  else if (p.type === 'q' && (p.cont ? p.cont.startsWith('pop:') : Math.random() < 0.25)) { q.order = 'viewCount'; q.publishedAfter = new Date(Date.now() - 365 * 864e5).toISOString(); tk = 'pop:' + p.q; }
  if (S.tok[tk]) q.pageToken = S.tok[tk];
  if (searchCooling()) { const err = new Error('searchCooling'); throw err; }
  // space searches out a little so a burst of swipes doesn't trip YouTube's rate limit
  const gap = lastSearch + 1500 - Date.now(); if (gap > 0) await new Promise(r => setTimeout(r, gap));
  lastSearch = Date.now();
  S.qs = { day: quotaDay(), n: searchesToday() + 1 };
  const j = await api('search', q, 100);
  S.tok[tk] = j.nextPageToken || '';
  return { ids: j.items.map(x => x.id.videoId).filter(Boolean), key: tk };
}
