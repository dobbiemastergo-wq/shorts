/* Shorts recommender engine.
   Ideas taken from published short-video recommender work:
   - Multi-objective scoring: predicted engagement + "love" (like/loop/complete) - skip,
     weighted and summed (TikTok "Algo 101", YouTube multitask ranking, Kuaishou skip modelling).
   - Duration-debiased watch labels: a watch ratio is judged against how you usually watch
     videos of that length (Kuaishou D2Q quantiles), so short clips are not favoured just for being short.
   - Real-time online learning after every swipe (ByteDance Monolith): sparse logistic heads with
     per-feature adaptive learning rates.
   - Short-term session interest + fatigue/diversity penalties (Kuaishou FRec, YouTube DPP diversity).
   - Exploration: uncertainty bonus on unfamiliar topics/channels, more of it when you keep skipping,
     and Thompson sampling over candidate sources (Chapelle & Li; Google "value of exploration").
   Pure logic, no DOM: the page calls it, and tests/simulate.js runs it against simulated users. */
const STOP = new Set(('the a an and or of to in on for with is are was it this that my your you i me we our at by from be as so but not no yes how what why when who all just get got do does did can will new vs its out up off one more most best video videos short shorts ytshorts viral fyp foryou trending subscribe shortvideo shortsfeed tiktok reels funny official won don didn doesn isn aren wasn weren couldn shouldn wouldn haven ain '
  + 'het een van met voor niet zijn wat als maar ook nog naar dit deze hoe wie waarom mijn jij wij zij bij uit door over tot dan aan der die das und ist ich nicht ein eine los las del que por para con una').split(' '));

const HEADS = ['e', 's', 'l'];          // engaged (soft), skip, love
const PRIOR = { e: 0, s: -0.6, l: -1.6 };
const VALUE = { e: 1.0, l: 1.0, s: -1.2 };
const MAXF = 4000;
// tunable settings (tuned in simulation)
const P = { beta: 0.4, betaB: 0.9, gamma: 0.45, phi: 1, phiB: 1.6, exP: 0.1, exPB: 0.3, lr: 0.6, sDecay: 0.7, xFloor: 0.12, trMul: 0.6, chMul: 1.1, temp: 2.5, jac: 1.6, chFat: 1.0, enjoyFat: 0.3, boredN: 3, nCap: 30, nDecay: 1, wDecay: 0, kappa: 0.15, xw: 1, xm: 0.3, l2m: 0.002, steer: 2.5, crowd: 0.2, rcMul: 1, dcMul: 1.2, fresh: 0.2, evLost: 15, evGap: 0.5, evQuota: 0.6, qDiv: 3 };
const sig = z => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function terms(v) {
  const out = new Set();
  const tags = v.tags || [];
  const words = ((v.title || '') + ' ' + tags.slice(0, 12).join(' ')).toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || [];
  for (const w of words) if (w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)) out.add(w);
  for (const t of tags.slice(0, 8)) { const p = t.toLowerCase().trim(); if (p.includes(' ') && p.length < 30 && !/short/.test(p)) out.add(p); }
  return [...out].slice(0, 24);
}
const durB = d => d <= 15 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 120 ? 3 : 4;
const popB = n => clamp(Math.floor(Math.log10((n || 0) + 1)), 0, 9);
const ageB = ms => { if (!ms) return 'x'; const d = (Date.now() - ms) / 864e5; return d < 2 ? 0 : d < 7 ? 1 : d < 30 ? 2 : d < 180 ? 3 : 4; };
const likeB = (l, n) => { if (l == null || !n) return 'x'; const r = l / n; return r < .01 ? 0 : r < .02 ? 1 : r < .04 ? 2 : r < .08 ? 3 : 4; };
const srcType = v => v.srcType || (v.src === 'trending' ? 'tr' : 'q');

