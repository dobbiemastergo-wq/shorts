// Learn your taste from a Google Takeout watch-history export. Read on your device; only video ids go to YouTube.
import Algo from '../engine/algo.js';
import { S, save } from './store.js';
import { api, dur } from './youtube.js';
import { importCsv } from './subs.js';

function parseHistory(text) {
  const out = [], t = text.trimStart();
  if (t[0] === '[') {
    let arr; try { arr = JSON.parse(t); } catch (e) { throw new Error('That JSON file could not be read.'); }
    for (const e of arr) {
      if (!e || !e.titleUrl || JSON.stringify(e.details || '').includes('Google Ads')) continue;
      const m = /[?&]v=([\w-]{11})/.exec(e.titleUrl.replace(/\\u003d/g, '=')); if (!m) continue;
      const c = e.subtitles && e.subtitles[0] && /channel\/([\w-]+)/.exec(e.subtitles[0].url || '');
      out.push({ id: m[1], cid: c ? c[1] : '' });
    }
  } else {
    for (const c of t.split('outer-cell')) {
      if (c.includes('Google Ads')) continue;
      const m = /youtube\.com\/watch\?v=([\w-]{11})/.exec(c); if (!m) continue;
      const ch = /youtube\.com\/channel\/([\w-]+)/.exec(c);
      out.push({ id: m[1], cid: ch ? ch[1] : '' });
    }
  }
  out.forEach((x, i) => x.age = out.length > 1 ? i / (out.length - 1) : 0);   // 0 = newest
  return out;
}
/** Search history: the queries you typed on YouTube (newest first). Works for the JSON and HTML export in any language. */
function parseSearches(text) {
  const out = [], re = /search_query(?:=|\\u003d)([^"&<\s]+)/g; let m;
  while ((m = re.exec(text))) {
    let q; try { q = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) { continue; }
    q = q.toLowerCase().replace(/\s+/g, ' ').trim();
    if (q && q.length < 60) out.push(q);
  }
  return out;
}
const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the zip reader. Unzip the file and pick the watch history file instead.')); document.head.appendChild(s); });
async function readFile(file, say) {
  if (/\.csv$/i.test(file.name)) return { text: '', csv: await file.text(), search: '' };
  if (!/\.zip$/i.test(file.name) && !file.type.includes('zip')) {
    const t = await file.text();
    if (/search/i.test(file.name) || (!/watch\?v=/.test(t) && /search_query/.test(t))) return { text: '', csv: '', search: t };
    return { text: t, csv: '', search: '' };
  }
  say('Opening zip…');
  if (!window.JSZip) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
  const zip = await window.JSZip.loadAsync(file);
  const csvF = Object.values(zip.files).find(f => !f.dir && /subscri|abonnement|abonnement|suscrip|iscrizion/i.test(f.name) && /\.csv$/i.test(f.name));
  const csv = csvF ? await csvF.async('string') : '';
  const all = Object.values(zip.files).filter(f => !f.dir);
  const srchF = all.find(f => /\.(json|html)$/i.test(f.name) && /search|zoek|such|busca|recherche|ricerc/i.test(f.name) && /history|geschiedenis|verlauf|historial|historique|cronologia/i.test(f.name));
  const search = srchF ? await srchF.async('string') : '';
  const files = all.filter(f => /\.(json|html)$/i.test(f.name) && f !== srchF && !/archive_browser/i.test(f.name));
  let best = '', bestN = 0;
  for (const f of files) {
    if (!/history|geschiedenis|verlauf|historial|historique|cronologia/i.test(f.name) && files.length > 3) continue;
    const txt = await f.async('string'); const n = (txt.match(/watch\?v=/g) || []).length;
    if (n > bestN) { best = txt; bestN = n; }
  }
  if (!bestN && !csv && !search) {
    // Takeout often splits an export: one zip may only hold its table of contents (archive_browser.html)
    if (all.length && all.every(f => /archive_browser/i.test(f.name)))
      throw new Error('This zip only holds Takeout’s table of contents, not the history itself. Your export was split: the history is in the other zip from the same download (its name ends in -002.zip or similar). Pick that one, or select both zips together.');
    throw new Error('No watch history or subscriptions found in that zip. Make sure "history" was included in the Takeout export.');
  }
  return { text: best, csv, search };
}

/** Import watch history and/or subscriptions. Returns a sentence saying what it learned. say(text) reports progress. */
export async function importHistory(fileOrFiles, say) {
  if (!S.key) throw new Error('Add your API key first.');
  const list = fileOrFiles instanceof File ? [fileOrFiles] : [...fileOrFiles];
  let text = '', csv = '', search = '', firstErr = null;
  for (const f of list) {
    say(list.length > 1 ? `Reading ${f.name}…` : 'Reading file…');
    try { const r = await readFile(f, say); text = text || r.text; csv = csv || r.csv; search = search || r.search; }
    catch (e) { firstErr = firstErr || e; }
  }
  if (!text && !csv && !search) throw firstErr || new Error('Nothing to import in that file.');
  const subs = csv ? importCsv(csv) : 0;
  const parts = [];
  if (text) { const r = await learnHistory(text, say); parts.push(`Learned from ${r.shorts} Shorts and ${r.done - r.shorts} longer videos you watched.`); }
  if (search) { const n = learnSearches(search); if (n) parts.push(`Read ${n} of your searches.`); }
  if (subs) parts.push(`Added ${subs} subscription${subs === 1 ? '' : 's'}.`);
  else if (csv && !parts.length) parts.push('Those subscriptions were already added.');
  if (!parts.length) throw new Error('Nothing to import in that file.');
  return parts.join(' ');
}

/** What you search for is a strong hint of interest: recent and repeated searches count most. */
function learnSearches(text) {
  const qs = parseSearches(text); if (!qs.length) return 0;
  const term = {}, phrase = {};
  qs.slice(0, 5000).forEach((q, i) => {
    const wt = 1 - 0.7 * (i / Math.max(1, Math.min(qs.length, 5000) - 1));      // newest first
    for (const t of Algo.terms({ title: q })) term[t] = (term[t] || 0) + wt;
    const ws = q.split(' ');
    if (ws.length >= 2 && ws.length <= 4) phrase[q] = (phrase[q] || 0) + wt;
  });
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);
  const t0 = top(term, 1)[0], p0 = top(phrase, 1)[0];
  // searches say what you look things up for, not what you like to scroll: only a light hint, never more than your watching
  for (const [k, v] of top(term, 60)) if (!(S.dropped || {})[k]) S.w[k] = Math.max(S.w[k] || 0, 1.2 * Math.sqrt(v / t0[1]));
  // phrases you searched more than once become search queries of their own
  for (const [k, v] of top(phrase, 15)) if (v >= 2 && !(S.dropped || {})[k]) S.w[k] = Math.max(S.w[k] || 0, 0.8 * Math.sqrt(v / p0[1]));
  save();
  return qs.length;
}

async function learnHistory(text, say) {
  const items = parseHistory(text);
  if (!items.length) throw new Error('No watched videos found in that file. Pick watch-history.html or watch-history.json.');
  const by = new Map();
  for (const x of items) { const o = by.get(x.id); if (o) o.n++; else by.set(x.id, { id: x.id, age: x.age, n: 1 }); }
  const uniq = [...by.values()].slice(0, 3000);
  const term = {}, ch = {}, cat = {}, docs = {}, termDocs = []; let done = 0, shorts = 0;
  for (let i = 0; i < uniq.length; i += 50) {
    say('Learning from your history… ' + Math.min(100, Math.round(100 * (i + 50) / uniq.length)) + '%');
    const j = await api('videos', { part: 'snippet,contentDetails', id: uniq.slice(i, i + 50).map(b => b.id).join(','), maxResults: 50 }, 1);
    for (const it of j.items) {
      const b = by.get(it.id), d = dur(it.contentDetails.duration), isShort = d > 0 && d <= 180;
      const wt = (1 - 0.6 * b.age) * (isShort ? 1 : 0.15) * (1 + 0.5 * Math.min(b.n - 1, 4));   // recent, Shorts and rewatches count most; long videos only a little
      if (isShort) shorts++;
      const ts = Algo.terms({ title: it.snippet.title, tags: it.snippet.tags || [] }); termDocs.push(ts);
      for (const t of ts) { term[t] = (term[t] || 0) + wt; docs[t] = (docs[t] || 0) + 1; }
      ch[it.snippet.channelId] = (ch[it.snippet.channelId] || 0) + wt;
      cat[it.snippet.categoryId] = (cat[it.snippet.categoryId] || 0) + wt;
      if (isShort && !S.seen.includes(it.id)) S.seen.push(it.id);
      done++;
    }
  }
  if (!done) throw new Error('YouTube returned no details for those videos.');
  const scale = (obj, max, keep, minDocs) => {
    const e = Object.entries(obj).filter(([k]) => !minDocs || docs[k] >= minDocs).sort((a, b) => b[1] - a[1]).slice(0, keep);
    // square-root scale keeps real contrast: your main interest clearly outweighs words that only show up now and then
    const top = e.length ? e[0][1] : 1;
    return e.map(([k, v]) => [k, max * Math.sqrt(v / top)]);
  };
  for (const [k, v] of scale(term, 5, 300, 2)) if (!(S.dropped || {})[k]) S.w[k] = Math.max(S.w[k] || 0, v);
  for (const [k, v] of scale(ch, 3, 200)) if (!S.blocked[k]) S.ch[k] = Math.max(S.ch[k] || 0, v);
  for (const [k, v] of scale(cat, 2, 20)) S.cats[k] = Math.max(S.cats[k] || 0, v);
  S.seeds = [...new Set([...S.seeds, ...scale(term, 5, 12, 3).map(x => x[0])])].slice(-30);
  Algo.buildContext(S, termDocs);
  Algo.seedFromProfile(S, 0.35);
  S.histImported = Date.now(); S.mig = Math.max(S.mig || 0, 1); save();
  return { done, shorts };
}
