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
      tags: x.snippet.tags || [], views: +(st.viewCount || 0), likes: st.likeCount != null ? +st.likeCount : null,
      pub: Date.parse(x.snippet.publishedAt) || 0, dur: dur(x.contentDetails.duration), src };
    v.t = Algo.terms(v);
    return v;
  });
}

export async function checkKey(key) {
  const old = S.key; S.key = key;
  try { await api('videos', { part: 'id', chart: 'mostPopular', maxResults: 1, regionCode: region }, 1); }
  catch (e) { S.key = old; throw e; }
}

const lang = () => S.set.lang === 'any' ? '' : S.set.lang === 'auto' ? (navigator.language || 'en').split('-')[0] : S.set.lang;

/** Run one plan from Algo.plan: returns candidate ids and a key naming the source. */
export async function fetchPlan(p) {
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
  const tk = p.type + ':' + p.q;
  if (p.type === 'fresh') { q.order = 'date'; q.publishedAfter = new Date(Date.now() - 14 * 864e5).toISOString(); }
  if (S.tok[tk]) q.pageToken = S.tok[tk];
  const j = await api('search', q, 100);
  S.tok[tk] = j.nextPageToken || '';
  return { ids: j.items.map(x => x.id.videoId).filter(Boolean), key: tk };
}