function init(S) {
  if (!S.m || !S.m.e) {
    S.m = { e: {}, s: {}, l: {} }; S.n = {};
    // migrate the old single-score profile into the engaged head
    for (const t in S.w || {}) { S.m.e['w:' + t] = clamp(S.w[t] * 0.3, -2, 2); S.n['w:' + t] = 2; }
    for (const c in S.ch || {}) { S.m.e['c:' + c] = clamp(S.ch[c] * 0.4, -2, 2); S.n['c:' + c] = 2; }
    for (const k in S.cats || {}) S.m.e['k:' + k] = clamp(S.cats[k] * 0.3, -1, 1);
  }
  S.n = S.n || {}; S.dq = S.dq || {}; S.sb = S.sb || {}; S.noSH = S.noSH || {}; S.chf = S.chf || {};
  S.w = S.w || {}; S.ch = S.ch || {}; S.cats = S.cats || {}; S.q = S.q || {}; S.seeds = S.seeds || [];
  S.upd = S.upd || 0;
  return S;
}

function features(v) {
  if (v._f) return v._f;
  v.t = v.t || terms(v);
  // content (topic words, channel) carries the signal; broad "meta" buckets get small inputs so they cannot drown it
  const tv = P.xw / Math.sqrt(v.t.length || 1), xm = P.xm;
  const f = [['b', 1]];
  for (const t of v.t) f.push(['w:' + t, tv]);
  if (v.cid) f.push(['c:' + v.cid, 1]);
  if (v.cat) f.push(['k:' + v.cat, xm]);
  if (v.al) f.push(['g:' + v.al, xm]);    // audio language, so skipping a language teaches the feed
  f.push(['s:' + srcType(v), xm], ['d:' + durB(v.dur || 30), xm], ['p:' + popB(v.views), xm],
    ['a:' + ageB(v.pub), xm], ['r:' + likeB(v.likes, v.views), xm]);
  return (v._f = f);
}

function predict(S, v) {
  const f = features(v), o = {};
  for (const h of HEADS) { let z = PRIOR[h]; const m = S.m[h]; for (const [k, x] of f) z += (m[k] || 0) * x; o[h] = sig(z); }
  // uncertainty: how little we know about this video's topics and channel
  let u = 0, c = 0;
  for (const [k] of f) if (k[0] === 'w' || k[0] === 'c') { u += 1 / Math.sqrt(1 + (S.n[k] || 0)); c++; }
  o.unc = c ? u / c : 1;
  o.value = VALUE.e * o.e + VALUE.l * o.l + VALUE.s * o.s;
  return o;
}

/* crowd signal: how strongly other viewers reacted (likes and comments per view, vs typical Shorts) */
function crowd(v) {
  if (v.likes == null || !v.views || v.views < 300) return 0;
  let r = Math.log(Math.max(v.likes, 1) / v.views / 0.03) / 1.1;
  if (v.comments != null) r += 0.3 * Math.log((v.comments + 1) / v.views / 0.001) / 1.5;
  return clamp(r, -1.5, 1.5);
}

/* recency: new uploads get a small lift, very old ones a small dip (the learned a: feature can override it) */
function recency(v) {
  if (!v.pub) return 0;
  const d = (Date.now() - v.pub) / 864e5;
  return d < 1 ? 1 : d < 3 ? 0.8 : d < 7 ? 0.6 : d < 30 ? 0.3 : d < 365 ? 0 : -0.3;
}

/* fast topic/channel affinity (running reward per term), complements the slower model */
function profile(S, v) {
  const tv = 1 / Math.sqrt(v.t.length + 1); let s = 0;
  for (const t of v.t) s += (S.w[t] || 0) * tv;
  return clamp(s + 0.4 * (S.ch[v.cid] || 0) + 0.2 * (S.cats[v.cat] || 0), -6, 6);
}

/* ----- session: short-term interest and fatigue ----- */
function newSession() { return { t: {}, c: {}, recent: [], skips: 0, n: 0 }; }
function sessionScore(sess, v) {
  const tv = 1 / Math.sqrt(v.t.length + 1); let s = 0;
  for (const t of v.t) s += (sess.t[t] || 0) * tv;
  s = clamp(s + 0.5 * (sess.c[v.cid] || 0), -3, 3);
  if (sess.boost && sess.boost.size && v.t.some(t => sess.boost.has(t))) s += P.steer;
  return s;
}
function jacc(a, b) { if (!a.length || !b.length) return 0; const B = new Set(b); let i = 0; for (const x of a) if (B.has(x)) i++; return i / (a.length + b.length - i); }
function fatigue(sess, v) {
  let f = 0;
  sess.recent.slice(-8).reverse().forEach((r, i) => {
    // interest-aware: repeating something you just enjoyed costs little, repeating what you skipped costs a lot
    const w = Math.pow(0.8, i) * (r.adv == null ? 0.7 : r.adv > 0.3 ? P.enjoyFat : r.adv < 0 ? 1 : 0.6);
    f += P.jac * w * jacc(v.t.slice(0, 10), r.t.slice(0, 10));
    if (r.cid === v.cid && i < 5) f += P.chFat * w;
    if (r.srcKey && r.srcKey === v.srcKey && i < 3) f += 0.35;
  });
  return f;
}
const bored = sess => sess.skips >= P.boredN;

