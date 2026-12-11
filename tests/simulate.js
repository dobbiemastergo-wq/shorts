// Simulated users with hidden tastes, to check and tune the recommender engine (js/engine/algo.js).
//   npm run simulate                 -> average over 60 users, compared with random picks
//   node tests/simulate.js 120 '{"beta":0.3}'   -> 120 users with a settings override
// Each user loves 3 of 25 topics, likes 4, is neutral on 6 and dislikes the rest, gets bored of
// repeats, and after 300 Shorts their taste shifts (three neutral topics become favourites).
// Score = average "appeal" of what was shown (higher is better).
// Channels differ too: each has its own appeal, and inside every user's favourite topic there is one creator they
// can't stand (the "one Minecraft YouTuber I skip" case). Reported: how much of the favourite topic the user still
// gets from the other creators, and how often the hated creator still shows up.
// Titles are realistic: only half name the topic itself, the rest use a long tail of its own words.
//   MODES=engine,otopic,oall node tests/simulate.js   -> also rank with perfect knowledge of parts of the taste
//   ALGO=/path/to/other/algo.js node tests/simulate.js -> compare another version of the engine
//   DIAG=1 -> how good the queue was at each pick (best available vs picked)
// The driver mirrors js/core/feed.js: skipping thins out Shorts from the same source, and losers get evicted.
const Algo = (await import(process.env.ALGO || '../js/engine/algo.js')).default;

const USERS = +process.argv[2] || 60;
const OVERRIDE = process.argv[3] ? JSON.parse(process.argv[3]) : {};
const N = 450, SHIFT = 300;

