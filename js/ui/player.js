// Two YouTube players: one plays, the other quietly loads the next Short so a swipe switches instantly.
import { S } from '../core/store.js';

const VARS = { playsinline: 1, controls: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, mute: 1, autoplay: 1, fs: 0, disablekb: 1, origin: location.origin };
const P = [];             // YT.Player instances
const wraps = [];         // their wrapper elements
let active = 0, cuedId = null, on = {};
const warm = [false, false];   // hidden player is loading the next Short: pause it as soon as it starts
let played = 0, lastT = -1, loops = 0, trackT = 0;

function loadApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  return new Promise(res => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev && prev(); res(); };
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);
  });
}

/** handlers: { playing(), ended(), error(code) } */
export async function init(handlers) {
  on = handlers;
  await loadApi();
  await Promise.all(['pA', 'pB'].map((id, i) => new Promise(res => {
    wraps[i] = document.getElementById(id).parentElement;
    P[i] = new window.YT.Player(id, { width: '100%', height: '100%', playerVars: VARS,
      events: { onReady: res, onStateChange: e => onState(i, e), onError: e => onError(i, e) } });
  })));
  wraps[0].classList.add('on');
}

function onState(i, e) {
  if (e.data === 1 && S.set.cc && !ccOn[i]) captions(i, true);
  if (i !== active) {
    // the hidden player started the next Short: hold it at the start, already buffered
    if (e.data === 1 && warm[i]) { warm[i] = false; try { P[i].pauseVideo(); P[i].seekTo(0, true); } catch (err) { /* ignore */ } }
    return;
  }
  if (e.data === 1) on.playing && on.playing();
  if (e.data === 0) {
    if (S.set.autoNext) on.ended && on.ended();
    else { loops++; lastT = -1; P[i].seekTo(0); P[i].playVideo(); }
  }
}
function onError(i, e) {
  if (i === active) on.error && on.error(e.data);
  else cuedId = null;
}

function track() {
  clearInterval(trackT); played = 0; lastT = -1; loops = 0;
  trackT = setInterval(() => {
    let t;
    try { if (P[active].getPlayerState() !== 1) { lastT = -1; return; } t = P[active].getCurrentTime(); } catch (e) { return; }
    // count real seconds watched; ignore seeks and jumps
    if (lastT >= 0 && t >= lastT && t - lastT < 1.5 * (rateNow || 1)) played += t - lastT;
    lastT = t;
  }, 250);
}

export function play(id) {
  const other = 1 - active;
  if (cuedId === id) {
    try { P[active].pauseVideo(); P[active].mute(); } catch (e) { /* ignore */ }
    wraps[active].classList.remove('on');
    active = other; warm[active] = false;
    wraps[active].classList.add('on');
    P[active].playVideo();
  } else {
    ccOn[active] = false; P[active].loadVideoById({ videoId: id, suggestedQuality: quality() });
  }
  cuedId = null;
  setRate(base);
  sound();
  track();
}
/** Load the next Short in the hidden player. */
const quality = () => S.set.saver ? 'large' : 'hd1080';
export function cue(id) {
  if (!id || cuedId === id) return;
  const other = 1 - active;
  // data saver: only get the next Short ready, don't download it in advance
  if (S.set.saver) { try { warm[other] = false; P[other].cueVideoById({ videoId: id, suggestedQuality: quality() }); cuedId = id; } catch (e) { cuedId = null; } return; }
  // load (not just cue) so YouTube actually buffers it; the state handler pauses it right away
  try { P[other].mute(); warm[other] = true; ccOn[other] = false; P[other].loadVideoById({ videoId: id, suggestedQuality: quality() }); cuedId = id; } catch (e) { cuedId = null; warm[other] = false; }
}
export const cued = () => cuedId;
let canSound = false;   // set after the first touch/key on the page; unmuting earlier makes browsers pause the video
export function enableSound() { canSound = true; sound(); }
export function sound() {
  try {
    if (S.sound && canSound) { P[active].unMute(); P[active].setVolume(S.vol ?? 100); } else P[active].mute();
    P[1 - active].mute();
  } catch (e) { /* player not ready */ }
}
let rateNow = 1, base = 1;
/** Your chosen speed (holding for 2x returns to it). */
export function setBase(r) { base = r; setRate(r); }
export const baseRate = () => base;
export function setVolume(v) { S.vol = v; try { P[active].setVolume(v); } catch (e) { /* ignore */ } }
const ccOn = [false, false];
function captions(i, on) {
  try { if (on) { P[i].loadModule('captions'); P[i].setOption('captions', 'fontSize', 1); } else P[i].unloadModule('captions'); ccOn[i] = on; } catch (e) { /* not available */ }
}
/** Captions on or off (YouTube's own, when the video has them). */
export function setCaptions(on) { for (let i = 0; i < P.length; i++) captions(i, on); }
export function setRate(r) { rateNow = r; try { P[active].setPlaybackRate(r); } catch (e) { /* ignore */ } }
export const pause = () => { try { P[active].pauseVideo(); } catch (e) { /* ignore */ } };
export const resume = () => { try { P[active].playVideo(); } catch (e) { /* ignore */ } };
export const time = () => { try { return P[active].getCurrentTime() || 0; } catch (e) { return 0; } };
export const duration = () => { try { return P[active].getDuration() || 0; } catch (e) { return 0; } };
export const isPlaying = () => { try { return P[active].getPlayerState() === 1; } catch (e) { return false; } };
export function seek(t) { lastT = -1; try { P[active].seekTo(t, true); } catch (e) { /* ignore */ } }
export const watched = () => ({ played, loops });
export const stopTracking = () => clearInterval(trackT);