/* ----- ranking: pick the next video from the candidate pool ----- */
function rank(S, pool, sess, rnd = Math.random) {
  if (!pool.length) return -1;
  const b = bored(sess), explore = rnd() < (b ? P.exPB : P.exP);
  const beta = b ? P.betaB : P.beta, gamma = P.gamma, phi = b ? P.phiB : P.phi;
  let best = -1, bs = -1e9;
  for (let i = 0; i < pool.length; i++) {
    const v = pool[i]; features(v);
    const p = predict(S, v);
    const fat = fatigue(sess, v);
    let s = explore
      ? 1.5 * p.unc + 0.3 * p.value - 0.5 * fat
      : p.value + P.kappa * profile(S, v) + P.crowd * crowd(v) + P.fresh * recency(v) + beta * p.unc + gamma * sessionScore(sess, v) - phi * fat;
    s += (rnd() - 0.5) * 0.15;                       // small tie-breaking noise
    if (!Number.isFinite(s)) s = -1e8;               // a broken score must never leave the feed with nothing to show
    v._p = p; v._s = s;
    if (s > bs) { bs = s; best = i; }
  }
  if (best < 0) best = 0;
  const v = pool[best]; v.explore = explore || b;
  v.why = explain(S, v);
  return best;
}
function explain(S, v) {
  const out = [];
  for (const [k, x] of features(v)) if (k[0] === 'w') { const c = ((S.m.e[k] || 0) + (S.m.l[k] || 0)) * x; if (c > 0.05) out.push([k.slice(2), c]); }
  out.sort((a, b) => b[1] - a[1]);
  return out.slice(0, 3).map(x => x[0]);
}

/* ----- learning from one view ----- */
function labels(S, v, o) {
  const d = Math.max(1, o.dur || v.dur || 30), wr = (o.played || 0) / d, b = durB(d);
  const hist = S.dq[b] || [];
  let q;
  const abs = clamp(wr / 0.8, 0, 1);
  if (hist.length >= 8) {   // where this watch ranks among your watches of similar-length videos (ties count half)
    let lt = 0, eq = 0; for (const x of hist) { if (x < wr - 0.02) lt++; else if (x <= wr + 0.02) eq++; }
    q = 0.5 * ((lt + 0.5 * eq + 0.5) / (hist.length + 1)) + 0.5 * abs;
  } else q = abs;
  if (!o.repeat) { hist.push(+wr.toFixed(3)); if (hist.length > 60) hist.shift(); S.dq[b] = hist; }
  const skip = o.nope || ((o.played || 0) < 3 && wr < 0.5) || (o.dwell || 9) < 1.2 ? 1 : 0;
  const complete = wr >= 0.95, loop = (o.loops || 0) >= 1;
  const love = o.nope ? 0 : o.liked ? 1 : loop ? 0.8 : complete ? 0.45 : 0;
  if (o.nope) q = 0; else if (skip) q = Math.min(q, 0.15);
  const adv = clamp((q - 0.5) * 2 + love * 1.5 - skip - (o.nope ? 4 : 0), -4, 4);
  return { q, skip, love, adv, wr };
}

