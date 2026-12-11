// YouTube Data API v3: lookups and the candidate sources the engine can ask for.
import Algo from '../engine/algo.js';
import { S, spend } from './store.js';

const API = 'https://www.googleapis.com/youtube/v3/';
export const region = ((navigator.language || 'en-US').split('-')[1] || 'US').toUpperCase();

export async function api(path, params, cost) {
  const u = new URL(API + path);
  for (const k in params) u.searchParams.set(k, params[k]);
  u.searchParams.set('key', S.key);
  spend(cost);
  const r = await fetch(u);
  const j = await r.json();
  if (j.error) throw new Error((j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || j.error.message);
  return j;
}

export const dur = s => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s || '') || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); };

/** Full details for up to 50 ids, keeping only embeddable Shorts (3 minutes or less). */
export async function details(ids, src) {
  if (!ids.length) return [];
  const j = await api('videos', { part: 'snippet,contentDetails,statistics,status', id: ids.join(','), maxResults: 50 }, 1);
  return j.items.filter(x => x.status.embeddable && dur(x.contentDetails.duration) <= 180 && dur(x.contentDetails.duration) > 0).map(x => {
    const st = x.statistics || {};
    const v = { id: x.id, title: x.snippet.title, ch: x.snippet.channelTitle, cid: x.snippet.channelId, cat: x.snippet.categoryId,
      tags: x.snippet.tags || [], views: +(st.viewCount || 0), likes: st.likeCount != null ? +st.likeCount : null, comments: st.commentCount != null ? +st.commentCount : null,
      pub: Date.parse(x.snippet.publishedAt) || 0, dur: dur(x.contentDetails.duration), src };
    v.t = Algo.terms(v);
    return v;
  });
}

/** Top comments for a video (1 unit). Returns null when comments are turned off. */
export async function comments(id) {
  try {
    const j = await api('commentThreads', { part: 'snippet', videoId: id, order: 'relevance', maxResults: 30, textFormat: 'plainText' }, 1);
    return j.items.map(x => { const c = x.snippet.topLevelComment.snippet;
      return { a: c.authorDisplayName, img: c.authorProfileImageUrl, t: c.textDisplay, l: c.likeCount || 0, at: Date.parse(c.publishedAt) || 0, r: x.snippet.totalReplyCount || 0 }; });
  } catch (e) { if (/disabled|forbidden/i.test(e.message)) return null; throw e; }
}

export async function checkKey(key) {
  const old = S.key; S.key = key;
  try { await api('videos', { part: 'id', chart: 'mostPopular', maxResults: 1, regionCode: region }, 1); }
  catch (e) { S.key = old; throw e; }
}

const lang = () => S.set.lang === 'any' ? '' : S.set.lang === 'auto' ? (navigator.language || 'en').split('-')[0] : S.set.lang;

/** Channels a creator features on their channel page: "if you like them, try these". Cached for a week. */
async function related(cid) {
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
    const q = { part: 'id', chart: 'mostPopular', regionCode: region, maxResults: 50 };
    if (p.cat) q.videoCategoryId = p.cat;
    let j;
    try { j = await api('videos', q, 1); }
    catch (e) { if (/quota|key/i.test(e.message) || !p.cat) throw e; delete q.videoCategoryId; j = await api('videos', q, 1); }
    return { ids: j.items.map(x => x.id), key: 'tr' };
  }
  const q = { part: 'id', type: 'video', videoDuration: 'short', videoEmbeddable: 'true', maxResults: 20, q: p.q + ' #shorts', safeSearch: S.set.safe || 'moderate' };
  const l = lang(); if (l) q.relevanceLanguage = l;
  let tk = p.type + ':' + p.q;
  if (p.type === 'fresh') { q.order = 'date'; q.publishedAfter = new Date(Date.now() - 14 * 864e5).toISOString(); }
  // sometimes: the most-watched Shorts of the past year on this topic, i.e. what the crowd that likes it watched most
  else if (p.type === 'q' && Math.random() < 0.25) { q.order = 'viewCount'; q.publishedAfter = new Date(Date.now() - 365 * 864e5).toISOString(); tk = 'pop:' + p.q; }
  if (S.tok[tk]) q.pageToken = S.tok[tk];
  const j = await api('search', q, 100);
  S.tok[tk] = j.nextPageToken || '';
  return { ids: j.items.map(x => x.id.videoId).filter(Boolean), key: tk };
}
