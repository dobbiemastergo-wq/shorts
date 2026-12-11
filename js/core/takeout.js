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
const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the zip reader. Unzip the file and pick the watch history file instead.')); document.head.appendChild(s); });
async function readFile(file, say) {
  if (/\.csv$/i.test(file.name)) return { text: '', csv: await file.text() };
  if (!/\.zip$/i.test(file.name) && !file.type.includes('zip')) return { text: await file.text(), csv: '' };
  say('Opening zip…');
  if (!window.JSZip) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
  const zip = await window.JSZip.loadAsync(file);
  const csvF = Object.values(zip.files).find(f => !f.dir && /subscri|abonnement|abonnement|suscrip|iscrizion/i.test(f.name) && /\.csv$/i.test(f.name));
  const csv = csvF ? await csvF.async('string') : '';
  const files = Object.values(zip.files).filter(f => !f.dir && /\.(json|html)$/i.test(f.name) && !/search|zoek|such|busca/i.test(f.name));
  let best = '', bestN = 0;
  for (const f of files) {
    if (!/history|geschiedenis|verlauf|historial|historique|cronologia/i.test(f.name) && files.length > 3) continue;
    const txt = await f.async('string'); const n = (txt.match(/watch\?v=/g) || []).length;
    if (n > bestN) { best = txt; bestN = n; }
  }
  if (!bestN && !csv) throw new Error('No watch history or subscriptions found in that zip. Make sure "history" was included in the Takeout export.');
  return { text: best, csv };
}

/** Import watch history and/or subscriptions. Returns a sentence saying what it learned. say(text) reports progress. */
export async function importHistory(file, say) {
  if (!S.key) throw new Error('Add your API key first.');
  say('Reading file…');
  const { text, csv } = await readFile(file, say);
  const subs = csv ? importCsv(csv) : 0;
  const subMsg = subs ? `Added ${subs} subscription${subs === 1 ? '' : 's'}.` : '';
  if (!text) { if (csv) return subMsg || 'Those subscriptions were already added.'; throw new Error('Nothing to import in that file.'); }
  const videos = await learnHistory(text, say);
  return `Learned from ${videos} videos. ${subMsg}`.trim();
}

async function learnHistory(text, say) {
  const items = parseHistory(text);
  if (!items.length) throw new Error('No watched videos found in that file. Pick watch-history.html or watch-history.json.');
  const by = new Map();
  for (const x of items) { const o = by.get(x.id); if (o) o.n++; else by.set(x.id, { id: x.id, age: x.age, n: 1 }); }
  const uniq = [...by.values()].slice(0, 3000);
  const term = {}, ch = {}, cat = {}, docs = {}; let done = 0;
  for (let i = 0; i < uniq.length; i += 50) {
    say('Learning from your history… ' + Math.min(100, Math.round(100 * (i + 50) / uniq.length)) + '%');
    const j = await api('videos', { part: 'snippet,contentDetails', id: uniq.slice(i, i + 50).map(b => b.id).join(','), maxResults: 50 }, 1);
    for (const it of j.items) {
      const b = by.get(it.id), d = dur(it.contentDetails.duration), isShort = d > 0 && d <= 180;
      const wt = (1 - 0.6 * b.age) * (isShort ? 1 : 0.45) * (1 + 0.5 * Math.min(b.n - 1, 4));   // recent, Shorts and rewatches count more
      for (const t of Algo.terms({ title: it.snippet.title, tags: it.snippet.tags || [] })) { term[t] = (term[t] || 0) + wt; docs[t] = (docs[t] || 0) + 1; }
      ch[it.snippet.channelId] = (ch[it.snippet.channelId] || 0) + wt;
      cat[it.snippet.categoryId] = (cat[it.snippet.categoryId] || 0) + wt;
      if (isShort && !S.seen.includes(it.id)) S.seen.push(it.id);
      done++;
    }
  }
  if (!done) throw new Error('YouTube returned no details for those videos.');
  const scale = (obj, max, keep, minDocs) => {
    const e = Object.entries(obj).filter(([k]) => !minDocs || docs[k] >= minDocs).sort((a, b) => b[1] - a[1]).slice(0, keep);
    const top = e.length ? Math.log1p(e[0][1]) : 1;
    return e.map(([k, v]) => [k, max * Math.log1p(v) / top]);
  };
  for (const [k, v] of scale(term, 5, 300, 2)) S.w[k] = Math.max(S.w[k] || 0, v);
  for (const [k, v] of scale(ch, 3, 200)) if (!S.blocked[k]) S.ch[k] = Math.max(S.ch[k] || 0, v);
  for (const [k, v] of scale(cat, 2, 20)) S.cats[k] = Math.max(S.cats[k] || 0, v);
  S.seeds = [...new Set([...S.seeds, ...scale(term, 5, 12, 3).map(x => x[0])])].slice(-30);
  Algo.seedFromProfile(S, 0.35);
  S.histImported = Date.now(); save();
  return done;
}