function update(S, v, o, sess) {
  const L = labels(S, v, o);
  const weight = (o.repeat ? 0.3 : 1) * (o.nope ? 3 : 1);
  const f = features(v), y = { e: L.q, s: L.skip, l: L.love };
  for (const h of HEADS) {
    const m = S.m[h]; let z = PRIOR[h];
    for (const [k, x] of f) z += (m[k] || 0) * x;
    const g = (sig(z) - y[h]) * weight;
    for (const [k, x] of f) {
      const lr = P.lr / Math.sqrt(1 + Math.min(S.n[k] || 0, P.nCap) * 0.5);
      const l2 = k[0] === 'w' || k[0] === 'c' || k === 'b' ? 1e-4 : P.l2m;
      m[k] = clamp((m[k] || 0) * (1 - l2) - lr * g * x, -5, 5);
    }
  }
  for (const [k] of f) S.n[k] = (S.n[k] || 0) + (o.repeat ? 0.3 : 1);
  if (S.upd % 10 === 0) {
    if (P.nDecay < 1) { const d = Math.pow(P.nDecay, 10); for (const k in S.n) S.n[k] *= d; }
    if (P.wDecay > 0) { const d = Math.pow(1 - P.wDecay, 10); for (const h of HEADS) { const m = S.m[h]; for (const k in m) if (k !== 'b') m[k] *= d; } }
  }

  // retrieval profile: which topics/channels to go and search for
  const a = L.adv * (o.repeat ? 0.3 : 1), k = 1 / Math.sqrt(v.t.length + 1);
  for (const t in S.w) { S.w[t] *= 0.998; if (Math.abs(S.w[t]) < 0.02) delete S.w[t]; }
  for (const t of v.t) S.w[t] = clamp((S.w[t] || 0) + 0.3 * a * k * 1.4, -6, 6);
  if (v.cid) S.ch[v.cid] = clamp((S.ch[v.cid] || 0) * 0.99 + 0.25 * a, -6, 6);
  if (v.cat) S.cats[v.cat] = clamp((S.cats[v.cat] || 0) * 0.995 + 0.05 * a, -4, 4);
  if (v.srcKey) S.q[v.srcKey] = clamp((S.q[v.srcKey] || 0) + 0.1 * a, -3, 3);
  const w = Object.keys(S.w); if (w.length > 600) { w.sort((x, y) => Math.abs(S.w[x]) - Math.abs(S.w[y])); w.slice(0, w.length - 600).forEach(x => delete S.w[x]); }

  // which candidate source is paying off (Beta posterior, slowly forgetting)
  if (!o.repeat) {
    const st = srcType(v), sb = S.sb[st] || (S.sb[st] = { a: 1, b: 1 });
    const win = L.q >= 0.5 && !L.skip ? 1 : 0;
    sb.a = sb.a * 0.99 + win; sb.b = sb.b * 0.99 + (1 - win);
  }

  // session: fast-moving interest, fades within ~5 videos
  if (sess) {
    for (const t in sess.t) sess.t[t] *= P.sDecay;
    for (const c in sess.c) sess.c[c] *= P.sDecay;
    for (const t of v.t) sess.t[t] = (sess.t[t] || 0) + L.adv * k;
    if (v.cid) sess.c[v.cid] = (sess.c[v.cid] || 0) + L.adv * 0.6;
    sess.skips = L.skip ? sess.skips + 1 : 0;
    for (const r of sess.recent) if (r.id === v.id) r.adv = L.adv;
    sess.n++;
  }
  if (++S.upd % 50 === 0) prune(S);
  return L;
}
function note(sess, v) { sess.recent.push({ id: v.id, t: v.t || [], cid: v.cid, srcKey: v.srcKey }); if (sess.recent.length > 12) sess.recent.shift(); }

function prune(S) {
  for (const h of HEADS) {
    const m = S.m[h], keys = Object.keys(m);
    for (const k of keys) m[k] = Math.round(m[k] * 1e4) / 1e4;
    if (keys.length > MAXF) {
      keys.sort((a, b) => Math.abs(m[a]) * Math.log1p(S.n[a] || 0) - Math.abs(m[b]) * Math.log1p(S.n[b] || 0));
      for (const k of keys.slice(0, keys.length - MAXF)) delete m[k];
    }
  }
  const live = new Set(HEADS.flatMap(h => Object.keys(S.m[h])));
  for (const k in S.n) if (!live.has(k)) delete S.n[k]; else S.n[k] = Math.round(S.n[k] * 10) / 10;
}

/* copy topic/channel interest (from setup picks or a history import) into the model as a prior */
function seedFromProfile(S, scale = 0.3) {
  for (const t in S.w) if (S.w[t] > 0) { const k = 'w:' + t; S.m.e[k] = Math.max(S.m.e[k] || 0, clamp(S.w[t] * scale, -2, 2)); S.n[k] = Math.max(S.n[k] || 0, 2); }
  for (const c in S.ch) if (S.ch[c] > 0) { const k = 'c:' + c; S.m.e[k] = Math.max(S.m.e[k] || 0, clamp(S.ch[c] * scale, -2, 2)); S.n[k] = Math.max(S.n[k] || 0, 2); }
}

