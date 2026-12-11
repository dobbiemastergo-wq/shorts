// Small DOM helpers, icons and the toast.
export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const thumb = id => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
export const ytUrl = id => `https://www.youtube.com/shorts/${encodeURIComponent(id)}`;

const nf = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
export const compact = n => (n == null ? '' : nf.format(n));
export function ago(t) {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60); if (h < 24) return h + ' h ago';
  const d = Math.round(h / 24); if (d < 2) return 'yesterday'; if (d < 14) return d + ' days ago';
  if (d < 60) return Math.round(d / 7) + ' weeks ago'; if (d < 365) return Math.round(d / 30) + ' months ago';
  const y = Math.round(d / 365); return y === 1 ? '1 year ago' : y + ' years ago';
}
export const mins = s => { const m = Math.round(s / 60); return m < 60 ? m + ' min' : (m / 60).toFixed(1).replace('.0', '') + ' h'; };

const P = (d, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" ${extra}>${d}</svg>`;
export const ICON = {
  heart: P('<path d="M12 20.5s-7.6-4.7-9.6-9.4C1 7.8 3.1 4.5 6.6 4.5c2 0 3.4 1.1 4.4 2.5 1-1.4 2.4-2.5 4.4-2.5 3.5 0 5.6 3.3 4.2 6.6-2 4.7-9.6 9.4-9.6 9.4z"/>'),
  nope: P('<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>'),
  share: P('<path d="M14 4l7 7-7 7v-4c-6 0-9 2-11 6 1-6 4-10 11-11z"/>'),
  soundOn: P('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12"/>'),
  soundOff: P('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9.5l4 5M21 9.5l-4 5"/>'),
  menu: P('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  search: P('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
  close: P('<path d="M6 6l12 12M18 6L6 18"/>'),
  play: P('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>'),
  up: P('<path d="M6 14l6-6 6 6"/>'),
  down: P('<path d="M6 10l6 6 6-6"/>'),
  home: P('<path d="M4 11l8-6.5 8 6.5V20h-5.5v-5h-5v5H4z"/>'),
  clock: P('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  spark: P('<path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6-5.6-1.9 5.6-1.9z"/><path d="M19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>'),
  gear: P('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>'),
  yt: P('<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="M10 9.2v5.6l4.8-2.8z" fill="currentColor"/>'),
  user: P('<circle cx="12" cy="8.5" r="3.5"/><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5"/>'),
  steer: P('<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>'),
  trash: P('<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>'),
  back: P('<path d="M15 5l-7 7 7 7"/>'),
  comment: P('<path d="M4.5 5.5h15v10.5h-8l-4.5 3.5v-3.5h-2.5z"/>'),
  users: P('<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19c.8-3.3 3.2-5 6-5s5.2 1.7 6 5"/><path d="M15.5 5.6a3.2 3.2 0 010 5.8M17.5 14.4c1.8.6 3 2.2 3.5 4.6"/>'),
  dots: P('<circle cx="5.5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor"/>'),
  speed: P('<path d="M12 20a8 8 0 118-8"/><path d="M12 12l4.5-3"/>'),
  cc: P('<rect x="3" y="5.5" width="18" height="13" rx="3"/><path d="M10.5 10.2a2.3 2.3 0 100 3.6M17 10.2a2.3 2.3 0 100 3.6"/>'),
  link: P('<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>'),
  info: P('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/>'),
  block: P('<circle cx="12" cy="8.5" r="3.5"/><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5"/><path d="M15.5 15.5l5 5M20.5 15.5l-5 5"/>'),
  bookmark: P('<path d="M6.5 4h11v16l-5.5-4-5.5 4z"/>'),
  full: P('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  download: P('<path d="M12 4v11"/><path d="M7 10.5l5 5 5-5"/><path d="M5 20h14"/>'),
  volume: P('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 010 7"/>'),
  check: P('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
};

let toastT = 0;
/** Short message at the top. Optional action button, e.g. { label: 'Undo', run: fn }. */
export function toast(text, action) {
  const el = $('toast'), btn = el.querySelector('button');
  el.querySelector('span').textContent = text;
  btn.hidden = !action;
  btn.onclick = () => { el.classList.remove('on'); action && action.run(); };
  if (action) btn.textContent = action.label;
  el.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('on'), action ? 4500 : 2400);
}
export const isDesktop = () => matchMedia('(min-width: 900px)').matches;
