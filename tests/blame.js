// Responsiveness to negative feedback (after Google's RecSys 2023 work): someone who loves a topic keeps skipping
// one creator in it. The creator should sink; the topic, and other creators in it, should not.
//   node tests/blame.js [path-to-algo.js]
const path = process.argv[2] || '../js/engine/algo.js';
const Algo = (await import(path.startsWith('/') ? path : new URL(path, import.meta.url).href)).default;

let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const words = ['farm', 'build', 'redstone', 'survival', 'hardcore', 'speedrun', 'mod', 'smp', 'house', 'tutorial'];
let n = 0;
const mk = (cid, topic = 'minecraft') => ({ id: 'v' + n++, cid, cat: '20', dur: 30, views: 2e5, likes: 8e3, pub: Date.now() - 5 * 864e5,
  title: `${topic} ${words[Math.floor(rnd() * 10)]} ${words[Math.floor(rnd() * 10)]}`, tags: [topic], srcType: 'q', srcKey: 'q:' + topic });
const S = Algo.init({ w: { minecraft: 3 }, ch: {}, cats: {}, q: {}, seeds: ['minecraft'] });
Algo.seedFromProfile(S, 0.35);
const sess = Algo.newSession();
const watch = v => { Algo.note(sess, v); return Algo.update(S, v, { played: 30, dur: 30, dwell: 30, loops: 0, liked: rnd() < 0.2 }, sess); };
const skip = v => { Algo.note(sess, v); return Algo.update(S, v, { played: 0.8, dur: 30, dwell: 0.8, loops: 0, liked: false }, sess); };
// history: 120 Minecraft Shorts from 12 creators watched to the end, some cooking skipped
for (let i = 0; i < 120; i++) watch(mk('UCmc' + (i % 12)));
for (let i = 0; i < 20; i++) skip(mk('UCcook' + (i % 3), 'cooking'));
const probe = () => {
  const other = mk('UCmcNewGuy'), hated = mk('UChated');
  return { minecraftRetrieval: +S.w.minecraft.toFixed(2), otherCreatorValue: +Algo.predict(S, other).value.toFixed(3), hatedCreatorValue: +Algo.predict(S, hated).value.toFixed(3), hatedChannel: +(S.ch.UChated || 0).toFixed(2) };
};
const before = probe();
let chBlame = 0;
for (let i = 0; i < 12; i++) { const L = skip(mk('UChated')); chBlame += L.chBlame || 0; }
const after = probe();
console.log('before', JSON.stringify(before));
console.log('after ', JSON.stringify(after));
console.log(`minecraft kept ${(100 * after.minecraftRetrieval / before.minecraftRetrieval).toFixed(0)}% of its pull; other creators' Minecraft value ${before.otherCreatorValue} -> ${after.otherCreatorValue}; hated creator ${before.hatedCreatorValue} -> ${after.hatedCreatorValue}; avg blame on the channel ${(chBlame / 12).toFixed(2)}`);