/* ----- context: which bigger interest a word belongs to ("java", "farm", "smp" -> "minecraft") -----
   Searching a bare word like "farm" finds farming videos; "minecraft farm" finds what you actually watch. */
function buildContext(S, docs) {
  const anchors = Object.entries(S.w).filter(([t, v]) => v > 1.5 && !t.includes(' ')).sort((a, b) => b[1] - a[1]).slice(0, 8).map(x => x[0]);
  if (!anchors.length) return;
  const n = {}, co = {};
  for (const ts of docs) {
    const set = new Set(ts);
    for (const t of set) {
      n[t] = (n[t] || 0) + 1;
      for (const a of anchors) if (a !== t && set.has(a)) { const c = co[t] || (co[t] = {}); c[a] = (c[a] || 0) + 1; }
    }
  }
  S.ctx = S.ctx || {};
  for (const t in co) {
    if ((n[t] || 0) < 3) continue;
    // the broader interest (seen in more videos) this word mostly appears with
    const best = Object.entries(co[t]).filter(([a]) => (n[a] || 0) > n[t] * 1.3).sort((x, y) => y[1] - x[1])[0];
    if (best && best[1] / n[t] >= 0.45) S.ctx[t] = best[0]; else delete S.ctx[t];
  }
}
/** Give a flat profile real contrast (old imports scaled everything close to the top). */
function sharpen(S) {
  const pos = Object.entries(S.w).filter(([, v]) => v > 0); if (!pos.length) return;
  const max = Math.max(...pos.map(x => x[1]));
  for (const [t, v] of pos) {
    S.w[t] = max * Math.pow(v / max, 3);
    const k = 'w:' + t;
    if ((S.n[k] || 0) <= 3 && S.m.e[k] > 0) S.m.e[k] = clamp(S.w[t] * 0.35, 0, 2);   // only seeded, not learned yet
  }
}

/* ----- explicit edits from the menu ----- */
function dropTopic(S, t) { S.w[t] = -3; S.m.e['w:' + t] = -3; S.m.l['w:' + t] = -2; S.m.s['w:' + t] = 2; S.n['w:' + t] = 20; }
function block(S, cid) { S.m.e['c:' + cid] = -5; S.m.s['c:' + cid] = 5; S.ch[cid] = -6; }

