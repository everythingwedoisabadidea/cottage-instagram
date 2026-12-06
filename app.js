/* =========================================================
   Mock Instagram (feed + profile only)
   - Public view:  https://your-site/
   - Admin editor: https://your-site/?edit   (sign in with the admin password)
   Saving goes through the Cloudflare function in /functions/api, which commits
   to the GitHub repository below. The GitHub token stays on Cloudflare.
   Uploaded photos are converted to WebP and stored in /images.
   ========================================================= */
'use strict';
(() => {
  /* ===== Your GitHub repository ===== */
  const REPO = { owner: 'everythingwedoisabadidea', repo: 'cottage-instagram', branch: 'main' };

  const RAW = `https://raw.githubusercontent.com/${REPO.owner}/${REPO.repo}/${REPO.branch}/`;
  const OLD_DRAFT_KEY = 'virtual-insta:v1';
  const EDIT = window.FORCE_EDIT === true || new URLSearchParams(location.search).has('edit') || location.hash === '#edit';

  let admin = false;
  let backend = 'unknown';  // 'ok' | 'not-configured' | 'missing'
  let preview = false;
  let state = null;
  let view = { page: 'feed', postId: null };
  const rt = { liked: {}, saved: {}, reposted: {}, expanded: {}, followed: false, video: {}, muted: true };
  const pending = {};   // image path -> data URL, not uploaded yet
  const uploaded = {};  // image path -> data URL, uploaded this session (shown until the site redeploys)
  let saveState = 'idle', saveError = '', saving = false, saveAgain = null;

  const app = document.getElementById('app');
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clone = o => JSON.parse(JSON.stringify(o));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const isEditing = () => EDIT && admin && !preview;

  const svgUri = s => 'data:image/svg+xml,' + encodeURIComponent(s);
  const DEFAULT_AVATAR = svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#dbdbdb"/><circle cx="50" cy="39" r="18" fill="#fff"/><path d="M13 101c2-21 17-34 37-34s35 13 37 34z" fill="#fff"/></svg>');
  const EMPTY_IMG = svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#e6e6e6"/><path d="M30 64l13-16 10 12 7-8 12 12z" fill="#c4c4c4"/><circle cx="62" cy="38" r="6" fill="#c4c4c4"/></svg>');

  const FALLBACK = {
    settings: { title: 'Instagram', theme: 'light' },
    profile: {
      username: 'my.account', name: 'Name', avatar: '', verified: false, private: false,
      category: '', bio: '', link: '', postsCount: '', followers: '0', following: '0',
      ownView: false, storyRing: true, highlights: []
    },
    posts: [],
    ads: []
  };

  /* ---------- Icons ---------- */
  const sv = d => `<svg class="ic" viewBox="0 0 24 24">${d}</svg>`;
  const HEART = 'M12 20.3s-7.6-4.6-9.4-9.3C1.3 7.6 3.6 4.2 7.1 4.2c2 0 3.6 1.1 4.9 2.9 1.3-1.8 2.9-2.9 4.9-2.9 3.5 0 5.8 3.4 4.5 6.8-1.8 4.7-9.4 9.3-9.4 9.3z';
  const I = {
    heart: sv(`<path d="${HEART}"/>`),
    comment: sv('<path d="M19.79 16.5A9 9 0 1 0 16.5 19.79L21 21z"/>'),
    repost: sv('<path d="M17 2.5l3 3-3 3"/><path d="M4 11.5v-1a5 5 0 0 1 5-5h11"/><path d="M7 21.5l-3-3 3-3"/><path d="M20 12.5v1a5 5 0 0 1-5 5H4"/>'),
    send: sv('<path d="M21.5 2.5 2.5 9.3l8.2 3.8 3.9 8.4z"/><path d="M21.5 2.5 10.7 13.1"/>'),
    bookmark: sv('<path d="M19 21l-7-6-7 6V3.8c0-.4.4-.8.8-.8h12.4c.4 0 .8.4.8.8z"/>'),
    home: sv('<path d="M3 10.2 12 3l9 7.2V21h-6.2v-6.4H9.2V21H3z"/>'),
    search: sv('<circle cx="10.5" cy="10.5" r="7"/><path d="M16 16l5 5"/>'),
    plus: sv('<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M12 8v8M8 12h8"/>'),
    reels: sv('<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M3 8.5h18M9 3l3 5.5M14.5 3l3 5.5"/><path d="M10 12v5.5l4.8-2.75z"/>'),
    more: sv('<circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="19" cy="12" r="1.2" fill="currentColor"/>'),
    back: sv('<path d="M15 4 7 12l8 8"/>'),
    chev: sv('<path d="M9 5l7 7-7 7"/>'),
    menu: sv('<path d="M3.5 6h17M3.5 12h17M3.5 18h17"/>'),
    grid: sv('<rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/>'),
    tag: sv('<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="12" cy="10" r="3"/><path d="M6.5 20.5c1-3 3-4.5 5.5-4.5s4.5 1.5 5.5 4.5"/>'),
    lock: sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
    link: sv('<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>'),
    multi: '<svg class="multi" viewBox="0 0 24 24"><path d="M7 3h11a3 3 0 0 1 3 3v11" fill="none" stroke="#fff" stroke-width="2"/><rect x="3" y="7" width="14" height="14" rx="2.5" fill="#fff"/></svg>',
    heartBig: `<svg viewBox="0 0 24 24"><path fill="#fff" d="${HEART}"/></svg>`,
    play: '<svg class="ic" viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/></svg>',
    muted: sv('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>'),
    sound: sv('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
    camera: sv('<rect x="3" y="6.5" width="18" height="13" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8.5 6.5 10 4h4l1.5 2.5"/>'),
    music: sv('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>')
  };
  const BADGE = '<svg class="badge" viewBox="0 0 24 24"><path fill="#0095f6" d="M12 1.5l2.6 2 3.3-.3.9 3.2 2.9 1.6-1.1 3.1 1.1 3.1-2.9 1.6-.9 3.2-3.3-.3-2.6 2-2.6-2-3.3.3-.9-3.2-2.9-1.6 1.1-3.1-1.1-3.1 2.9-1.6.9-3.2 3.3.3z"/><path d="m7.8 12.2 2.8 2.8 5.6-5.6" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /* ---------- Helpers ---------- */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rich = s => String(s ?? '').split(/([#@][\w가-힣.]+)/g)
    .map((part, i) => i % 2 ? `<span class="tag">${esc(part)}</span>` : esc(part)).join('');
  const trim1 = x => String(Math.floor(x * 10) / 10);
  function fmt(v) {
    const s = String(v ?? '').trim();
    if (s === '') return '';
    if (!/^\d+$/.test(s)) return esc(s);
    const n = Number(s);
    if (n >= 1e9) return trim1(n / 1e9) + 'B';
    if (n >= 1e6) return trim1(n / 1e6) + 'M';
    if (n >= 1e4) return trim1(n / 1e3) + 'K';
    return n.toLocaleString('en-US');
  }
  function bump(v, on) {
    if (!on) return v;
    const s = String(v ?? '').trim();
    return (s === '' || /^\d+$/.test(s)) ? String((Number(s) || 0) + 1) : s;
  }

  /* ---------- Dates ---------- */
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const toLocalISO = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const dateVal = p => { const t = Date.parse(p.date || ''); return isNaN(t) ? -Infinity : t; };
  function relTime(iso) {
    const t = Date.parse(iso || '');
    if (isNaN(t)) return '';
    const d = new Date(t), now = new Date(), diff = (now - d) / 1000;
    const pl = (n, u) => `${n} ${u}${n === 1 ? '' : 's'} ago`;
    if (diff >= 0 && diff < 60) return 'Just now';
    if (diff >= 0 && diff < 3600) return pl(Math.floor(diff / 60), 'minute');
    if (diff >= 0 && diff < 86400) return pl(Math.floor(diff / 3600), 'hour');
    if (diff >= 0 && diff < 7 * 86400) return pl(Math.floor(diff / 86400), 'day');
    const md = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
    return d.getFullYear() === now.getFullYear() ? md : `${md}, ${d.getFullYear()}`;
  }
  // Guess a date from older free-text times ("2 hours ago", "November 2", ...)
  function guessDate(text) {
    const s = String(text || '').trim().toLowerCase(), now = new Date();
    if (!s) return '';
    if (/just now|^now$|방금/.test(s)) return toLocalISO(now);
    const units = { minute: 6e4, min: 6e4, m: 6e4, '분': 6e4, hour: 36e5, hr: 36e5, h: 36e5, '시간': 36e5, day: 864e5, d: 864e5, '일': 864e5, week: 6048e5, w: 6048e5, '주': 6048e5 };
    let m = s.match(/^(\d+)\s*(minute|min|hour|hr|day|week|분|시간|일|주|m|h|d|w)s?\s*(ago|전)?$/);
    if (m && units[m[2]]) return toLocalISO(new Date(now - Number(m[1]) * units[m[2]]));
    m = s.match(/^(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일/);
    if (m) {
      const d = new Date(Number(m[1] || now.getFullYear()), Number(m[2]) - 1, Number(m[3]), 12);
      if (!m[1] && d > now) d.setFullYear(d.getFullYear() - 1);
      return toLocalISO(d);
    }
    const hasYear = /\d{4}/.test(s);
    const t = Date.parse(hasYear ? s : `${s}, ${now.getFullYear()}`);
    if (!isNaN(t)) {
      const d = new Date(t);
      if (!hasYear && d > now) d.setFullYear(d.getFullYear() - 1);
      return toLocalISO(d);
    }
    return '';
  }
  // Automatic post time from position: top is a few hours old, then the gaps keep growing
  // (≈9h, 1d, 2–3d, 6d, 2–3w, 1–2mo…), with a little per-post variation.
  function autoWhen(p) {
    const group = state.posts.filter(x => inFeed(x) === inFeed(p));
    const idx = Math.max(0, group.findIndex(x => x.id === p.id));
    const rnd = seeded('when|' + p.id);
    const hours = 9 * Math.pow(2.6, idx) * (0.8 + rnd() * 0.4);
    return relTime(toLocalISO(new Date(Date.now() - hours * 36e5)));
  }

  /* AUTOFILL-START */
  // Empty reaction fields get realistic numbers on save (typed "0" stays 0).
  // Tuned for an account around top NHL stars: big for team/official/verified accounts and posts naming stars.
  const STAR_WORDS = /hollander|rozanov|raiders|nhl|hockey|stanley cup|playoff|captain|hat trick|rookie/i;
  const BIG_ACCOUNT = /official|raiders|nhl|hockey|team|club|news|sports|arena/i;
  function seeded(seed) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
    return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const blank = v => String(v ?? '').trim() === '';
  function autoFill(p, profile) {
    if (p.ad) {
      ['likes', 'reposts', 'shares', 'commentCount', 'views'].forEach(k => { if (blank(p[k])) p[k] = '0'; });
      return;
    }
    const rnd = seeded(String(p.id) + '|' + (p.caption || '').length);
    const between = (lo, hi) => Math.round(lo * Math.pow(hi / lo, (rnd() + rnd()) / 2));
    const a = p.author.useProfile ? profile : p.author;
    const big = !p.ad && (a.verified || BIG_ACCOUNT.test(a.username || ''));
    const starPost = STAR_WORDS.test((p.caption || '') + ' ' + (a.username || ''));
    let likes;
    if (p.ad) likes = between(900, 18000);
    else if (big) likes = between(120000, 950000);
    else likes = between(2500, 60000) * (starPost ? between(2, 5) : 1);
    if (isReel(p)) likes = Math.round(likes * (1.2 + rnd()));
    if (blank(p.likes)) p.likes = String(likes);
    const L = Number(p.likes) || likes;
    if (blank(p.reposts)) p.reposts = String(Math.max(1, Math.round(L * (0.008 + rnd() * 0.022))));
    if (blank(p.shares)) p.shares = String(Math.max(1, Math.round(L * (0.02 + rnd() * 0.05))));
    if (isVideo(p) && blank(p.views)) p.views = String(Math.round(L * (isReel(p) ? 6 + rnd() * 12 : 4 + rnd() * 6)));
  }
  /* AUTOFILL-END */

  const shown = v => { const s = String(v ?? '').trim(); return s !== '' && s !== '0'; };
  const find = id => state.posts.find(p => p.id === id) || state.ads.find(p => p.id === id);
  const RATIO = { '4:5': '4/5', '1:1': '1/1', '1.91:1': '1.91/1', '3:4': '3/4', '9:16': '9/16' };
  const RATIO_OPTS = [['4:5', '4:5 portrait'], ['1:1', '1:1 square'], ['3:4', '3:4 portrait'], ['1.91:1', '1.91:1 landscape'], ['9:16', '9:16 vertical (Reels)']];
  /* ---------- Video (simulated with a photo) ---------- */
  const isVideo = p => p && p.type === 'video';
  const isReel = p => isVideo(p) && !!p.reel;
  // Reels stay out of the feed and posts grid unless "Also show in feed" is on
  const inFeed = p => !isReel(p) || p.showInFeed === true;
  function secs(d) {
    const parts = String(d ?? '').trim().split(':').map(Number);
    if (!parts.length || parts.some(isNaN)) return 15;
    return Math.max(1, parts.reduce((a, b) => a * 60 + b, 0));
  }
  const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const clampN = (v, lo, hi, dflt) => { const n = Number(v); return isNaN(n) ? dflt : Math.min(hi, Math.max(lo, n)); };

  /* ---------- Images ---------- */
  // Show not-yet-deployed uploads from memory
  const resolve = src => (src && (pending[src] || uploaded[src])) || src || '';
  const srcAttr = (src, fallback) => esc(resolve(src) || fallback);
  // One photo = { src, x, y, z } (x, y = visible position in %, z = zoom)
  function imgObj(e) {
    if (typeof e === 'string') return { src: e, x: 50, y: 50, z: 1 };
    e = e || {};
    return { src: e.src || '', x: clampN(e.x, 0, 100, 50), y: clampN(e.y, 0, 100, 50), z: clampN(e.z, 1, 4, 1) };
  }
  const cropStyle = o => `object-position:${o.x}% ${o.y}%;transform-origin:${o.x}% ${o.y}%;transform:scale(${o.z})`;
  const imgTag = (e, extra = '') => { const o = imgObj(e); return `<img src="${srcAttr(o.src, EMPTY_IMG)}" alt="" draggable="false" style="${cropStyle(o)}" ${extra}>`; };

  // If a new image isn't on the site yet (still deploying), load it from GitHub; otherwise show a placeholder
  document.addEventListener('error', e => {
    const el = e.target;
    if (!el || el.tagName !== 'IMG') return;
    const u = el.currentSrc || el.src || '';
    const i = u.indexOf('/images/');
    if (!el.dataset.raw && u.startsWith(location.origin) && i >= 0) { el.dataset.raw = '1'; el.src = RAW + u.slice(i + 1); return; }
    if (!el.dataset.broken) { el.dataset.broken = '1'; el.src = EMPTY_IMG; }
  }, true);

  const stamp = () => toLocalISO(new Date()).slice(0, 10).replace(/-/g, '');
  const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const fileToDataURL = f => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(f); });
  // Resize + convert to WebP (JPEG if the browser can't encode WebP). Returns the repo path, e.g. images/20261130-abc.webp
  async function toImageFile(fileOrDataUrl, max) {
    const src = typeof fileOrDataUrl === 'string' ? fileOrDataUrl : await fileToDataURL(fileOrDataUrl);
    const img = await loadImg(src);
    const w = img.naturalWidth || img.width, hgt = img.naturalHeight || img.height;
    const s = Math.min(1, max / Math.max(w, hgt));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(hgt * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let url = c.toDataURL('image/webp', 0.82), ext = 'webp';
    if (!url.startsWith('data:image/webp')) { url = c.toDataURL('image/jpeg', 0.85); ext = 'jpg'; }
    const path = `images/${stamp()}-${uid()}.${ext}`;
    pending[path] = url;
    return path;
  }
  const SIZE = { post: 1440, avatar: 400, highlight: 300, comment: 200 };

  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(kid));
    }
    return el;
  }
  function toast(msg, ms = 2400) {
    const t = h('div', { class: 'toast' }, msg);
    document.body.append(t);
    setTimeout(() => t.remove(), ms);
  }

  /* ---------- Data ---------- */
  function newPost() {
    return {
      id: uid(), author: { useProfile: true, username: '', avatar: '', verified: false },
      location: '', date: toLocalISO(new Date()), time: '', ratio: '4:5', images: [], caption: '',
      likes: '', commentCount: '', reposts: '', shares: '', comments: [],
      type: 'image', duration: '0:15', views: '', audio: '', reel: false, showInFeed: false
    };
  }
  function newAd() {
    return {
      ...newPost(), ad: true, after: 2, time: '', date: '',
      author: { useProfile: false, username: 'maplehouse.co', avatar: '', verified: false },
      cta: 'Learn more', ctaStyle: 'plain'
    };
  }
  function normalize(d) {
    d = d && typeof d === 'object' ? d : {};
    const out = {
      settings: { ...FALLBACK.settings, ...(d.settings || {}) },
      profile: { ...FALLBACK.profile, ...(d.profile || {}) },
      posts: Array.isArray(d.posts) ? d.posts : [],
      ads: Array.isArray(d.ads) ? d.ads : []
    };
    if (!Array.isArray(out.profile.highlights)) out.profile.highlights = [];
    const comments = c => Array.isArray(c) ? c.map(x => ({ id: uid(), ...x })) : [];
    out.posts = out.posts.map(p => {
      const base = newPost();
      return {
        ...base, ...p,
        date: p.date || guessDate(p.time),
        author: { ...base.author, ...(p.author || {}) },
        images: Array.isArray(p.images) ? p.images.map(imgObj) : [],
        comments: comments(p.comments)
      };
    });
    out.ads = out.ads.map(a => {
      const base = newAd();
      return {
        ...base, ...a, ad: true,
        author: { ...base.author, ...(a.author || {}), useProfile: false },
        images: Array.isArray(a.images) ? a.images.map(imgObj) : [],
        comments: comments(a.comments)
      };
    });
    return out;
  }
  // Visitors: newest data.json straight from GitHub (works whether or not the host has redeployed), else the site's copy
  async function fetchData() {
    for (const url of [RAW + 'data.json?t=' + Date.now(), 'data.json?t=' + Date.now()]) {
      try { const r = await fetch(url, { cache: 'no-store' }); if (r.ok) return await r.json(); } catch {}
    }
    return clone(FALLBACK);
  }

  /* ---------- Admin API (Cloudflare function at /api) ---------- */
  async function api(path, opts = {}) {
    const r = await fetch('/api/' + path, {
      cache: 'no-store', credentials: 'same-origin', ...opts,
      headers: opts.body ? { 'Content-Type': 'application/json' } : {}
    });
    let j = null; try { j = await r.json(); } catch {}
    if (!r.ok) { const e = new Error((j && j.error) || `Error ${r.status}`); e.status = r.status; e.data = j; throw e; }
    return j;
  }
  async function checkSession() {
    try {
      const s = await api('session');
      backend = s.configured ? 'ok' : 'not-configured';
      return !!s.admin;
    } catch { backend = 'missing'; return false; }
  }
  let baseSha = null;  // version of data.json this page loaded; saving is refused if the repo has a newer one
  async function fetchDataAdmin() {
    try {
      const r = await api('data');
      if (r && r.sha && r.data) { baseSha = r.sha; return r.data; }
      return r;
    } catch { return fetchData(); }
  }
  // Older inline photos (base64 inside data.json) are moved out to WebP files on the next save
  async function moveInlineImages() {
    const conv = async (v, max) => (typeof v === 'string' && v.startsWith('data:image/') && !v.startsWith('data:image/svg'))
      ? toImageFile(v, max) : v;
    const pr = state.profile;
    pr.avatar = await conv(pr.avatar, SIZE.avatar);
    for (const x of pr.highlights) x.image = await conv(x.image, SIZE.highlight);
    for (const p of [...state.posts, ...state.ads]) {
      p.author.avatar = await conv(p.author.avatar, SIZE.avatar);
      for (const im of p.images) im.src = await conv(im.src, SIZE.post);
      for (const c of p.comments) c.avatar = await conv(c.avatar, SIZE.comment);
    }
  }
  async function save(message = 'Update site') {
    if (!admin) return;
    if (saving) { saveAgain = message; return; }
    saving = true; setSave('saving');
    try {
      await moveInlineImages();
      [...state.posts, ...state.ads].forEach(p => autoFill(p, state.profile));
      const json = JSON.stringify(state, null, 2) + '\n';
      const paths = Object.keys(pending).filter(p => json.includes(p));
      const files = paths.map(p => ({ path: p, b64: pending[p].split(',')[1] }));
      files.push({ path: 'data.json', text: json });
      const res = await api('save', { method: 'POST', body: JSON.stringify({ message, files, baseSha }) });
      if (res && res.dataSha) baseSha = res.dataSha;
      paths.forEach(p => { uploaded[p] = pending[p]; delete pending[p]; });
      setSave('saved');
    } catch (e) {
      setSave('error', e.message || String(e));
      if (e.status === 401) { admin = false; toast('Your session ended. Sign in again, then tap Retry.', 4000); openLogin(); }
      if (e.status === 409) { setSave('stale', e.message); toast('Not saved: newer changes exist. Tap “Load latest” — this edit wasn’t applied.', 5000); }
    } finally {
      saving = false;
      if (saveAgain) { const m = saveAgain; saveAgain = null; save(m); }
    }
  }
  function setSave(s, err = '') { saveState = s; saveError = err; renderToolbar(); }
  function commit(message) { render(); save(message); }
  window.addEventListener('beforeunload', e => {
    if (saving || saveState === 'error') { e.preventDefault(); e.returnValue = ''; }
  });

  /* ---------- Rendering ---------- */
  function render() {
    document.documentElement.dataset.theme = state.settings.theme;
    $('meta[name=theme-color]')?.setAttribute('content', state.settings.theme === 'dark' ? '#000000' : '#ffffff');
    document.title = state.settings.title || 'Instagram';
    let html = '';
    if (view.page === 'profile') html = profilePage();
    else if (view.page === 'detail') html = detailPage();
    else if (view.page === 'reels') html = reelsPage();
    else html = feedPage();
    app.innerHTML = html + bottomNav();
    bindCarousels(app);
    observeVideos(app);
    document.body.classList.toggle('on-reels', view.page === 'reels');
    renderToolbar();
    if (view.page === 'reels' && view.postId) {
      requestAnimationFrame(() => $(`.reel[data-post="${view.postId}"]`, app)?.scrollIntoView({ block: 'start' }));
    }
    if (view.page === 'detail' && view.postId) {
      requestAnimationFrame(() => $(`[data-post="${view.postId}"]`, app)?.scrollIntoView({ block: 'start' }));
    }
  }
  function go(page) { view = { page, postId: null }; render(); window.scrollTo(0, 0); }


  // Ads are inserted after the Nth post
  function feedItems() {
    const posts = state.posts.filter(inFeed), ads = state.ads, out = [];
    const slot = a => Math.max(0, parseInt(a.after, 10) || 0);
    const at = n => ads.filter(a => slot(a) === n).forEach(a => out.push(a));
    at(0);
    posts.forEach((p, i) => { out.push(p); at(i + 1); });
    ads.filter(a => slot(a) > posts.length).forEach(a => out.push(a));
    return out;
  }

  function feedPage() {
    const items = feedItems();
    const posts = items.length ? items.map(postHTML).join('')
      : `<div class="empty">No posts yet.${isEditing() ? '<br>Tap “＋ New post” above to add one.' : ''}</div>`;
    return `<header class="topbar">
        <div class="logo">${esc(state.settings.title)}</div>
        <div class="top-icons"><span class="off">${I.heart}</span><span class="off">${I.send}</span></div>
      </header>
      <main>${posts}</main>`;
  }

  const author = p => p.author.useProfile
    ? { username: state.profile.username, avatar: state.profile.avatar, verified: state.profile.verified }
    : p.author;
  const profilePosts = () => state.posts.filter(p => p.author.useProfile);
  const gridPosts = () => profilePosts().filter(inFeed);

  function postHTML(p) {
    const a = author(p);
    const vid = isVideo(p);
    const imgs = vid ? [p.images[0] || imgObj(EMPTY_IMG)] : (p.images.length ? p.images : [imgObj(EMPTY_IMG)]);
    const liked = !!rt.liked[p.id], saved = !!rt.saved[p.id], rep = !!rt.reposted[p.id];
    const likes = bump(p.likes, liked), reposts = bump(p.reposts, rep);
    const cc = String(p.commentCount ?? '').trim() !== '' ? p.commentCount : String(p.comments.length);
    const cap = p.caption || '';
    const long = cap.length > 70 || cap.split('\n').length > 2;
    const clamp = long && !rt.expanded[p.id];
    const ratio = (vid && p.ratio === '9:16') ? '4/5' : (RATIO[p.ratio] || '4/5');
    const ring = p.author.useProfile && state.profile.storyRing ? 'ring' : '';
    const n = v => shown(v) ? `<span>${fmt(v)}</span>` : '';
    const when = !p.ad && (String(p.time || '').trim() || autoWhen(p));
    return `<article class="post" data-post="${p.id}">
      <header class="post-head">
        <button class="av-wrap ${ring}" data-act="author" data-id="${p.id}"><img class="av" src="${srcAttr(a.avatar, DEFAULT_AVATAR)}" alt=""></button>
        <div class="who">
          <button class="uname" data-act="author" data-id="${p.id}">${esc(a.username || 'username')}${a.verified ? BADGE : ''}</button>
          ${p.ad ? '<div class="loc">Sponsored</div>' : (isReel(p) && p.audio) ? `<div class="loc">♫ ${esc(p.audio)}</div>` : p.location ? `<div class="loc">${esc(p.location)}</div>` : ''}
        </div>
        ${isEditing() ? `<button class="edit-pill" data-act="edit-post" data-id="${p.id}">✎ Edit</button>` : `<span class="off">${I.more}</span>`}
      </header>
      <div class="media" data-act="media" data-id="${p.id}" style="aspect-ratio:${ratio}">
        <div class="track">${imgs.map(e => `<div class="slide">${imgTag(e)}</div>`).join('')}</div>
        ${vid ? videoOverlay(p) : ''}
        ${imgs.length > 1 ? `<div class="count">1/${imgs.length}</div>
          <button class="nav prev hide" data-act="slide" data-dir="-1">‹</button>
          <button class="nav next" data-act="slide" data-dir="1">›</button>` : ''}
        <div class="heart-pop">${I.heartBig}</div>
      </div>
      ${p.ad && String(p.cta || '').trim() ? `<div class="cta ${p.ctaStyle === 'blue' ? 'blue' : ''}"><span>${esc(p.cta)}</span>${I.chev}</div>` : ''}
      ${imgs.length > 1 ? `<div class="dots">${imgs.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
      <div class="actions">
        <button class="act ${liked ? 'liked' : ''}" data-act="like" data-id="${p.id}">${I.heart}${n(likes)}</button>
        <button class="act" data-act="comments" data-id="${p.id}">${I.comment}${n(cc)}</button>
        <button class="act ${rep ? 'reposted' : ''}" data-act="repost" data-id="${p.id}">${I.repost}${n(reposts)}</button>
        <span class="act off">${I.send}${n(p.shares)}</span>
        <button class="act right ${saved ? 'saved' : ''}" data-act="save" data-id="${p.id}">${I.bookmark}</button>
      </div>
      ${vid && shown(p.views) ? `<div class="views">${fmt(p.views)} views</div>` : ''}
      ${cap ? `<div class="caption ${clamp ? 'clamp' : ''}"><b data-act="author" data-id="${p.id}">${esc(a.username)}</b> ${rich(cap)}</div>
        ${clamp ? `<button class="more-btn" data-act="expand" data-id="${p.id}">more</button>` : ''}` : ''}
      ${shown(cc) ? `<button class="vc" data-act="comments" data-id="${p.id}">${String(cc).trim() === '1' ? 'View 1 comment' : `View all ${fmt(cc)} comments`}</button>` : ''}
      ${when ? `<div class="ptime">${esc(when)}</div>` : ''}
    </article>`;
  }

  function videoOverlay(p, reel = false) {
    const d = secs(p.duration), st = rt.video[p.id] || { t: 0 };
    return `<div class="vid ${reel ? 'reel-v' : ''}" data-vid="${p.id}" data-dur="${d}">
      ${!reel && isReel(p) ? `<span class="v-reel">${I.reels}</span>` : ''}
      ${reel ? '' : `<span class="v-time">${clock(Math.max(0, d - st.t))}</span>`}
      <span class="v-play">${I.play}</span>
      <button class="v-mute" data-act="mute">${rt.muted ? I.muted : I.sound}</button>
      <div class="v-bar"><i style="width:${st.t / d * 100}%"></i></div>
    </div>`;
  }

  /* ---------- Reels ---------- */
  const reelsList = () => (view.reelSrc === 'profile' ? profilePosts() : state.posts).filter(isReel);
  function reelsPage() {
    const list = reelsList();
    const head = `<div class="reels-head"><b>Reels</b><span>${I.camera}</span></div>`;
    if (!list.length) return head + `<div class="reels"><div class="reels-empty">
        <div class="re-ic">${I.reels}</div>
        <b>No reels yet</b>
        <p>${isEditing() ? 'Create a post, set Media type to “Video”, and turn on “Show in Reels”.' : 'Reels will show up here.'}</p>
        <button class="re-btn" data-act="go-feed">Back to feed</button>
      </div></div>`;
    return head + `<div class="reels">${list.map(reelHTML).join('')}</div>`;
  }
  function reelHTML(p) {
    const a = author(p);
    const liked = !!rt.liked[p.id], rep = !!rt.reposted[p.id];
    const likes = bump(p.likes, liked), reposts = bump(p.reposts, rep);
    const cc = String(p.commentCount ?? '').trim() !== '' ? p.commentCount : String(p.comments.length);
    const n = v => shown(v) ? `<span>${fmt(v)}</span>` : '';
    const mine = p.author.useProfile;
    return `<section class="reel" data-post="${p.id}">
      <div class="reel-media" data-act="media" data-id="${p.id}">${imgTag(p.images[0] || EMPTY_IMG)}</div>
      <div class="heart-pop">${I.heartBig}</div>
      ${videoOverlay(p, true)}
      ${isEditing() ? `<button class="edit-pill reel-edit" data-act="edit-post" data-id="${p.id}">✎ Edit</button>` : ''}
      <div class="reel-side">
        <button class="act ${liked ? 'liked' : ''}" data-act="like" data-id="${p.id}">${I.heart}${n(likes)}</button>
        <button class="act" data-act="comments" data-id="${p.id}">${I.comment}${n(cc)}</button>
        <button class="act ${rep ? 'reposted' : ''}" data-act="repost" data-id="${p.id}">${I.repost}${n(reposts)}</button>
        <span class="act off">${I.send}${n(p.shares)}</span>
        <span class="act off">${I.more}</span>
        <img class="reel-thumb" src="${srcAttr(a.avatar, DEFAULT_AVATAR)}" alt="">
      </div>
      <div class="reel-info">
        <div class="reel-user">
          <button class="av-wrap" data-act="author" data-id="${p.id}"><img class="av" src="${srcAttr(a.avatar, DEFAULT_AVATAR)}" alt=""></button>
          <button class="uname" data-act="author" data-id="${p.id}">${esc(a.username || 'username')}${a.verified ? BADGE : ''}</button>
          ${mine ? `<button class="reel-follow" data-act="follow-reel">${rt.followed ? 'Following' : 'Follow'}</button>` : `<span class="reel-follow off">Follow</span>`}
        </div>
        ${p.caption ? `<div class="reel-cap ${rt.expanded[p.id] ? 'open' : ''}" data-act="expand" data-id="${p.id}">${rich(p.caption)}</div>` : ''}
        <div class="reel-audio">${I.music}<span>${esc(p.audio || 'Original audio')} · ${esc(a.username || '')}</span></div>
      </div>
    </section>`;
  }

  function profilePage() {
    const pr = state.profile, posts = gridPosts(), reels = profilePosts().filter(isReel);
    const followers = bump(pr.followers, rt.followed);
    const count = shown(pr.postsCount) || String(pr.postsCount).trim() === '0' ? pr.postsCount : String(posts.length);
    const btns = pr.ownView
      ? `<span class="btn off">Edit profile</span><span class="btn off">Share profile</span>`
      : `<button class="btn ${rt.followed ? '' : 'primary'}" data-act="follow">${rt.followed ? 'Following' : 'Follow'}</button><span class="btn off">Message</span>`;
    const hl = pr.highlights.length ? `<div class="hl">${pr.highlights.map(x =>
      `<div class="hl-i"><div class="hl-c"><img src="${srcAttr(x.image, EMPTY_IMG)}" alt=""></div><span>${esc(x.title)}</span></div>`).join('')}</div>` : '';
    const tab = view.tab === 'reels' ? 'reels' : 'grid';
    const grid = tab === 'reels'
      ? (reels.length
        ? `<div class="grid reels-grid">${reels.map(p => `<button class="cell" data-act="open-reel" data-id="${p.id}">
            ${imgTag(p.images[0] || EMPTY_IMG, 'loading="lazy"')}<span class="cell-views">${I.play}${fmt(p.views) || '0'}</span></button>`).join('')}</div>`
        : `<div class="empty">No reels yet</div>`)
      : (posts.length
        ? `<div class="grid">${posts.map(p => `<button class="cell" data-act="open-post" data-id="${p.id}">
            ${imgTag(p.images[0] || EMPTY_IMG, 'loading="lazy"')}${isVideo(p) ? `<span class="reel-ic">${isReel(p) ? I.reels : I.play}</span>` : p.images.length > 1 ? I.multi : ''}</button>`).join('')}</div>`
        : `<div class="empty">No posts yet</div>`);
    return `<header class="topbar">
        <div class="ptitle">${pr.private ? I.lock : ''}${esc(pr.username)}${pr.verified ? BADGE : ''}</div>
        <div class="top-icons"><span class="off">${I.plus}</span><span class="off">${I.menu}</span></div>
      </header>
      <section class="phead">
        ${isEditing() ? `<div class="prof-edit"><button class="edit-pill" data-act="edit-profile">✎ Edit profile</button></div>` : ''}
        <div class="prow">
          <div class="pav ${pr.storyRing ? 'ring' : ''}"><img src="${srcAttr(pr.avatar, DEFAULT_AVATAR)}" alt=""></div>
          <div class="pinfo">
            <div class="pname">${esc(pr.name)}</div>
            <div class="stats">
              <div><b>${fmt(count) || '0'}</b><span>posts</span></div>
              <div><b>${fmt(followers) || '0'}</b><span>followers</span></div>
              <div><b>${fmt(pr.following) || '0'}</b><span>following</span></div>
            </div>
          </div>
        </div>
        <div class="pbio">${pr.category ? `<div class="cat">${esc(pr.category)}</div>` : ''}${rich(pr.bio)}${pr.link ? `<div class="plink">${I.link}${esc(pr.link)}</div>` : ''}</div>
        <div class="pbtns">${btns}</div>
        ${hl}
      </section>
      <div class="ptabs"><button class="${tab === 'grid' ? 'on' : ''}" data-act="tab" data-tab="grid">${I.grid}</button><button class="${tab === 'reels' ? 'on' : ''}" data-act="tab" data-tab="reels">${I.reels}</button><span class="off">${I.tag}</span></div>
      ${grid}`;
  }

  function detailPage() {
    return `<header class="topbar">
        <button data-act="back">${I.back}</button>
        <div class="tb-title"><small>${esc(state.profile.username)}</small><b>Posts</b></div>
        <span style="width:24px"></span>
      </header>
      <main>${gridPosts().map(postHTML).join('')}</main>`;
  }

  function bottomNav() {
    const pg = view.page;
    return `<nav class="bnav">
      <button class="${pg === 'feed' ? 'on' : ''}" data-act="go-feed">${I.home}</button>
      <span class="off">${I.search}</span>
      ${isEditing() ? `<button data-act="new-post">${I.plus}</button>` : `<span class="off">${I.plus}</span>`}
      <button class="${pg === 'reels' ? 'on' : ''}" data-act="go-reels">${I.reels}</button>
      <button class="${pg === 'profile' || pg === 'detail' ? 'on' : ''}" data-act="go-profile"><img class="navav" src="${srcAttr(state.profile.avatar, DEFAULT_AVATAR)}" alt=""></button>
    </nav>`;
  }

  /* ---------- Carousel ---------- */
  function bindCarousels(root) {
    $$('.track', root).forEach(tr => {
      if (tr._bound) return;
      tr._bound = true;
      tr.addEventListener('scroll', () => syncSlide(tr), { passive: true });
    });
  }
  function syncSlide(tr) {
    const media = tr.closest('.media'), art = tr.closest('.post');
    const n = tr.children.length;
    const i = Math.max(0, Math.min(n - 1, Math.round(tr.scrollLeft / (tr.clientWidth || 1))));
    const c = $('.count', media); if (c) c.textContent = `${i + 1}/${n}`;
    $$('.dots i', art).forEach((d, k) => d.classList.toggle('on', k === i));
    $('.nav.prev', media)?.classList.toggle('hide', i === 0);
    $('.nav.next', media)?.classList.toggle('hide', i === n - 1);
  }
  function refreshPost(id) {
    $$(`[data-post="${id}"]`, app).forEach(art => {
      const sl = $('.track', art)?.scrollLeft || 0;
      const tmp = document.createElement('div');
      tmp.innerHTML = art.classList.contains('reel') ? reelHTML(find(id)) : postHTML(find(id));
      const fresh = tmp.firstElementChild;
      art.replaceWith(fresh);
      bindCarousels(fresh);
      observeVideos(fresh);
      const tr = $('.track', fresh);
      if (tr) { tr.scrollLeft = sl; syncSlide(tr); }
    });
  }
  // Simulated playback: one ticker advances every visible, unpaused video
  const vidObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver(es => es.forEach(e => { e.target._vis = e.intersectionRatio >= 0.6; }), { threshold: [0, 0.6, 1] })
    : null;
  function observeVideos(root) {
    $$('[data-vid]', root).forEach(el => { if (vidObserver) vidObserver.observe(el); else el._vis = true; });
    updateVideos(false);
  }
  function updateVideos(advance) {
    $$('[data-vid]', app).forEach(el => {
      const id = el.dataset.vid, dur = Number(el.dataset.dur) || 15;
      const st = rt.video[id] || (rt.video[id] = { t: 0, paused: false });
      const playing = !!el._vis && !st.paused && !document.hidden;
      if (advance && playing) st.t = (st.t + 0.25) % dur;
      el.classList.toggle('paused', !!st.paused);
      const bar = $('.v-bar i', el); if (bar) bar.style.width = (st.t / dur * 100) + '%';
      const tm = $('.v-time', el); if (tm) tm.textContent = clock(Math.max(0, dur - st.t));
    });
  }
  setInterval(() => updateVideos(true), 250);

  let lastTap = { id: null, t: 0 }, tapTimer = null;
  function mediaTap(id) {
    const now = Date.now();
    if (lastTap.id === id && now - lastTap.t < 320) {
      clearTimeout(tapTimer);
      lastTap = { id: null, t: 0 };
      if (!rt.liked[id]) { rt.liked[id] = true; refreshPost(id); }
      $$(`[data-post="${id}"] .heart-pop`, app).forEach(el => {
        el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
      });
    } else {
      lastTap = { id, t: now };
      if (isVideo(find(id))) {
        clearTimeout(tapTimer);
        tapTimer = setTimeout(() => {
          const st = rt.video[id] || (rt.video[id] = { t: 0, paused: false });
          st.paused = !st.paused; updateVideos(false);
        }, 330);
      }
    }
  }

  /* ---------- Clicks ---------- */
  app.addEventListener('click', e => {
    const t = e.target.closest('[data-act]');
    if (!t || !app.contains(t)) return;
    const id = t.dataset.id;
    switch (t.dataset.act) {
      case 'go-feed': go('feed'); break;
      case 'go-profile': go('profile'); break;
      case 'go-reels': view = { page: 'reels', reelSrc: 'all' }; render(); window.scrollTo(0, 0); break;
      case 'open-reel': view = { page: 'reels', reelSrc: 'profile', postId: id }; render(); window.scrollTo(0, 0); break;
      case 'tab': view.tab = t.dataset.tab; render(); break;
      case 'mute':
        rt.muted = !rt.muted;
        $$('.v-mute', app).forEach(b => { b.innerHTML = rt.muted ? I.muted : I.sound; });
        break;
      case 'follow-reel': rt.followed = !rt.followed; $$('.reel-follow[data-act]', app).forEach(b => { b.textContent = rt.followed ? 'Following' : 'Follow'; }); break;
      case 'back': view = { page: 'profile', postId: null, tab: view.tab }; render(); window.scrollTo(0, 0); break;
      case 'author': if (find(id)?.author.useProfile) go('profile'); break;
      case 'like': rt.liked[id] = !rt.liked[id]; refreshPost(id); break;
      case 'save': rt.saved[id] = !rt.saved[id]; refreshPost(id); break;
      case 'repost': rt.reposted[id] = !rt.reposted[id]; refreshPost(id); break;
      case 'expand': rt.expanded[id] = !(rt.expanded[id] && t.classList.contains('reel-cap')); refreshPost(id); break;
      case 'comments': openComments(id); break;
      case 'media': mediaTap(id); break;
      case 'slide': {
        const tr = $('.track', t.closest('.media'));
        tr.scrollBy({ left: Number(t.dataset.dir) * tr.clientWidth, behavior: 'smooth' });
        break;
      }
      case 'open-post': view = { page: 'detail', postId: id }; render(); break;
      case 'follow': rt.followed = !rt.followed; render(); break;
      case 'edit-post': if (isEditing()) (find(id)?.ad ? openAdEditor(id) : openPostEditor(id)); break;
      case 'new-post': if (isEditing()) openPostEditor(null); break;
      case 'edit-profile': if (isEditing()) openProfileEditor(); break;
    }
  });

  /* ---------- Overlays ---------- */
  function openOverlay(el) { document.body.append(el); document.body.classList.add('noscroll'); return el; }
  function closeOverlay(el) { el.remove(); if (!$('.overlay')) document.body.classList.remove('noscroll'); }

  function openComments(id) {
    const p = find(id), a = author(p);
    const list = p.comments.length ? p.comments.map(c => `<div class="cm">
        <img class="av" src="${srcAttr(c.avatar, DEFAULT_AVATAR)}" alt="">
        <div class="cm-b">
          <div class="cm-h"><b>${esc(c.username || 'user')}</b>${c.verified ? BADGE : ''}<span>${esc(c.time || '')}</span></div>
          <div class="cm-t">${rich(c.text)}</div>
          <div class="cm-r">Reply</div>
        </div>
        <button class="cm-l" data-cl="${esc(c.likes)}">${I.heart}<span>${fmt(c.likes)}</span></button>
      </div>`).join('') : '<div class="empty">No comments yet.</div>';
    const el = h('div', { class: 'overlay' });
    el.innerHTML = `<div class="sheet"><div class="grab"></div><div class="sheet-t">Comments</div>
      <div class="clist">${list}</div>
      <div class="cin"><img class="av" src="${srcAttr(state.profile.avatar, DEFAULT_AVATAR)}" alt="">
      <input placeholder="Add a comment for ${esc(a.username)}..." disabled></div></div>`;
    el.addEventListener('click', e => {
      if (e.target === el) return closeOverlay(el);
      const b = e.target.closest('.cm-l');
      if (b) {
        const on = b.classList.toggle('liked');
        $('span', b).innerHTML = shown(bump(b.dataset.cl, on)) ? fmt(bump(b.dataset.cl, on)) : '';
      }
    });
    openOverlay(el);
  }

  /* ---------- Editor building blocks ---------- */
  function modal(title, body, onSave) {
    const el = h('div', { class: 'overlay ed' });
    el.append(h('div', { class: 'mpanel' },
      h('div', { class: 'mhead' },
        h('button', { type: 'button', class: 'mh-btn', onclick: () => closeOverlay(el) }, 'Cancel'),
        h('b', {}, title),
        h('button', { type: 'button', class: 'mh-btn save', onclick: () => { if (onSave() !== false) closeOverlay(el); } }, 'Save')),
      h('div', { class: 'mbody' }, body)));
    return openOverlay(el);
  }
  const sec = (title, ...kids) => h('section', { class: 'esec' }, h('h4', {}, title), ...kids);
  const field = (label, input, hint) => h('label', { class: 'f' }, h('span', { class: 'fl' }, label), input, hint && h('small', {}, hint));
  const text = (o, k, ph = '') => h('input', { type: 'text', value: o[k] ?? '', placeholder: ph, oninput: e => { o[k] = e.target.value; } });
  function area(o, k, ph = '', rows = 4) { const t = h('textarea', { placeholder: ph, rows, oninput: e => { o[k] = e.target.value; } }); t.value = o[k] || ''; return t; }
  function check(o, k, label, after) {
    const i = h('input', { type: 'checkbox', onchange: e => { o[k] = e.target.checked; after && after(); } });
    i.checked = !!o[k];
    return h('label', { class: 'chk' }, i, label);
  }
  function select(o, k, opts, after) {
    const s = h('select', { onchange: e => { o[k] = e.target.value; after && after(); } }, opts.map(([v, l]) => h('option', { value: v }, l)));
    s.value = o[k];
    return s;
  }
  const btn = (label, fn, cls = '') => h('button', { type: 'button', class: 'sbtn ' + cls, onclick: fn }, label);
  function confirmBtn(label, fn) {
    const b = btn(label, () => {
      if (b.classList.contains('armed')) return fn();
      b.classList.add('armed'); b.textContent = 'Tap again to confirm';
      setTimeout(() => { b.classList.remove('armed'); b.textContent = label; }, 3000);
    }, 'danger');
    return b;
  }
  function move(arr, i, dir) { const j = i + dir; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; }

  // Single image (avatar etc.): upload or link
  function imgInput(o, k, { round = false, compact = false, max = SIZE.avatar } = {}) {
    const fallback = round ? DEFAULT_AVATAR : EMPTY_IMG;
    const prev = h('img', { class: 'ipv' + (round ? ' round' : ''), src: resolve(o[k]) || fallback, title: 'Tap to choose a file' });
    const file = h('input', {
      type: 'file', accept: 'image/*', hidden: true, onchange: async e => {
        const f = e.target.files[0]; if (!f) return;
        try { o[k] = await toImageFile(f, max); prev.src = resolve(o[k]); url.value = ''; } catch { toast('Couldn’t read that image.'); }
        e.target.value = '';
      }
    });
    const isUrl = v => v && !String(v).startsWith('data:') && !String(v).startsWith('images/');
    const url = h('input', {
      type: 'text', placeholder: 'Image URL (leave empty for default)',
      value: isUrl(o[k]) ? o[k] : '',
      oninput: e => { o[k] = e.target.value.trim(); prev.src = resolve(o[k]) || fallback; }
    });
    prev.addEventListener('click', () => file.click());
    return h('div', { class: 'imgin' + (compact ? ' compact' : '') }, prev,
      h('div', { class: 'imgin-r' }, url,
        h('div', { class: 'row', style: 'margin:0' }, btn('Upload', () => file.click()),
          btn('Remove', () => { o[k] = ''; url.value = ''; prev.src = fallback; })), file));
  }

  // Post photos (crop window opens right after adding)
  function imagesEditor(d) {
    const list = h('div', { class: 'thumbs' });
    const draw = () => {
      list.innerHTML = '';
      if (!d.images.length) list.append(h('div', { class: 'note' }, 'No photos yet. Add some below.'));
      d.images.forEach((e, i) => {
        const fr = h('div', { class: 'tframe', style: `aspect-ratio:${RATIO[d.ratio] || '4/5'}`, title: 'Tap to adjust' });
        fr.innerHTML = imgTag(e);
        fr.addEventListener('click', async () => { await cropImage(e, d.ratio); draw(); });
        list.append(h('div', { class: 'thumb' }, fr, h('span', { class: 'tn' }, String(i + 1)),
          h('div', { class: 'tbs' },
            btn('◀', () => { move(d.images, i, -1); draw(); }),
            btn('✂', async () => { await cropImage(e, d.ratio); draw(); }),
            btn('✕', () => { d.images.splice(i, 1); draw(); }, 'danger'),
            btn('▶', () => { move(d.images, i, 1); draw(); }))));
      });
    };
    const addAndCrop = async objs => {
      d.images.push(...objs); draw();
      for (const o of objs) { await cropImage(o, d.ratio); draw(); }
    };
    const file = h('input', {
      type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async e => {
        const objs = [];
        for (const f of [...e.target.files]) {
          try { objs.push(imgObj(await toImageFile(f, SIZE.post))); } catch { toast('Couldn’t read: ' + f.name); }
        }
        e.target.value = '';
        addAndCrop(objs);
      }
    });
    const url = h('input', { type: 'text', placeholder: 'Paste an image URL' });
    draw();
    imagesEditor.redraw = draw;
    return h('div', {}, list,
      h('p', { class: 'note' }, 'Tap a photo or ✂ to change which part is shown. Uploads are converted to WebP automatically.'),
      h('div', { class: 'row' }, btn('＋ Upload photos (multiple OK)', () => file.click()), file),
      h('div', { class: 'row' }, url, btn('Add from URL', () => {
        const v = url.value.trim(); if (v) { url.value = ''; addAndCrop([imgObj(v)]); }
      })));
  }

  // Crop window: drag to move, slider / wheel / pinch to zoom
  function cropImage(o, ratioKey) {
    return new Promise(resolveDone => {
      const ar = RATIO[ratioKey] || '4/5';
      const [rw, rh] = ar.split('/').map(Number);
      const st = { x: o.x, y: o.y, z: o.z };
      const img = h('img', { src: resolve(o.src) || EMPTY_IMG, draggable: 'false', alt: '' });
      const frame = h('div', { class: 'crop-frame', style: `aspect-ratio:${ar};width:min(100%, calc(58vh * ${rw / rh}))` },
        img, h('div', { class: 'crop-grid' }));
      const zoom = h('input', { type: 'range', min: '1', max: '4', step: '0.01', class: 'crop-zoom',
        oninput: e => { st.z = Number(e.target.value); apply(); } });
      const apply = () => { img.setAttribute('style', cropStyle(st)); zoom.value = String(st.z); };
      apply();

      const pts = new Map(); let pinch = null;
      const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
      frame.addEventListener('pointerdown', e => {
        e.preventDefault(); frame.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 2) pinch = { d: dist(), z: st.z };
      });
      frame.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId)) return;
        const prev = pts.get(e.pointerId), cur = { x: e.clientX, y: e.clientY };
        pts.set(e.pointerId, cur);
        if (pts.size >= 2 && pinch) { st.z = clampN(pinch.z * dist() / pinch.d, 1, 4, 1); apply(); return; }
        const fw = frame.clientWidth, fh = frame.clientHeight;
        const iw = img.naturalWidth || fw, ih = img.naturalHeight || fh;
        const sc = Math.max(fw / iw, fh / ih), W = iw * sc, H = ih * sc;
        const denX = fw - st.z * W, denY = fh - st.z * H;
        if (Math.abs(denX) > 0.5) st.x = clampN(st.x + (cur.x - prev.x) * 100 / denX, 0, 100, 50);
        if (Math.abs(denY) > 0.5) st.y = clampN(st.y + (cur.y - prev.y) * 100 / denY, 0, 100, 50);
        apply();
      });
      const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
      frame.addEventListener('pointerup', up);
      frame.addEventListener('pointercancel', up);
      frame.addEventListener('wheel', e => {
        e.preventDefault(); st.z = clampN(st.z * (e.deltaY < 0 ? 1.06 : 1 / 1.06), 1, 4, 1); apply();
      }, { passive: false });

      const el = h('div', { class: 'overlay ed crop-wrap' });
      const finish = ok => { if (ok) Object.assign(o, st); closeOverlay(el); resolveDone(ok); };
      el.append(h('div', { class: 'crop-panel' },
        h('div', { class: 'mhead' },
          h('button', { type: 'button', class: 'mh-btn', onclick: () => finish(false) }, 'Cancel'),
          h('b', {}, `Adjust crop (${ratioKey || '4:5'})`),
          h('button', { type: 'button', class: 'mh-btn save', onclick: () => finish(true) }, 'Done')),
        h('div', { class: 'crop-body' }, frame,
          h('div', { class: 'crop-ctl' }, h('span', {}, '－'), zoom, h('span', {}, '＋')),
          h('div', { class: 'row', style: 'justify-content:center' },
            btn('Reset to center', () => { st.x = 50; st.y = 50; st.z = 1; apply(); })),
          h('p', { class: 'note', style: 'text-align:center' }, 'Drag to reposition. Use the slider, pinch, or mouse wheel to zoom.'))));
      openOverlay(el);
    });
  }

  // Comments
  function commentsEditor(d) {
    const wrap = h('div', {});
    const draw = () => {
      wrap.innerHTML = '';
      if (!d.comments.length) wrap.append(h('div', { class: 'note' }, 'No comments.'));
      d.comments.forEach((c, i) => wrap.append(h('div', { class: 'crow' },
        imgInput(c, 'avatar', { round: true, compact: true, max: SIZE.comment }),
        h('div', { style: 'margin-top:8px' }, field('Username', usernameInput(c, 'username'))),
        h('div', { class: 'grid2' },
          field('Time', text(c, 'time', 'e.g. 2h, 3d, 1w')),
          field('Likes', text(c, 'likes', '0'))),
        area(c, 'text', 'Comment text', 2),
        h('div', { class: 'row' },
          check(c, 'verified', 'Verified'),
          btn('▲', () => { move(d.comments, i, -1); draw(); }),
          btn('▼', () => { move(d.comments, i, 1); draw(); }),
          btn('Delete', () => { d.comments.splice(i, 1); draw(); }, 'danger')))));
      wrap.append(
        btn('＋ Add comment', () => { d.comments.push({ id: uid(), username: randomUsername(), avatar: '', verified: false, text: '', time: 'now', likes: '' }); draw(); }, 'wide'),
        btn('＋ Add comment as me', () => {
          const pr = state.profile;
          d.comments.push({ id: uid(), username: pr.username, avatar: pr.avatar, verified: pr.verified, text: '', time: 'now', likes: '' }); draw();
        }, 'wide'));
    };
    draw();
    return wrap;
  }

  /* ---------- Random US-style usernames ---------- */
  const FIRST = ['jake', 'tyler', 'ryan', 'josh', 'matt', 'chris', 'kyle', 'brandon', 'austin', 'ethan', 'logan', 'dylan', 'connor', 'mason', 'hunter', 'cody', 'zach', 'nick', 'drew', 'luke', 'emily', 'madison', 'ashley', 'brooke', 'kayla', 'hailey', 'sarah', 'jess', 'lauren', 'taylor', 'abby', 'olivia', 'chloe', 'grace', 'megan', 'sydney', 'paige', 'kenzie', 'savannah', 'avery'];
  const LAST = ['miller', 'johnson', 'smith', 'brown', 'davis', 'wilson', 'anderson', 'thomas', 'moore', 'taylor', 'jackson', 'white', 'harris', 'martin', 'thompson', 'garcia', 'clark', 'lewis', 'walker', 'hall', 'allen', 'young', 'king', 'wright', 'scott', 'green', 'baker', 'adams', 'nelson', 'carter', 'parker', 'evans', 'collins', 'murphy', 'cooper', 'reed', 'bailey', 'hayes', 'brooks', 'ward'];
  const WORD = ['vibes', 'daily', 'irl', 'wav', 'szn', 'xo', 'official', 'life', 'world', 'things', 'fits', 'eats', 'snaps', 'travels', 'tbh', 'ok', 'lol', 'core', 'club', 'stuff'];
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const rnum = () => pick([String(Math.floor(Math.random() * 99) + 1).padStart(2, '0'), String(Math.floor(Math.random() * 30) + 95).slice(-2), '0' + (Math.floor(Math.random() * 9) + 1), String(Math.floor(Math.random() * 900) + 100)]);
  const stretch = w => w + w.slice(-1).repeat(1 + Math.floor(Math.random() * 2));
  function randomUsername() {
    const f = pick(FIRST), l = pick(LAST), w = pick(WORD);
    const patterns = [
      () => `${f}.${l}`, () => `${f}_${l}`, () => `${f}${l}${rnum()}`, () => `${f}.${l[0]}`,
      () => `${f}${l[0]}_`, () => `_${f}${l}`, () => `${stretch(f)}`, () => `${stretch(f)}.${rnum()}`,
      () => `its${f}${pick(['', 'x', 'xo', '.'])}`, () => `${f}.${w}`, () => `${f}${w}`, () => `${f}_${l}${rnum()}`,
      () => `lil${f}${pick(['', 'y', 'ie'])}`, () => `${f}.${l}.${rnum()}`, () => `x${f}${l[0]}x`, () => `${f}doesthings`,
      () => `${l}.${f}`, () => `${f}${pick(['_', '.', ''])}${rnum()}`, () => `not${f}`, () => `${f}${pick(['ss', 'zz', 'yy'])}_`
    ];
    return pick(patterns)().replace(/\.\.+/g, '.').slice(0, 30);
  }
  function usernameInput(o, k, after) {
    const inp = text(o, k, 'e.g. jake.miller');
    const dice = btn('🎲 Random', () => { o[k] = randomUsername(); inp.value = o[k]; after && after(); });
    return h('div', { class: 'row', style: 'margin:0;flex-wrap:nowrap' }, inp, dice);
  }

  function reactionsSection(d) {
    return sec('Reactions',
      h('div', { class: 'grid2' },
        field('Likes', text(d, 'likes', '0')),
        field('Comments count', text(d, 'commentCount', 'Empty = real count')),
        field('Reposts', text(d, 'reposts', '0')),
        field('Shares', text(d, 'shares', '0'))),
      h('p', { class: 'note' }, 'Leave a box empty and a realistic number is filled in automatically when you save (sized for NHL-star posts). Type 0 to show none. Comment count: empty = real number of comments. Numbers are formatted automatically (12400 → 12.4K).'));
  }

  /* ---------- Post editor ---------- */
  function openPostEditor(id) {
    const isNew = !id;
    const d = isNew ? newPost() : clone(find(id));
    const authorBox = h('div', {});
    const drawAuthor = () => {
      authorBox.innerHTML = '';
      if (d.author.useProfile) {
        authorBox.append(h('p', { class: 'note' }, `Shown as your profile account (@${state.profile.username}). It also appears in your profile grid and follows profile changes.`));
      } else {
        if (!d.author.username) d.author.username = randomUsername();
        authorBox.append(
          field('Author username', usernameInput(d.author, 'username')),
          field('Author profile photo', imgInput(d.author, 'avatar', { round: true })),
          check(d.author, 'verified', 'Verified badge'),
          h('p', { class: 'note' }, 'Posts from other accounts only appear in the feed, not in your profile grid.'));
      }
    };
    drawAuthor();

    let m;
    const ratioSel = select(d, 'ratio', RATIO_OPTS, () => imagesEditor.redraw && imagesEditor.redraw());
    const vbox = h('div', {});
    const kind = { v: !isVideo(d) ? 'image' : d.reel ? 'reel' : 'video' };
    const posBox = h('div', {});
    const drawVideo = () => {
      d.type = kind.v === 'image' ? 'image' : 'video';
      d.reel = kind.v === 'reel';
      if (d.reel && d.ratio !== '9:16') { d.ratio = '9:16'; ratioSel.value = '9:16'; imagesEditor.redraw && imagesEditor.redraw(); }
      vbox.innerHTML = '';
      if (kind.v !== 'image') vbox.append(
        h('div', { class: 'grid2' },
          field('Video length', text(d, 'duration', '0:15'), 'm:ss, e.g. 0:15 or 1:02'),
          field('Views', text(d, 'views', 'Empty = auto'))),
        field('Audio', text(d, 'audio', 'Original audio')),
        kind.v === 'reel' && check(d, 'showInFeed', 'Also show in feed and posts grid', () => { drawVideo(); }),
        h('p', { class: 'note' }, kind.v === 'reel'
          ? (d.showInFeed ? 'Shown in Reels, the Reels tab, and also in the feed (cropped to 4:5).' : 'Shown only in Reels and the profile Reels tab.')
          : 'A feed video. Uses the first photo as its frame and plays a simulated timer for this length.'));
      drawPosition();
    };
    // Position: among feed posts, or among Reels (for Reels that aren't in the feed)
    const groupOf = x => inFeed(x) ? 'feed' : 'reels';
    const pos = { v: '1' };
    const drawPosition = () => {
      posBox.innerHTML = '';
      const others = state.posts.filter(x => x.id !== d.id && groupOf(x) === groupOf(d));
      const curIdx = state.posts.filter(x => groupOf(x) === groupOf(d)).findIndex(x => x.id === d.id);
      pos.v = String(curIdx >= 0 ? curIdx + 1 : 1);
      const opts = Array.from({ length: others.length + 1 }, (_, i) => [String(i + 1), i === 0 ? '1 (top)' : i === others.length ? `${i + 1} (last)` : String(i + 1)]);
      posBox.append(field(groupOf(d) === 'feed' ? 'Position in feed' : 'Position in Reels', select(pos, 'v', opts),
        groupOf(d) === 'feed' ? 'Counts feed posts only (ads are placed separately).' : 'Order of Reels in the Reels screen and tab.'));
    };
    drawVideo();
    const body = h('div', {},
      sec('Author', check(d.author, 'useProfile', 'Post as my profile account', drawAuthor), authorBox),
      sec('Media type', select(kind, 'v', [['image', 'Photo'], ['video', 'Video'], ['reel', 'Reel']], drawVideo), vbox),
      sec('Post',
        field('Photos (◀ ▶ to reorder)', imagesEditor(d)),
        field('Aspect ratio', ratioSel),
        field('Caption', area(d, 'caption', '#hashtags and @mentions turn blue', 5)),
        field('Location', text(d, 'location', 'e.g. Brooklyn, New York (empty = hidden)')),
        posBox,
        field('Time label (optional)', text(d, 'time', 'Empty = automatic (Just now, 2 hours ago…)'), 'If filled, this text is shown as the post time.')),
      reactionsSection(d),
      sec('Comments', commentsEditor(d)),
      !isNew && sec('Delete',
        h('div', { class: 'row' }, confirmBtn('Delete this post', () => {
          state.posts = state.posts.filter(p => p.id !== id); closeOverlay(m); commit('Delete post'); toast('Deleted');
        }))));

    m = modal(isNew ? 'New post' : 'Edit post', body, () => {
      // place at the chosen position within its group
      const rest = state.posts.filter(x => x.id !== d.id);
      const group = rest.filter(x => groupOf(x) === groupOf(d));
      const want = Math.max(1, Number(pos.v) || 1);
      const anchor = group[want - 1];
      if (anchor) rest.splice(rest.indexOf(anchor), 0, d);
      else if (group.length) rest.splice(rest.indexOf(group[group.length - 1]) + 1, 0, d);
      else rest.unshift(d);
      state.posts = rest;
      commit(isNew ? 'New post' : 'Edit post');
    });
  }
  function dateInput(d) {
    const inp = h('input', { type: 'datetime-local', value: d.date || '', oninput: e => { d.date = e.target.value; } });
    return h('div', { class: 'row', style: 'margin:0;flex-wrap:nowrap' }, inp,
      btn('Now', () => { d.date = toLocalISO(new Date()); inp.value = d.date; }));
  }

  /* ---------- Ad editor (mock “Sponsored” posts) ---------- */
  function openAdEditor(id) {
    const isNew = !id;
    const d = isNew ? newAd() : clone(find(id));
    let m;
    const body = h('div', {},
      h('p', { class: 'note', style: 'margin-top:14px' }, 'A mock ad in the feed with a “Sponsored” label and a button. The button doesn’t go anywhere, and ads don’t appear in the profile grid.'),
      sec('Advertiser',
        field('Brand username', text(d.author, 'username', 'e.g. maplehouse.co')),
        field('Brand profile photo', imgInput(d.author, 'avatar', { round: true })),
        check(d.author, 'verified', 'Verified badge')),
      sec('Placement',
        field('Show after which post in the feed?', text(d, 'after', 'e.g. 2'), '0 = at the very top. A number larger than the post count puts it at the end.')),
      sec('Ad content',
        field('Photos (◀ ▶ to reorder)', imagesEditor(d)),
        field('Aspect ratio', select(d, 'ratio', RATIO_OPTS, () => imagesEditor.redraw && imagesEditor.redraw())),
        field('Caption', area(d, 'caption', 'e.g. Hand-poured candles for slow evenings 🕯️', 4)),
        field('Button text', text(d, 'cta', 'Learn more / Shop now / Sign up / Install now'), 'Empty = no button.'),
        field('Button style', select(d, 'ctaStyle', [['plain', 'Plain (white)'], ['blue', 'Blue highlight']]))),
      reactionsSection(d),
      sec('Comments', commentsEditor(d)),
      !isNew && sec('Delete',
        h('div', { class: 'row' }, confirmBtn('Delete this ad', () => {
          state.ads = state.ads.filter(a => a.id !== id); closeOverlay(m); commit('Delete ad'); toast('Deleted');
        }))));
    m = modal(isNew ? 'New ad' : 'Edit ad', body, () => {
      if (isNew) state.ads.push(d);
      else { const i = state.ads.findIndex(a => a.id === id); if (i >= 0) state.ads[i] = d; else state.ads.push(d); }
      commit(isNew ? 'New ad' : 'Edit ad');
    });
  }

  /* ---------- Profile & settings editor ---------- */
  function highlightsEditor(d) {
    const wrap = h('div', {});
    const draw = () => {
      wrap.innerHTML = '';
      d.highlights.forEach((x, i) => wrap.append(h('div', { class: 'crow' },
        imgInput(x, 'image', { round: true, compact: true, max: SIZE.highlight }),
        field('Title', text(x, 'title', 'e.g. Travel')),
        h('div', { class: 'row' },
          btn('◀', () => { move(d.highlights, i, -1); draw(); }),
          btn('▶', () => { move(d.highlights, i, 1); draw(); }),
          btn('Delete', () => { d.highlights.splice(i, 1); draw(); }, 'danger')))));
      wrap.append(btn('＋ Add highlight', () => { d.highlights.push({ title: '', image: '' }); draw(); }, 'wide'));
    };
    draw();
    return wrap;
  }
  function openProfileEditor() {
    const d = clone(state.profile), s = clone(state.settings);
    const body = h('div', {},
      sec('Account',
        field('Username', usernameInput(d, 'username')),
        field('Name', text(d, 'name')),
        field('Profile photo', imgInput(d, 'avatar', { round: true })),
        check(d, 'verified', 'Verified badge'),
        check(d, 'storyRing', 'Story ring around profile photo'),
        check(d, 'private', 'Show private-account lock')),
      sec('Bio',
        field('Category', text(d, 'category', 'e.g. Digital creator (empty = hidden)')),
        field('Bio', area(d, 'bio', '', 4)),
        field('Link', text(d, 'link', 'e.g. linktr.ee/haru (empty = hidden)'))),
      sec('Counts',
        h('div', { class: 'grid2' },
          field('Posts', text(d, 'postsCount', 'Empty = real count')),
          field('Followers', text(d, 'followers', '0')),
          field('Following', text(d, 'following', '0'))),
        h('p', { class: 'note' }, 'Empty = 0. Numbers are formatted automatically (12400 → 12.4K).')),
      sec('Buttons', check(d, 'ownView', 'Show as my own account (Edit profile / Share profile). Off = Follow / Message.')),
      sec('Highlights', highlightsEditor(d)),
      sec('App settings',
        field('Logo text', text(s, 'title')),
        field('Theme', select(s, 'theme', [['light', 'Light'], ['dark', 'Dark']]))));
    modal('Profile & settings', body, () => {
      state.profile = d; state.settings = s; commit('Edit profile');
    });
  }

  /* ---------- Admin sign-in ---------- */
  function openLogin() {
    if ($('.login-wrap')) return;
    const st = { pw: '', remember: true };
    const err = h('p', { class: 'note err' });
    const inp = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password', oninput: e => { st.pw = e.target.value; } });
    const el = h('div', { class: 'overlay ed login-wrap' });
    const go = async () => {
      if (!st.pw) return;
      b.disabled = true; b.textContent = 'Signing in…'; err.textContent = '';
      try {
        await api('login', { method: 'POST', body: JSON.stringify({ password: st.pw, remember: st.remember }) });
      } catch (e) {
        err.textContent = e.status === 401 ? 'Wrong password.' : e.status === 503 ? setupMsg('not-configured') : e.message;
        b.disabled = false; b.textContent = 'Sign in'; return;
      }
      const wasSaving = saveState === 'error';
      admin = true;
      closeOverlay(el);
      if (wasSaving) { render(); save('Retry save'); }
      else { state = normalize(await fetchDataAdmin()); render(); }
      toast('Signed in');
    };
    const b = h('button', { type: 'button', class: 'sbtn primary wide', onclick: go }, 'Sign in');
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    const ready = backend === 'ok';
    el.append(h('div', { class: 'login' },
      h('h3', {}, 'Admin sign-in'),
      ready
        ? [h('p', { class: 'note' }, 'Only the site owner can edit.'), inp, check(st, 'remember', 'Keep me signed in on this device'), err, b]
        : h('p', { class: 'note err' }, setupMsg(backend)),
      h('a', { href: location.pathname, class: 'sbtn wide linkbtn' }, 'Just view the site')));
    openOverlay(el);
    if (ready) setTimeout(() => inp.focus(), 50);
  }
  function setupMsg(kind) {
    return kind === 'not-configured'
      ? 'Admin login isn’t set up yet: add ADMIN_PASSWORD and GITHUB_TOKEN in the Cloudflare project settings, then redeploy.'
      : 'Admin login isn’t available on this address. Open the site through its Cloudflare Pages address (connected to GitHub).';
  }
  async function signOut() {
    try { await api('logout', { method: 'POST' }); } catch {}
    location.href = location.pathname;
  }

  /* ---------- Admin toolbar ---------- */
  function hasOldDraft() { try { return !!localStorage.getItem(OLD_DRAFT_KEY); } catch { return false; } }
  function renderToolbar() {
    if (!EDIT || !admin) return;
    let tb = $('#toolbar');
    if (!tb) { tb = h('div', { id: 'toolbar' }); document.body.prepend(tb); document.body.classList.add('has-tb'); }
    const status = {
      idle: '',
      saving: '<span class="tb-status">Saving…</span>',
      saved: '<span class="tb-status ok">✓ Saved · live in ~1 min</span>',
      error: `<button class="tb-status bad" data-tb="retry" title="${esc(saveError)}">⚠ Not saved · Retry</button>`,
      stale: `<button class="tb-status bad" data-tb="reload" title="${esc(saveError)}">⚠ Out of date · Load latest</button>`
    }[saveState];
    tb.innerHTML = preview
      ? `<span class="tb-label">Preview</span><button class="tb-main" data-tb="preview">✏️ Back to editing</button>${status}`
      : `<span class="tb-label">Admin</span>
         ${status}
         <button class="tb-main" data-tb="new">＋ New post</button>
         <button data-tb="ad">📢 Add ad</button>
         <button data-tb="profile">👤 Profile & settings</button>
         <button data-tb="preview">👁 Preview</button>
         ${hasOldDraft() ? '<button data-tb="draft">⤓ Restore old local draft</button>' : ''}
         <button data-tb="export">⬇ Export</button>
         <button data-tb="import">⬆ Import</button>
         <button data-tb="reload">↻ Reload</button>
         <button data-tb="signout">Sign out</button>`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-tb]');
    if (!b || !admin) return;
    switch (b.dataset.tb) {
      case 'preview': preview = !preview; render(); break;
      case 'new': openPostEditor(null); break;
      case 'ad': openAdEditor(null); break;
      case 'profile': openProfileEditor(); break;
      case 'retry': save('Retry save'); break;
      case 'export': exportData(); break;
      case 'import': importData(); break;
      case 'reload': reloadData(); break;
      case 'signout': signOut(); break;
      case 'draft':
        if (!b.classList.contains('armed')) {
          b.classList.add('armed'); b.textContent = 'Replace site data with it? Tap again';
          setTimeout(() => { b.classList.remove('armed'); renderToolbar(); }, 3500);
        } else {
          try { state = normalize(JSON.parse(localStorage.getItem(OLD_DRAFT_KEY))); localStorage.removeItem(OLD_DRAFT_KEY); } catch {}
          view = { page: 'feed', postId: null }; commit('Restore local draft');
        }
        break;
    }
  });
  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'data.json' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Backup downloaded');
  }
  function importData() {
    const inp = h('input', {
      type: 'file', accept: '.json,application/json', onchange: async () => {
        try {
          state = normalize(JSON.parse(await inp.files[0].text()));
          view = { page: 'feed', postId: null }; commit('Import data'); toast('Imported');
        } catch { toast('That isn’t a valid data.json file.'); }
      }
    });
    inp.click();
  }
  // Full reload: gets the newest data AND the newest version of the site code (you stay signed in)
  function reloadData() { location.reload(); }

  /* ---------- Start ---------- */
  async function start() {
    if (EDIT) admin = await checkSession();
    state = normalize(admin ? await fetchDataAdmin() : await fetchData());
    render();
    if (EDIT && !admin) openLogin();
  }
  start();
})();