function run(seed, mode) {
  Object.assign(Algo.P, OVERRIDE);
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  // world
  const T = 25, vocab = [], generic = Array.from({ length: 60 }, (_, i) => 'gen' + i);
  for (let t = 0; t < T; t++) vocab.push(Array.from({ length: 100 }, (_, i) => `t${t}w${i}`));
  const vids = [];
  for (let i = 0; i < 12000; i++) {
    const ql = 0.35 + rnd() * 0.65, vw = Math.round(Math.exp(6 + 8 * (0.6 * rnd() + 0.4 * (ql - 0.35) / 0.65)));
    const t = Math.floor(rnd() * T), cid = 'UC' + t + '_' + (rnd() < 0.35 ? 0 : 1 + Math.floor(rnd() * 5));   // each topic has one big creator
    // like real titles, only some name the topic itself ("minecraft"); the rest use its own vocabulary ("redstone door")
    const anchor = rnd() < 0.5, words = new Set(anchor ? [vocab[t][0]] : []); const k = 2 + Math.floor(rnd() * 3);
    for (let j = 0; j < k; j++) words.add(vocab[t][1 + Math.floor(Math.pow(rnd(), 2) * 99)]);   // a few common words, a long tail of rare ones
    vids.push({ id: 'v' + i, topic: t, cid, ch: cid, cat: String(t % 6), title: [...words].join(' '), tags: [pick(generic), pick(generic), ...(anchor || rnd() < 0.3 ? [vocab[t][0]] : [])],
      dur: Math.round(8 + rnd() * rnd() * 170), quality: ql, views: vw, likes: Math.round(vw * (0.005 + 0.07 * ql * ql * (0.6 + 0.8 * rnd()))), pub: Date.now() - rnd() * 3e10 });
  }
  // user
  const order = [...Array(T).keys()].sort(() => rnd() - 0.5), pref = {}, recent = [];
  order.forEach((t, i) => pref[t] = i < 3 ? 0.95 : i < 7 ? 0.65 : i < 13 ? 0.3 : 0.06);
  const chPref = {}; for (let t = 0; t < T; t++) for (let c = 0; c < 6; c++) chPref['UC' + t + '_' + c] = 0.75 + rnd() * 0.4;
  const fav = order[0], hated = 'UC' + fav + '_0'; chPref[hated] = process.env.NOHATE ? chPref[hated] : 0.03;
  const appealNow = v => pref[v.topic] * (chPref[v.cid] ?? 1) * v.quality * Math.pow(0.82, Math.max(0, recent.slice(-6).filter(t => t === v.topic).length - 1));
  const appeal = v => pref[v.topic] * (chPref[v.cid] ?? 1) * v.quality * Math.pow(0.82, Math.max(0, recent.slice(-6).filter(t => t === v.topic).length - 1));
  const behave = v => {
    const a = appeal(v); recent.push(v.topic);
    if (rnd() > a * 1.25 + 0.05) return { a, played: rnd() * 2.6, dwell: 0.6 + rnd() * 2, loops: 0, liked: false };
    const frac = Math.min(2.2, Math.max(0.1, a * 1.15 + (rnd() - 0.5) * 0.4));
    return { a, played: v.dur * frac, dwell: v.dur * frac, loops: frac > 1 ? 1 : 0, liked: a > 0.65 && rnd() < 0.35 };
  };
  // API stand-ins (search 100 units, cheap sources ~2)
  let quota = 0; const seen = new Set();
  const search = q => { quota += 101; const ws = q.split(' '); return vids.filter(v => !seen.has(v.id) && ws.some(w => v.title.includes(w) || v.tags.includes(w))).sort(() => rnd() - 0.5).slice(0, 15); };
  const channel = cid => { quota += 2; return vids.filter(v => v.cid === cid && !seen.has(v.id)).slice(0, 25); };
  const trending = () => { quota += 2; return vids.filter(v => !seen.has(v.id) && v.views > 2e5).sort(() => rnd() - 0.5).slice(0, 30); };
  // driver, mirrors js/core/feed.js
  const S = Algo.init({ w: {}, ch: {}, cats: {}, q: {}, seeds: [] });
  for (const s of [vocab[order[0]][0], vocab[order[5]][0], vocab[order[10]][0]]) { S.w[s] = 3; S.seeds.push(s); }
  Algo.seedFromProfile(S, 0.35);
  const sess = Algo.newSession(), pool = [], log = [], shown = []; const dg = { mean: 0, max: 0, n: 0 };
  const refill = () => { for (let k = 0; k < 2; k++) {
    const p = Algo.plan(S, { quotaUsed: quota % 10000, bored: Algo.bored(sess), chips: vocab.map(x => x[0]) }, rnd);
    let got; if (p.type === 'ch') { S.chf[p.cid] = Date.now(); got = channel(p.cid); } else if (p.type === 'tr') got = trending(); else got = search(p.q);
    for (const v of got) if (!seen.has(v.id) && !pool.some(x => x.id === v.id)) pool.push({ ...v, srcType: p.type, srcKey: p.type === 'ch' ? 'ch:' + p.cid : p.type + ':' + (p.q || '') });
  } };
  for (let i = 0; i < N; i++) {
    if (i === SHIFT) for (let j = 0; j < 3; j++) { const a = order[j], b = order[8 + j]; [pref[a], pref[b]] = [pref[b], pref[a]]; }
    if (pool.length < 30) refill();
    if (!pool.length) refill();
    if (process.env.DIAG && pool.length) { const ap = pool.map(appealNow); dg.mean += ap.reduce((x, y) => x + y, 0) / ap.length; dg.max += Math.max(...ap); dg.n++; }
    const fat = v => Math.pow(0.82, Math.max(0, recent.slice(-6).filter(t => t === v.topic).length - 1));
    const om = { otopic: v => pref[v.topic] * fat(v), oqual: v => v.quality, otopicch: v => pref[v.topic] * (chPref[v.cid] ?? 1) * fat(v), oall: v => appealNow(v) }[mode];
    const ix = mode === 'random' ? Math.floor(rnd() * pool.length) : om ? pool.reduce((bi, v, i) => om(v) > om(pool[bi]) ? i : bi, 0) : Algo.rank(S, pool, sess, rnd);
    if (!pool.length) { log.push(0); continue; }
    const v = pool.splice(ix < 0 ? 0 : ix, 1)[0]; seen.add(v.id);
    if (mode === 'engine') Algo.evict(pool, v, (quota % 10000) / 10000);
    Algo.note(sess, v);
    const o = behave(v);
    {
      const L = Algo.update(S, v, { ...o, dur: v.dur }, sess);
      if (L.skip) Algo.thin(pool, v, L, rnd);
    }
    log.push(o.a); shown.push(v);
  }
  const tail = shown.slice(150, SHIFT);
  const favShare = tail.filter(v => v.topic === fav && v.cid !== hated).length / tail.length;
  const hatedN = shown.slice(50).filter(v => v.cid === hated).length;
  const liked = order.slice(0, 7), cover = new Set(tail.filter(v => liked.includes(v.topic)).map(v => v.topic)).size / 7;
  const avg = (a, b) => log.slice(a, b).reduce((s, x) => s + x, 0) / (b - a);
  if (process.env.DIAG) console.log(mode, 'pool mean appeal', (dg.mean / dg.n).toFixed(3), 'pool best', (dg.max / dg.n).toFixed(3), 'picked', avg(0, N).toFixed(3), 'pool size', pool.length);
  return { before: avg(0, SHIFT), after: avg(SHIFT, N), quota, favShare, hatedN, cover };
}

const P0 = { ...Algo.P };
for (const mode of (process.env.MODES || 'engine,random').split(',')) {
  let b = 0, a = 0, q = 0, fs = 0, hn = 0, cv = 0;
  for (let s = 1; s <= USERS; s++) { Object.assign(Algo.P, P0); const r = run(s, mode); b += r.before; a += r.after; q += r.quota; fs += r.favShare; hn += r.hatedN; cv += r.cover; }
  console.log(`${mode.padEnd(7)} appeal before shift ${(b / USERS).toFixed(3)}  after shift ${(a / USERS).toFixed(3)}  quota per ${N} Shorts ${Math.round(q / USERS)}  favourite topic (other creators) ${(100 * fs / USERS).toFixed(1)}%  hated creator shown ${(hn / USERS).toFixed(1)}x  liked topics covered ${(100 * cv / USERS).toFixed(0)}%`);
}