/* ----- candidate generation planner ----- */
function gamma(k, rnd) { // Marsaglia–Tsang, k>0
  if (k < 1) return gamma(k + 1, rnd) * Math.pow(rnd(), 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) { let x, v; do { const u1 = rnd() || 1e-9, u2 = rnd(); x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = rnd(); if (u < 1 - 0.0331 * x * x * x * x || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v; }
}
const betaS = (a, b, rnd) => { const x = gamma(a, rnd), y = gamma(b, rnd); return x / (x + y); };
function softPick(entries, temp, rnd) {
  if (!entries.length) return null;
  const top = entries.slice(0, 40), ex = top.map(([, v]) => Math.exp(Math.min(v, 5) / temp));
  let r = rnd() * ex.reduce((a, b) => a + b, 0);
  for (let i = 0; i < top.length; i++) { r -= ex[i]; if (r <= 0) return top[i][0]; }
  return top[0][0];
}
const COST = { q: 101, fresh: 101, x: 101, ch: 2, tr: 2, rc: 3, dc: 3 };
function plan(S, ctx, rnd = Math.random) {
  const quotaFrac = clamp((ctx.quotaUsed || 0) / 10000, 0, 1);
  const chans = Object.entries(S.ch).filter(([c, v]) => v > 0.4 && !(ctx.blocked || {})[c] && !(S.chf[c] > Date.now() - 4 * 36e5)).sort((a, b) => b[1] - a[1]);
  const opts = ctx.noSearch ? ['tr'] : ['q', 'fresh', 'x', 'tr']; if (chans.length) opts.push('ch'); if (chans.length && ctx.rc) opts.push('rc'); if (ctx.dc) opts.push('dc');
  let best = opts[0], bs = -1;
  for (const o of opts) {
    const sb = S.sb[o] || { a: 1, b: 1 };
    let s = betaS(sb.a + 1, sb.b + 1, rnd);
    if (COST[o] > 50) s /= 1 + 3 * quotaFrac * quotaFrac;          // save quota late in the day
    if (o === 'x') { if (ctx.bored) s = Math.max(s, 0.9); else if (rnd() < P.xFloor) s = 1; } // keep a floor of exploration
    if (o === 'tr') s *= P.trMul;
    if (o === 'ch') s *= P.chMul;
    if (o === 'rc') s *= P.rcMul;
    if (o === 'dc') s *= P.dcMul;
    if (s > bs) { bs = s; best = o; }
  }
  if (quotaFrac > 0.97) best = chans.length ? 'ch' : ctx.dc ? 'dc' : 'tr';
  if (best === 'dc') return { type: 'dc' };
  if (best === 'ch' || best === 'rc') { const c = softPick(chans, 1.5, rnd); return { type: best, cid: c }; }
  if (best === 'tr') { const cats = Object.entries(S.cats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]); return { type: 'tr', cat: cats.length && rnd() < 0.7 ? softPick(cats, 1, rnd) : '' }; }
  if (best === 'x') return { type: 'x', q: exploreQuery(S, ctx, rnd) };
  // searches are capped per day: often carry on with a search that paid off (its next page) instead of a new one
  if (best === 'q' && rnd() < 0.4) {
    const good = Object.entries(S.q || {}).filter(([k, v]) => v > 0.15 && /^(q|pop):/.test(k) && S.tok && S.tok[k]).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const k = softPick(good.map(([k, v]) => [k, v * 3]), 1, rnd);
    if (k) return { type: 'q', q: k.slice(k.indexOf(':') + 1), cont: k };
  }
  const ws = Object.entries(S.w).filter(([, v]) => v > 0.3).sort((a, b) => b[1] - a[1]);
  // temperature relative to your strongest interest: big profiles (e.g. from a history import) still favour the top
  const qt = ws.length ? clamp(ws[0][1] / P.qDiv, 0.8, P.temp) : P.temp;
  let q = softPick(ws, qt, rnd) || S.seeds[Math.floor(rnd() * S.seeds.length)] || 'funny';
  const cx = S.ctx && S.ctx[q];
  if (cx && !q.includes(cx)) q = cx + ' ' + q;                    // "farm" -> "minecraft farm"
  else if (rnd() < 0.25) { const b2 = softPick(ws, P.temp, rnd); if (b2 && b2 !== q && !q.includes(b2) && !b2.includes(q)) q += ' ' + b2; }
  return { type: best, q };
}
function exploreQuery(S, ctx, rnd) {
  const r = rnd();
  // adjacent topics: things that showed up in videos you liked but you have not been fed much yet
  const adj = Object.entries(S.w).filter(([t, v]) => v > 0.1 && v < 1.5 && (S.n['w:' + t] || 0) < 6).sort((a, b) => b[1] - a[1]);
  if (r < 0.5 && adj.length) return adj[Math.floor(rnd() * Math.min(adj.length, 15))][0];
  if (r < 0.75 && S.seeds.length) return S.seeds[Math.floor(rnd() * S.seeds.length)];
  const pool = (ctx.chips || []).filter(c => !((S.w[c] || 0) < -1));
  return pool[Math.floor(rnd() * pool.length)] || 'funny';
}

/* Keep the candidate pool fresh: Shorts that keep losing the ranking are dropped, so new fetches (which follow
   what you like now) take their place. Only while there is quota to spare. Call after each pick with the winner. */
function evict(pool, won, quotaFrac = 0) {
  for (const x of pool) x._lost = (x._lost || 0) + 1;
  if (quotaFrac > P.evQuota || pool.length <= 12 || !won || won._s == null) return 0;
  let n = 0;
  for (let i = pool.length - 1; i >= 0; i--) {
    const x = pool[i];
    if (x._lost > P.evLost && x._s != null && x._s < won._s - P.evGap && !x.keep) { pool.splice(i, 1); n++; }
  }
  return n;
}

const Algo = { P, betaS, evict, buildContext, sharpen, crowd, recency, terms, seedFromProfile, profile, init, features, predict, rank, update, labels, newSession, note, plan, dropTopic, block, durB, prune, bored };
export default Algo;
