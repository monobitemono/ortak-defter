// Ortak Defter — arayüz (açılır pencere, yan panel, yeni sekme ve ayrı pencere aynı kodu kullanır)
import * as M from './model.js';
import * as D from './drive.js';
import * as S from './sync.js';

const $ = (s, r = document) => r.querySelector(s);

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const svg = (inner) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = inner;
  return s;
};
const ICON = {
  wa: '<path d="M3.5 20.5 5 16a8.5 8.5 0 1 1 3.2 3.1z"/><path d="M9 9.2c.3 1.6 2.1 3.6 3.9 4.3l1.2-1.1 2 1-.4 1.4c-3.2.4-7.3-3.2-7.4-6.4L9.6 8l1 2z" class="fill"/>',
  more: '<circle cx="5" cy="12" r="1.6" class="fill"/><circle cx="12" cy="12" r="1.6" class="fill"/><circle cx="19" cy="12" r="1.6" class="fill"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M5 3 2 6M19 3l3 3"/>',
};

// ---------- Durum ----------
const state = {
  mode: 'tab',
  settings: M.DEFAULT_SETTINGS,
  nb: null,
  ui: { filter: 'all', collapsed: [], seenShared: [] },
  drafts: {},
  editing: null,       // { listId, itemId } | { listId, title: true }
  focusAfter: null,
  windowId: null,
  pendingRender: false,
  members: null,       // { id, list, error }
  invite: null,        // son eklenen üye (WhatsApp daveti için)
};
const MANIFEST = chrome.runtime.getManifest();
const WEB = MANIFEST.platform === 'web'; // telefon/web sürümü
const CLIENT_READY = !String(MANIFEST.oauth2?.client_id || '').startsWith('BURAYA');
const HERE = WEB ? 'bu cihazda' : 'bu bilgisayarda';
const SETUP_HINT = WEB
  ? 'config.js dosyasına Google Web Client ID yazılmalı (TELEFON-KURULUM.md)'
  : 'manifest.json içine Google Client ID yazılmalı (KURULUM.md, 2. adım)';
let installEvt = null; // Android'de "Uygulamayı yükle"
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });

async function detectMode() {
  if (WEB) return 'mobile';
  const p = new URLSearchParams(location.search).get('mode');
  if (p) return p;
  try { if (chrome.extension.getViews({ type: 'popup' }).includes(window)) return 'popup'; } catch (_) {}
  return 'tab';
}

async function reload() {
  state.settings = await M.getSettings();
  const info = activeInfo();
  state.nb = (await M.getNotebook(state.settings.activeId)) || M.emptyNotebook(info?.name || '');
}
const activeInfo = () => state.settings.notebooks.find((n) => n.id === state.settings.activeId);
const nbName = () => state.nb?.meta?.name || activeInfo()?.name || 'Defterim';
const signedIn = () => !!state.settings.account;

// ---------- Görünüm: tema, yazı tipi, boyut (Chrome hesabıyla tüm bilgisayarlara taşınır) ----------
const LOOK_DEFAULT = { theme: 'kagit', font: 'sistem', size: 'm' };
const THEMES = [
  ['kagit', 'Kâğıt', ['#f6f1e8', '#e8643f', '#fff1c2', '#d8f3e5']],
  ['gece', 'Gece', ['#14161b', '#ff7a59', '#3a3420', '#1f2d40']],
  ['okyanus', 'Okyanus', ['#edf4fa', '#1f7fd0', '#d9ecff', '#d6f4ec']],
  ['orman', 'Orman', ['#edf3ea', '#2e8c58', '#d8f3e5', '#fff1c2']],
  ['lavanta', 'Lavanta', ['#f4f1fa', '#7a59d6', '#ebe3ff', '#ffdfe6']],
  ['gul', 'Gül', ['#fbf0f2', '#d4447a', '#ffdfe6', '#ffe2d1']],
  ['sade', 'Sade', ['#f4f4f3', '#222222', '#f7f3e3', '#e8eff6']],
];
const FONTS = [
  ['sistem', 'Sistem', 'Varsayılan', 'system-ui, sans-serif'],
  ['nunito', 'Nunito', 'Yuvarlak, sıcak', "'Nunito', sans-serif"],
  ['quicksand', 'Quicksand', 'İnce, modern', "'Quicksand', sans-serif"],
  ['lora', 'Lora', 'Kitap gibi', "'Lora', serif"],
  ['caveat', 'Caveat', 'El yazısı', "'Caveat', cursive"],
  ['mono', 'JetBrains Mono', 'Daktilo', "'JetBrains Mono', monospace"],
];
state.look = { ...LOOK_DEFAULT };
const lookArea = () => chrome.storage.sync || chrome.storage.local;
async function loadLook() {
  try { const r = await lookArea().get('gorunum'); return { ...LOOK_DEFAULT, ...(r.gorunum || {}) }; }
  catch (_) { return { ...LOOK_DEFAULT }; }
}
function applyLook(g) {
  const d = document.documentElement.dataset;
  const set = (k, v, def) => { if (v === def) delete d[k]; else d[k] = v; };
  set('theme', g.theme, 'kagit'); set('font', g.font, 'sistem'); set('size', g.size, 'm');
  try { localStorage.setItem('od-look', JSON.stringify(g)); } catch (_) {} // ilk boyamada yanıp sönmesin
}
async function saveLook(patch) {
  state.look = { ...state.look, ...patch };
  applyLook(state.look);
  if (dlg().open) renderSettings();
  try { await lookArea().set({ gorunum: state.look }); } catch (_) { await chrome.storage.local.set({ gorunum: state.look }); }
}
try { const g = JSON.parse(localStorage.getItem('od-look')); if (g) { state.look = { ...LOOK_DEFAULT, ...g }; applyLook(state.look); } } catch (_) {}

// ---------- Arka plan resmi (bu bilgisayarda saklanır) ----------
const BG_PRESETS = [
  ['safak', 'Şafak', 'linear-gradient(135deg,#ffd3a5 0%,#fd6585 100%)'],
  ['deniz', 'Deniz', 'linear-gradient(135deg,#a1c4fd 0%,#c2e9fb 100%)'],
  ['bahar', 'Bahar', 'linear-gradient(135deg,#d4fc79 0%,#96e6a1 100%)'],
  ['lavanta', 'Lavanta', 'linear-gradient(135deg,#e0c3fc 0%,#8ec5fc 100%)'],
  ['kum', 'Kum', 'linear-gradient(135deg,#fdfcfb 0%,#e2d1c3 100%)'],
  ['gece', 'Gece', 'linear-gradient(135deg,#232526 0%,#414345 100%)'],
];
const BG_DEFAULT = { img: '', preset: '', veil: 0.3, places: { tab: true, panel: true, window: true, popup: false, mobile: true } };
state.bg = { ...BG_DEFAULT };
const BG_PLACES = [['tab', 'Yeni sekmede'], ['panel', 'Yan panelde'], ['window', 'Ayrı pencerede'], ['popup', 'Açılır pencerede']];

async function loadBg() {
  const { arkaplan } = await chrome.storage.local.get('arkaplan');
  return { ...BG_DEFAULT, ...(arkaplan || {}), places: { ...BG_DEFAULT.places, ...(arkaplan?.places || {}) } };
}
function applyBg() {
  const b = state.bg;
  const preset = BG_PRESETS.find((p) => p[0] === b.preset);
  const image = b.img ? `url("${b.img}")` : preset ? preset[2] : '';
  const on = !!image && b.places[state.mode] !== false;
  document.body.classList.toggle('has-bg', on);
  if (on) {
    document.body.style.setProperty('--bg-image', image);
    document.body.style.setProperty('--veil', String(b.veil));
  } else {
    document.body.style.removeProperty('--bg-image');
  }
}
async function saveBg(patch) {
  state.bg = { ...state.bg, ...patch };
  applyBg();
  try { await chrome.storage.local.set({ arkaplan: state.bg }); }
  catch (e) { toast('Resim kaydedilemedi: ' + (e.message || e)); }
  if (dlg().open) renderSettings();
}
// Resmi küçültüp sıkıştır (en uzun kenar 2200 px, JPEG)
async function imageToDataUrl(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}
function pickBgImage() {
  if (state.mode === 'popup') {
    // Dosya seçme penceresi açılınca eklenti penceresi kapanıyor; yeni sekmede aç
    chrome.tabs.create({ url: chrome.runtime.getURL('app.html#gorunum') });
    return;
  }
  const inp = h('input', { type: 'file', accept: 'image/*', style: 'display:none' });
  inp.addEventListener('change', async () => {
    const f = inp.files?.[0];
    inp.remove();
    if (!f) return;
    try {
      toast('Resim hazırlanıyor…');
      const img = await imageToDataUrl(f);
      await saveBg({ img, preset: '' });
      toast('Arka plan değişti');
    } catch (e) { toast('Bu resim açılamadı'); }
  });
  document.body.append(inp);
  inp.click();
}

// ---------- Yeni eklenenler (başkasının eklediği, henüz görülmemiş) ----------
// Görülenler bu bilgisayarda tutulur. İlk açılışta eski kayıtlar "yeni" sayılmaz.
state.seen = { ids: {}, base: {} };
async function loadSeen() {
  const { goruldu } = await chrome.storage.local.get('goruldu');
  return { ids: {}, base: {}, ...(goruldu || {}) };
}
async function saveSeen() {
  const cutoff = Date.now() - 120 * 864e5;
  for (const [k, v] of Object.entries(state.seen.ids)) if (v < cutoff) delete state.seen.ids[k];
  await chrome.storage.local.set({ goruldu: state.seen });
}
function seenBase() {
  const id = state.settings.activeId;
  if (!state.seen.base[id]) { state.seen.base[id] = Date.now(); saveSeen(); }
  return state.seen.base[id];
}
function isNew(r) {
  if (!r || !r.by || !me() || r.by === me() || state.seen.ids[r.id]) return false;
  return M.createdAt(r) > seenBase();
}
function markSeen(ids) {
  ids = [].concat(ids).filter((id) => id && !state.seen.ids[id]);
  if (!ids.length) return;
  const t = Date.now();
  for (const id of ids) state.seen.ids[id] = t;
  render();
  saveSeen();
}
function newRecords() {
  const out = [];
  for (const l of M.liveLists(state.nb)) {
    if (isNew(l)) out.push(l.id);
    for (const it of M.liveItems(l)) if (isNew(it)) out.push(it.id);
  }
  return out;
}

async function saveUi(patch) {
  Object.assign(state.ui, patch);
  await chrome.storage.local.set({ ui: state.ui });
}

async function act(fn) {
  await M.mutate(fn);
  // depo değişince onChanged → reload → render
}

// ---------- Çizim ----------
function isSticky(el) {
  return el && el.classList?.contains('sticky') && document.contains(el);
}

function render() {
  if (isSticky(document.activeElement)) { state.pendingRender = true; return; }
  state.pendingRender = false;

  const ae = document.activeElement;
  const key = ae?.dataset?.key;
  const sel = key && 'selectionStart' in ae ? [ae.selectionStart, ae.selectionEnd] : null;

  renderBar();
  renderBanner();
  renderFilters();
  renderToday();
  renderLists();

  const want = state.focusAfter || key;
  state.focusAfter = null;
  if (want) {
    const el = document.querySelector(`[data-key="${CSS.escape(want)}"]`);
    if (el) {
      el.focus();
      try {
        if (sel && want === key) el.setSelectionRange(...sel);
        else if (el.classList.contains('sticky') && el.tagName === 'INPUT') {
          if (state.selectAll) el.select(); else el.setSelectionRange(el.value.length, el.value.length);
        }
      } catch (_) {}
      state.selectAll = false;
    }
  }
}

function renderBar() {
  $('#nbName').textContent = nbName();
  const fresh = newRecords();
  const nbtn = $('#newBtn');
  nbtn.hidden = !fresh.length;
  nbtn.textContent = `🔔 ${fresh.length} yeni`;
  const s = state.settings;
  const el = $('#sync');
  const labels = {
    ok: ['ok', 'Eşitlendi'],
    syncing: ['busy', 'Eşitleniyor…'],
    offline: ['off', 'Çevrimdışı'],
    error: ['err', 'Eşitleme hatası'],
    'signed-out': ['local', 'Yalnızca ' + HERE],
    idle: [signedIn() ? 'ok' : 'local', signedIn() ? 'Hazır' : 'Yalnızca ' + HERE],
  };
  const [cls, text] = labels[signedIn() ? s.syncState : 'signed-out'] || labels.idle;
  el.className = 'sync ' + cls;
  el.textContent = '';
  el.append(h('i'), h('span', { class: 'sync-text' }, text));
  el.title = s.lastSync && signedIn() ? `Son eşitleme: ${ago(s.lastSync)}` : text;
}

function renderBanner() {
  const box = $('#banner');
  box.textContent = '';
  const s = state.settings;
  if (!CLIENT_READY) {
    box.append(banner('warn', `Kurulum yarım: Drive eşitlemesi için ${SETUP_HINT}. O zamana kadar defter yalnızca ${HERE} tutulur.`));
    return;
  }
  if (!signedIn()) {
    box.append(banner('info', WEB ? 'Google hesabınla giriş yap: bilgisayardaki defterinle aynı listeleri burada da gör.' : 'Google hesabınla giriş yap: defterin tüm bilgisayarlarında eşitlensin ve ailenle paylaşabil.',
      ['Giriş yap', doSignIn]));
    return;
  }
  if (s.syncState === 'error' && s.syncError) {
    const auth = /oturum/i.test(s.syncError);
    box.append(banner('err', s.syncError, auth ? ['Tekrar bağlan', doSignIn] : ['Tekrar dene', () => S.syncNow()]));
    return;
  }
  if (s.syncError) box.append(banner('info', s.syncError, ['Tamam', () => M.setSettings({ syncError: '' })]));
  const fresh = s.notebooks.filter((n) => !n.ownedByMe && n.id !== s.activeId && !state.ui.seenShared.includes(n.id));
  if (fresh.length) {
    const n = fresh[0];
    box.append(banner('share', `${n.owner || 'Biri'} seninle “${n.name}” defterini paylaştı.`,
      ['Aç', async () => { await saveUi({ seenShared: [...state.ui.seenShared, n.id] }); S.switchNotebook(n.id); }],
      ['Kapat', () => saveUi({ seenShared: [...state.ui.seenShared, n.id] }).then(render)]));
  }
}

function banner(kind, text, ...actions) {
  return h('div', { class: 'banner ' + kind },
    h('span', null, text),
    h('span', { class: 'banner-actions' },
      actions.map(([label, fn], i) => h('button', { class: i ? 'ghost' : 'primary', onclick: fn }, label))));
}

function renderFilters() {
  const lists = M.liveLists(state.nb);
  const count = (t) => lists.filter((l) => l.type === t).length;
  const chips = [
    ['all', '', 'Tümü', lists.length],
    ['todo', '✅', 'Yapılacaklar', count('todo')],
    ['shopping', '🛒', 'Alışveriş', count('shopping')],
    ['note', '📝', 'Notlar', count('note')],
  ];
  const nav = $('#filters');
  nav.textContent = '';
  for (const [id, emo, label, n] of chips) {
    nav.append(h('button', {
      class: 'chip' + (state.ui.filter === id ? ' on' : ''), title: label,
      onclick: () => saveUi({ filter: id }).then(render),
    }, emo ? h('span', { class: 'emo' }, emo) : null, h('span', { class: 'lbl' }, label), n ? h('small', null, n) : null));
  }
  nav.append(h('span', { class: 'spacer' }));
  nav.append(h('button', { class: 'chip add', onclick: (e) => newListMenu(e.currentTarget) }, svg(ICON.plus), h('span', null, 'Yeni'), h('span', { class: 'lbl' }, ' liste')));
}

function renderLists() {
  const main = $('#lists');
  main.textContent = '';
  let lists = M.liveLists(state.nb);
  if (state.ui.filter !== 'all') lists = lists.filter((l) => l.type === state.ui.filter);
  if (!lists.length) {
    main.append(h('div', { class: 'empty' },
      h('div', { class: 'empty-emoji' }, '📒'),
      h('p', null, state.settings.syncState === 'syncing' && !state.nb?.lists?.length ? 'Defter yükleniyor…' : 'Burada henüz liste yok.'),
      h('button', { class: 'primary', onclick: (e) => newListMenu(e.currentTarget) }, 'Yeni liste oluştur')));
    return;
  }
  for (const l of lists) main.append(card(l));
}

function card(list) {
  const t = M.LIST_TYPES[list.type] || M.LIST_TYPES.todo;
  const items = M.liveItems(list);
  const done = items.filter((i) => i.done);
  const open = items.filter((i) => !i.done);
  const collapsed = state.ui.collapsed.includes(list.id);
  const editingTitle = state.editing?.listId === list.id && state.editing.title;

  const title = editingTitle
    ? h('input', {
        class: 'title-input sticky', value: list.title, dataset: { key: 'title:' + list.id }, maxlength: '80',
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { state.editing = null; e.target.value = list.title; e.target.blur(); } },
        onblur: (e) => finishTitle(list, e.target.value),
      })
    : h('h2', { class: 'title', title: 'Adını değiştirmek için tıkla', onclick: () => startEdit({ listId: list.id, title: true }) }, list.title);

  const head = h('div', { class: 'card-head' },
    h('button', {
      class: 'fold', title: collapsed ? 'Aç' : 'Daralt', 'aria-expanded': String(!collapsed),
      onclick: () => toggleCollapse(list.id),
    }, svg(ICON.chev)),
    h('button', { class: 'ticon', title: 'Simgeyi değiştir', onclick: (e) => iconMenu(e.currentTarget, list) }, list.icon || t.icon),
    title,
    list.type !== 'note' && items.length ? h('span', { class: 'count', title: 'Tamamlanan / toplam' }, `${done.length}/${items.length}`) : null,
    h('button', { class: 'icon-btn wa', title: 'WhatsApp’a gönder', onclick: (e) => waMenu(e.currentTarget, list) }, svg(ICON.wa)),
    h('button', { class: 'icon-btn', title: 'Diğer', onclick: (e) => cardMenu(e.currentTarget, list) }, svg(ICON.more)),
  );

  const listNew = isNew(list);
  if (listNew) {
    head.classList.add('is-new');
    head.title = `${personName(list.by)} yeni liste ekledi — görüldü saymak için tıkla`;
    head.querySelector('.title')?.after(h('span', { class: 'new-pill' }, 'yeni'));
  }
  // Başlıkta adın ve düğmelerin dışında bir yere basınca aç/kapat
  head.addEventListener('click', (e) => {
    if (listNew) { markSeen([list.id, ...M.liveItems(list).map((i) => i.id)]); return; }
    if (e.target.closest('button, input, a, .title')) return;
    toggleCollapse(list.id);
  });
  const el = h('section', { class: `card c-${list.color || 'sun'}${collapsed ? ' collapsed' : ''}${listNew ? ' new-list' : ''}`, dataset: { id: list.id } }, head);
  enableDrop(el, list);
  if (collapsed) {
    if (list.type !== 'note' && open.length) {
      el.append(h('div', { class: 'peek', title: 'Açmak için tıkla', onclick: () => toggleCollapse(list.id) },
        open.slice(0, 3).map((i) => i.text).join(' · ') + (open.length > 3 ? ' …' : '')));
    }
    return el;
  }

  if (list.type === 'note') {
    const ta = h('textarea', {
      class: 'note sticky', dataset: { key: 'note:' + list.id }, placeholder: 'Not yaz…', rows: '4',
      oninput: (e) => { autoGrow(e.target); saveNoteSoon(list.id, e.target.value); },
      onblur: (e) => saveNoteNow(list.id, e.target.value),
    });
    ta.value = list.note || '';
    el.append(ta);
    requestAnimationFrame(() => autoGrow(ta));
    return el;
  }

  const addKey = 'add:' + list.id;
  const input = h('input', {
    class: 'add-input', dataset: { key: addKey }, maxlength: '500',
    placeholder: (list.type === 'shopping' ? 'Ne alınacak?' : 'Yeni madde ekle') + (WEB ? '' : ' (Enter)'), enterkeyhint: 'done',
    value: state.drafts[addKey] || '',
    oninput: (e) => { state.drafts[addKey] = e.target.value; },
    onpaste: (e) => {
      const txt = e.clipboardData?.getData('text') || '';
      const lines = txt.split(/\r?\n/).map((s) => s.replace(/^\s*([-*•▫️✔️☐☑]|\d+[.)])\s*/u, '').trim()).filter(Boolean);
      if (lines.length > 1) {
        e.preventDefault();
        act((nb) => lines.forEach((ln) => M.addItem(nb, list.id, ln, me())));
        toast(`${lines.length} madde eklendi`);
      }
    },
  });
  const form = h('form', {
    class: 'add', autocomplete: 'off',
    onsubmit: (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      state.drafts[addKey] = '';
      input.value = '';
      state.focusAfter = addKey;
      act((nb) => M.addItem(nb, list.id, v, me()));
    },
  }, h('span', { class: 'add-plus' }, svg(ICON.plus)), input);

  const ul = h('ul', { class: 'items' }, open.map((i) => itemRow(list, i)));
  el.append(form, ul);
  if (done.length) {
    el.append(h('ul', { class: 'items done' }, done.map((i) => itemRow(list, i))));
  }
  return el;
}

function itemRow(list, it) {
  const fresh = isNew(it);
  const editing = state.editing?.listId === list.id && state.editing.itemId === it.id;
  const text = editing
    ? h('input', {
        class: 'item-input sticky', value: it.text, dataset: { key: 'item:' + it.id }, maxlength: '500',
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = it.text; e.target.blur(); } },
        onblur: (e) => finishItem(list, it, e.target.value),
      })
    : h('span', {
        class: 'item-text', title: fresh ? 'Görüldü saymak için tıkla' : 'Düzenlemek için tıkla',
        onclick: (e) => { if (fresh) { e.stopPropagation(); markSeen(it.id); return; } startEdit({ listId: list.id, itemId: it.id }); },
      }, linkify(it.text));
  return h('li', {
    class: 'item' + (it.done ? ' is-done' : '') + (dueState(it) ? ' ' + dueState(it) : '') + (fresh ? ' is-new' : ''),
    title: fresh ? `${personName(it.by)} ekledi — görüldü saymak için tıkla` : null,
    onclick: fresh ? () => markSeen(it.id) : null,
    draggable: editing ? null : 'true',
    ondragstart: (e) => {
      e.dataTransfer.setData('application/x-ortak-defter', JSON.stringify({ listId: list.id, itemId: it.id }));
      e.dataTransfer.effectAllowed = 'move';
      document.body.classList.add('dragging');
    },
    ondragend: () => { document.body.classList.remove('dragging'); document.querySelectorAll('.drop-target').forEach((x) => x.classList.remove('drop-target')); },
  },
    checkButton(list, it),
    h('div', { class: 'item-body' }, text, itemMeta(list, it)),
    !it.done ? h('button', {
      class: 'alarm' + (it.due ? ' has' : ''), title: 'Hatırlatma, tekrar, kim yapacak',
      onclick: (e) => dueMenu(e.currentTarget, list, it),
    }, svg(ICON.clock)) : null,
    h('button', {
      class: 'more', title: 'Diğer: bağlantı ekle, başka listeye taşı…',
      onclick: (e) => itemMenu(e.currentTarget, list, it),
    }, svg(ICON.more)),
    h('button', {
      class: 'del', title: 'Sil',
      onclick: () => {
        act((nb) => M.deleteItem(nb, list.id, it.id));
        toast('Silindi', 'Geri al', () => act((nb) => M.updateItem(nb, list.id, it.id, { deleted: false })));
      },
    }, svg(ICON.x)));
}

function checkButton(list, it) {
  return h('button', {
    class: 'check', role: 'checkbox', 'aria-checked': String(!!it.done), title: it.done ? 'Geri al' : 'Tamamlandı',
    onclick: () => {
      markSeen(it.id);
      if (it.done) { act((nb) => M.uncompleteItem(nb, list.id, it.id)); return; }
      let next = null;
      act((nb) => { next = M.completeItem(nb, list.id, it.id, me()); })
        .then(() => { if (next) toast(`🔁 Sonraki: ${fmtDue({ due: next, allDay: it.allDay })}`); });
    },
  }, svg(ICON.check));
}

// ---------- Tarih ve kişi yardımcıları ----------
const DAY = 864e5;
const me = () => state.settings.account?.email || '';
const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (x) => `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
function startOfDay(t = Date.now()) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
function fmtDue(it) {
  const d = new Date(it.due);
  const diff = Math.round((startOfDay(it.due) - startOfDay()) / DAY);
  let s = diff === 0 ? 'Bugün' : diff === 1 ? 'Yarın' : diff === -1 ? 'Dün'
    : diff > 1 && diff < 7 ? d.toLocaleDateString('tr-TR', { weekday: 'long' })
    : d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  if (!it.allDay) s += ' ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  return s;
}
function dueState(it) {
  if (!it.due || it.done) return '';
  const end = it.allDay ? startOfDay(it.due) + DAY : it.due;
  if (end <= Date.now()) return 'overdue';
  if (startOfDay(it.due) === startOfDay()) return 'due-today';
  return '';
}
const personName = (email) => (email && email === me() ? 'Ben' : M.firstName(state.nb, email));
const manyPeople = () => Object.keys(state.nb?.people || {}).length > 1;
function personChip(email) {
  const n = personName(email);
  let hsh = 0; for (const c of email || '') hsh = (hsh * 31 + c.charCodeAt(0)) % 360;
  return h('span', { class: 'm-who', title: email }, h('i', { style: `background:hsl(${hsh} 60% 55%)` }, (n[0] || '?').toLocaleUpperCase('tr')), n);
}
function itemMeta(list, it, withList = false) {
  const parts = [];
  if (withList) parts.push(h('span', { class: 'm-list' }, `${list.icon || (M.LIST_TYPES[list.type] || M.LIST_TYPES.todo).icon} ${list.title}`));
  if (it.due && !it.done) {
    parts.push(h('button', { class: 'm-due ' + dueState(it), onclick: (e) => dueMenu(e.currentTarget, list, it) }, '⏰ ' + fmtDue(it)));
  }
  if (it.link) {
    parts.push(h('a', { class: 'm-link', href: it.link, target: '_blank', rel: 'noopener', title: it.link, onclick: (e) => e.stopPropagation() },
      '🔗 ' + (it.linkTitle || shortUrl(it.link))));
  }
  if (it.repeat) parts.push(h('span', { class: 'm-rep' }, '🔁 ' + M.REPEATS[it.repeat].toLocaleLowerCase('tr')));
  if (it.assignee) parts.push(personChip(it.assignee));
  if (manyPeople() && !withList) {
    if (it.done && it.doneBy) parts.push(h('span', { class: 'm-by' }, `✓ ${personName(it.doneBy)}`));
    else if (it.repeat && it.doneBy && it.lastDone) parts.push(h('span', { class: 'm-by' }, `son: ${personName(it.doneBy)}, ${new Date(it.lastDone).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })}`));
    else if (it.by && it.by !== me()) parts.push(h('span', { class: 'm-by' }, `${personName(it.by)} ekledi`));
  }
  return parts.length ? h('div', { class: 'meta' }, parts) : null;
}

// Madde menüsü: bağlantı, taşı, düzenle, sil
function itemMenu(anchor, list, it) {
  const targets = M.liveLists(state.nb).filter((l) => l.id !== list.id && l.type !== 'note');
  popover(anchor, (p) => {
    p.append(menuItem(it.link ? '🔗  Bağlantıyı düzenle' : '🔗  Bağlantı ekle', () => { setTimeout(() => linkMenu(anchor, list, it)); }));
    p.append(menuItem('⏰  Hatırlatma, tekrar, kim yapacak', () => { setTimeout(() => dueMenu(anchor, list, it)); }));
    p.append(menuItem('✏️  Yazıyı düzenle', () => startEdit({ listId: list.id, itemId: it.id })));
    if (targets.length) {
      p.append(h('div', { class: 'mh' }, 'Başka listeye taşı'));
      for (const l of targets) {
        p.append(menuItem(`${l.icon || (M.LIST_TYPES[l.type] || M.LIST_TYPES.todo).icon}  ${l.title}`, () => moveTo(list, it, l)));
      }
    }
    p.append(h('hr'));
    p.append(menuItem('🗑️  Sil', () => {
      act((nb) => M.deleteItem(nb, list.id, it.id));
      toast('Silindi', 'Geri al', () => act((nb) => M.updateItem(nb, list.id, it.id, { deleted: false })));
    }, 'danger'));
  });
}
function moveTo(from, it, to) {
  act((nb) => M.moveItem(nb, from.id, it.id, to.id));
  toast(`“${it.text.slice(0, 30)}” → ${to.title}`, 'Geri al', () => act((nb) => M.moveItem(nb, to.id, it.id, from.id)));
}
// Sürükle-bırak: madde başka bir listenin üzerine bırakılınca oraya taşınır
function enableDrop(cardEl, list) {
  if (list.type === 'note') return;
  cardEl.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('application/x-ortak-defter')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    cardEl.classList.add('drop-target');
  });
  cardEl.addEventListener('dragleave', (e) => { if (!cardEl.contains(e.relatedTarget)) cardEl.classList.remove('drop-target'); });
  cardEl.addEventListener('drop', (e) => {
    cardEl.classList.remove('drop-target');
    let d; try { d = JSON.parse(e.dataTransfer.getData('application/x-ortak-defter')); } catch (_) { return; }
    e.preventDefault();
    if (!d || d.listId === list.id) return;
    const from = M.findList(state.nb, d.listId);
    const it = from?.items.find((i) => i.id === d.itemId);
    if (from && it) moveTo(from, it, list);
  });
}

// Maddeye bağlantı ekle / düzenle
function linkMenu(anchor, list, it) {
  const url = h('input', { type: 'url', value: it.link || '', placeholder: 'https://… ya da trendyol.com/…', 'aria-label': 'Bağlantı adresi' });
  const title = h('input', { type: 'text', value: it.linkTitle || '', placeholder: 'Görünecek ad (isteğe bağlı)', maxlength: '60', 'aria-label': 'Bağlantı adı' });
  const save = () => {
    const raw = url.value.trim();
    const link = M.normalizeUrl(raw);
    if (raw && !link) { toast('Bu bağlantı geçerli görünmüyor'); url.focus(); return; }
    closePopover();
    act((nb) => M.updateItem(nb, list.id, it.id, { link, linkTitle: link ? title.value.trim() : '' }));
    if (link) toast('🔗 Bağlantı eklendi');
  };
  const onKey = (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } };
  url.addEventListener('keydown', onKey);
  title.addEventListener('keydown', onKey);
  popover(anchor, (p) => {
    p.append(h('div', { class: 'mh' }, 'Bağlantı'));
    p.append(h('div', { class: 'dt col' }, url, title));
    p.append(h('p', { class: 'hint' }, 'Ürün sayfası, tarif, randevu sayfası… Maddenin altında tıklanabilir olarak görünür.'));
    if (navigator.clipboard?.readText) {
      p.append(h('div', { class: 'quick' }, h('button', {
        type: 'button', onclick: async () => {
          try { const t = (await navigator.clipboard.readText()).trim(); if (t) url.value = t; else toast('Panoda bağlantı yok'); }
          catch (_) { toast('Panoya erişilemedi; Ctrl+V ile yapıştır'); }
        },
      }, '📋 Panodan yapıştır')));
    }
    p.append(h('div', { class: 'row end' },
      it.link ? h('button', { type: 'button', class: 'ghost', onclick: () => { closePopover(); act((nb) => M.updateItem(nb, list.id, it.id, { link: '', linkTitle: '' })); } }, 'Bağlantıyı kaldır') : null,
      h('button', { type: 'button', class: 'primary', onclick: save }, 'Kaydet')));
  }, 'wide form');
  setTimeout(() => url.focus());
}

// Madde ayarları: tarih/saat, tekrar, kim yapacak
function dueMenu(anchor, list, it) {
  const d = it.due ? new Date(it.due) : null;
  const date = h('input', { type: 'date', value: d ? ymd(d) : '', 'aria-label': 'Tarih' });
  const time = h('input', { type: 'time', value: d && !it.allDay ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : '', 'aria-label': 'Saat' });
  let repeat = it.repeat || '';
  let assignee = it.assignee || '';
  const inDays = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return ymd(x); };
  const untilWeekday = (w) => ((w - new Date().getDay() + 7) % 7) || 7;
  const pick = (box, btn) => [...box.children].forEach((b) => b.classList.toggle('on', b === btn));

  function save() {
    let dv = date.value;
    if (!dv && (repeat || time.value)) dv = ymd(new Date());
    let due = null, allDay = false;
    if (dv) {
      const [Y, Mo, D] = dv.split('-').map(Number);
      const [hh, mm] = time.value ? time.value.split(':').map(Number) : [0, 0];
      due = new Date(Y, Mo - 1, D, hh, mm).getTime();
      allDay = !time.value;
    }
    closePopover();
    act((nb) => M.updateItem(nb, list.id, it.id, {
      due, allDay, snooze: 0, repeat: due ? repeat : '', repeatDay: due && repeat ? new Date(due).getDate() : 0, assignee,
    }));
    if (due) toast(WEB ? 'Kaydedildi. Hatırlatma bildirimi bilgisayardaki eklentide gelir.' : `⏰ ${fmtDue({ due, allDay })} hatırlatılacak`);
  }

  popover(anchor, (p) => {
    p.append(h('div', { class: 'mh' }, 'Hatırlatma'));
    p.append(h('div', { class: 'quick' },
      [['Bugün', 0], ['Yarın', 1], ['Cumartesi', untilWeekday(6)], ['Pazartesi', untilWeekday(1)]].map(([label, n]) =>
        h('button', { type: 'button', onclick: () => { date.value = inDays(n); } }, label))));
    p.append(h('div', { class: 'dt' }, date, time,
      h('button', { type: 'button', class: 'icon-btn', title: 'Tarihi temizle', onclick: () => { date.value = ''; time.value = ''; } }, svg(ICON.x))));
    p.append(h('p', { class: 'hint' }, 'Saat seçmezsen o gün 09:00’da hatırlatır.'));

    p.append(h('div', { class: 'mh' }, 'Tekrar'));
    const reps = h('div', { class: 'quick' });
    for (const [k, label] of [['', 'Yok'], ...Object.entries(M.REPEATS)]) {
      reps.append(h('button', { type: 'button', class: repeat === k ? 'on' : '', onclick: (e) => { repeat = k; pick(reps, e.currentTarget); } }, label));
    }
    p.append(reps);

    p.append(h('div', { class: 'mh' }, 'Kim yapacak?'));
    const people = Object.keys(state.nb?.people || {});
    if (me() && !people.includes(me())) people.unshift(me());
    const who = h('div', { class: 'quick' });
    for (const [k, label] of [['', 'Herkes'], ...people.map((e) => [e, personName(e)])]) {
      who.append(h('button', { type: 'button', class: assignee === k ? 'on' : '', title: k, onclick: (e) => { assignee = k; pick(who, e.currentTarget); } }, label));
    }
    p.append(who);
    if (people.length < 2) p.append(h('p', { class: 'hint' }, signedIn() ? 'Eşini Ayarlar → Ortak kullanıcılar’dan ekleyince burada görünür.' : 'Google ile giriş yapınca kişiler burada görünür.'));
    if (it.assignee) p.append(h('p', { class: 'hint' }, 'Hatırlatma bildirimi yalnızca atanan kişiye gelir.'));

    p.append(h('div', { class: 'row end' },
      it.due || it.assignee ? h('button', { type: 'button', class: 'ghost', onclick: () => {
        closePopover();
        act((nb) => M.updateItem(nb, list.id, it.id, { due: null, allDay: false, snooze: 0, repeat: '', repeatDay: 0, assignee: '' }));
      } }, 'Hepsini kaldır') : null,
      h('button', { type: 'button', class: 'primary', onclick: save }, 'Kaydet')));
  }, 'wide form');
}

// ---------- Bugün ve bu hafta ----------
function renderToday() {
  const box = $('#bugun');
  box.textContent = '';
  if (!state.nb) return;
  const t0 = startOfDay();
  const weekEnd = t0 + 8 * DAY;
  const rows = [];
  for (const l of M.liveLists(state.nb)) {
    for (const it of M.liveItems(l)) {
      if (it.due && !it.done && startOfDay(it.due) < weekEnd) rows.push({ l, it });
    }
  }
  if (!rows.length) return;
  rows.sort((a, b) => a.it.due - b.it.due);
  const late = rows.filter((r) => dueState(r.it) === 'overdue');
  const today = rows.filter((r) => dueState(r.it) !== 'overdue' && startOfDay(r.it.due) === t0);
  const week = rows.filter((r) => startOfDay(r.it.due) > t0);
  const collapsed = !!state.ui.todayCollapsed;
  const group = (title, list, cls) => list.length ? h('div', { class: 'tg ' + cls },
    h('h3', null, title, h('small', null, list.length)),
    h('ul', { class: 'items' }, list.map(({ l, it }) => h('li', { class: 'item ' + dueState(it) },
      checkButton(l, it),
      h('div', { class: 'item-body' }, h('span', { class: 'item-text' }, linkify(it.text)), itemMeta(l, it, true)))))) : null;
  box.append(h('section', { class: 'bugun' + (collapsed ? ' collapsed' : '') },
    h('div', { class: 'today-head', onclick: (e) => { if (!e.target.closest('button')) saveUi({ todayCollapsed: !collapsed }).then(render); } },
      h('button', { class: 'fold', title: collapsed ? 'Aç' : 'Daralt', onclick: () => saveUi({ todayCollapsed: !collapsed }).then(render) }, svg(ICON.chev)),
      h('h2', null, '📅 Bugün ve bu hafta'),
      late.length ? h('span', { class: 'badge late' }, `${late.length} gecikmiş`) : null,
      today.length ? h('span', { class: 'badge now' }, `${today.length} bugün`) : null,
      week.length ? h('span', { class: 'badge' }, `${week.length} bu hafta`) : null),
    collapsed ? null : h('div', { class: 'today-cols' },
      group('Gecikmiş', late, 'late'), group('Bugün', today, 'now'), group('Bu hafta', week, 'week'))));
}

function linkify(text) {
  const parts = String(text).split(/(https?:\/\/[^\s]+)/g);
  return parts.map((p, i) => (i % 2
    ? h('a', { href: p, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation() }, shortUrl(p))
    : p));
}
const shortUrl = (u) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + (x.pathname.length > 1 ? x.pathname.slice(0, 24) + (x.pathname.length > 24 ? '…' : '') : ''); } catch (_) { return u; } };

function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = Math.max(90, ta.scrollHeight + 2) + 'px'; }

const noteTimers = {};
function saveNoteSoon(id, v) {
  clearTimeout(noteTimers[id]);
  noteTimers[id] = setTimeout(() => saveNoteNow(id, v), 700);
}
function saveNoteNow(id, v) {
  clearTimeout(noteTimers[id]);
  const l = M.findList(state.nb, id);
  if (l && l.note === v) { if (state.pendingRender) setTimeout(render); return; }
  if (l) l.note = v; // yerelde hemen güncel tut
  act((nb) => M.updateList(nb, id, { note: v })).then(() => { if (state.pendingRender) render(); });
}

function startEdit(e, selectAll = false) {
  state.editing = e;
  state.focusAfter = e.title ? 'title:' + e.listId : 'item:' + e.itemId;
  state.selectAll = selectAll;
  render();
}
function finishTitle(list, v) {
  state.editing = null;
  v = v.trim();
  if (v && v !== list.title) act((nb) => M.updateList(nb, list.id, { title: v }));
  else render();
}
function finishItem(list, it, v) {
  state.editing = null;
  v = v.trim();
  if (!v) act((nb) => M.deleteItem(nb, list.id, it.id));
  else if (v !== it.text) act((nb) => M.updateItem(nb, list.id, it.id, { text: v }));
  else render();
}
function toggleCollapse(id) {
  const c = new Set(state.ui.collapsed);
  c.has(id) ? c.delete(id) : c.add(id);
  saveUi({ collapsed: [...c] }).then(render);
}

// ---------- Açılır menüler ----------
let popoverCleanup = null;
function popover(anchor, build, cls = '') {
  closePopover();
  const pop = $('#popover');
  pop.className = 'popover' + (cls ? ' ' + cls : '');
  pop.textContent = '';
  build(pop);
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  // Düğmenin sağ kenarına hizala ama hiçbir zaman pencere dışına taşma
  const left = Math.max(8, Math.min(r.right - pw, window.innerWidth - pw - 8));
  let top = r.bottom + 6;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 6);
  Object.assign(pop.style, { left: left + 'px', top: top + 'px' });
  const onDown = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) closePopover(); };
  const onKey = (e) => { if (e.key === 'Escape') closePopover(); };
  setTimeout(() => { document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey); });
  popoverCleanup = () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  pop.querySelector('input,button')?.focus();
}
function closePopover() {
  $('#popover').hidden = true;
  popoverCleanup?.();
  popoverCleanup = null;
}
function menuItem(label, onclick, cls = '') {
  return h('button', { class: 'mi ' + cls, onclick: (e) => { const keep = onclick(e); if (keep !== true) closePopover(); } }, label);
}
function confirmItem(label, confirmLabel, fn) {
  return menuItem(label, (e) => {
    const b = e.currentTarget;
    if (b.dataset.armed) { fn(); return; }
    b.dataset.armed = '1';
    b.textContent = confirmLabel;
    return true;
  }, 'danger');
}

// Hazır listeler: [simge, ad, tür, renk]
const TEMPLATES = [
  ['İş', [['💼', 'İş', 'todo', 'sky'], ['📞', 'Aranacaklar', 'todo', 'peach'], ['📅', 'Toplantılar', 'todo', 'lilac'],
          ['📧', 'Yanıtlanacak e-postalar', 'todo', 'sky'], ['📊', 'Projeler', 'todo', 'mint'], ['🧾', 'Faturalar', 'todo', 'sun']]],
  ['Ev', [['🏠', 'Ev işleri', 'todo', 'sun'], ['🧹', 'Temizlik', 'todo', 'mint'], ['🔧', 'Tamirat', 'todo', 'peach'],
          ['🌱', 'Bitkiler', 'todo', 'mint'], ['🐾', 'Evcil hayvan', 'todo', 'rose'], ['🍳', 'Haftalık menü', 'note', 'peach']]],
  ['Alışveriş', [['🛒', 'Market', 'shopping', 'mint'], ['🥦', 'Manav', 'shopping', 'mint'], ['🥩', 'Kasap', 'shopping', 'rose'],
                 ['💊', 'Eczane', 'shopping', 'sky'], ['🧴', 'Temizlik & bakım', 'shopping', 'lilac'], ['🎁', 'Hediyeler', 'shopping', 'rose']]],
  ['Aile & sağlık', [['👶', 'Çocuklar', 'todo', 'sun'], ['🎂', 'Doğum günleri', 'todo', 'rose'], ['🩺', 'Doktor randevuları', 'todo', 'sky'],
                     ['💪', 'Spor', 'todo', 'mint'], ['🎒', 'Okul', 'todo', 'lilac'], ['👵', 'Büyükler', 'todo', 'peach']]],
  ['Planlar', [['✈️', 'Tatil', 'shopping', 'sky'], ['🧳', 'Valiz', 'shopping', 'peach'], ['🚗', 'Araba', 'todo', 'peach'],
               ['💰', 'Ödemeler', 'todo', 'sun'], ['🎉', 'Davet / organizasyon', 'todo', 'rose'], ['🏡', 'Taşınma', 'todo', 'mint']]],
  ['Notlar', [['💡', 'Fikirler', 'note', 'sun'], ['📚', 'Okunacaklar', 'todo', 'lilac'], ['🎬', 'İzlenecekler', 'todo', 'peach'],
              ['🍲', 'Tarifler', 'note', 'mint'], ['📝', 'Notlar', 'note', 'sky'], ['🎯', 'Hedefler', 'todo', 'rose']]],
];

function createList(type, title, opts) {
  let id;
  act((nb) => { id = M.addList(nb, type, title, { ...(opts || {}), by: me() }).id; }).then(() => {
    if (state.ui.filter !== 'all' && state.ui.filter !== type) saveUi({ filter: 'all' });
    if (title) { // hazır listede doğrudan ilk maddeyi yazmaya başla
      state.focusAfter = type === 'note' ? 'note:' + id : 'add:' + id;
    } else {
      state.editing = { listId: id, title: true };
      state.focusAfter = 'title:' + id;
      state.selectAll = true;
    }
  });
}

function newListMenu(anchor) {
  popover(anchor, (p) => {
    p.append(h('div', { class: 'mh' }, 'Yeni liste'));
    for (const [cat, items] of TEMPLATES) {
      p.append(h('div', { class: 'tpl-cat' }, cat));
      p.append(h('div', { class: 'tpl-grid' }, items.map(([icon, title, type, color]) => h('button', {
        class: 'tpl', title: `${title} (${M.LIST_TYPES[type].label})`,
        onclick: () => { closePopover(); createList(type, title, { icon, color }); },
      }, h('span', { class: 'e' }, icon), title))));
    }
    p.append(h('div', { class: 'tpl-blank' }, Object.entries(M.LIST_TYPES).map(([type, t]) => h('button', {
      onclick: () => { closePopover(); createList(type); },
    }, `${t.icon} Boş ${t.label.toLocaleLowerCase('tr')}`))));
  }, 'wide');
}

const EMOJIS = [
  ['İş', '💼📞📅📧📊📈🧾🖨️💻📌📎🗂️✍️🤝⏰🏢'],
  ['Ev', '🏠🧹🧺🛏️🛋️🔧🪴🌱🐾🐱🐶💡🔑🧯🚿🍳'],
  ['Alışveriş', '🛒🥦🍎🥩🧀🥖🥛☕🍫💊🧴🧻👕👟🎁🛍️'],
  ['Aile', '👨‍👩‍👧👶🎒🎓🎂🎈❤️👵🩺💪🧘🍼🧸⚽🎨🎵'],
  ['Planlar', '✈️🧳🏖️⛺🚗⛽🚌🗺️💰💳🏦📆🎉🏡🎯⭐'],
  ['Diğer', '📝📚🎬🎮💡📷🍲🌙☀️🔥✅🛠️🌍🕌🧠📒'],
];
function iconMenu(anchor, list) {
  const current = list.icon || (M.LIST_TYPES[list.type] || M.LIST_TYPES.todo).icon;
  popover(anchor, (p) => {
    p.append(h('div', { class: 'mh' }, 'Simge seç'));
    for (const [cat, str] of EMOJIS) {
      p.append(h('div', { class: 'tpl-cat' }, cat));
      const list_ = [...new Intl.Segmenter('tr', { granularity: 'grapheme' }).segment(str)].map((x) => x.segment);
      p.append(h('div', { class: 'emoji-grid' }, list_.map((e) => h('button', {
        class: e === current ? 'on' : '', title: e,
        onclick: () => { closePopover(); act((nb) => M.updateList(nb, list.id, { icon: e })); },
      }, e))));
    }
  }, 'wide');
}

function cardMenu(anchor, list) {
  const items = M.liveItems(list);
  const doneCount = items.filter((i) => i.done).length;
  const lists = M.liveLists(state.nb);
  const idx = lists.findIndex((l) => l.id === list.id);
  popover(anchor, (p) => {
    p.append(menuItem('✏️  Adını değiştir', () => startEdit({ listId: list.id, title: true }, true)));
    p.append(menuItem('🎨  Simgeyi değiştir', () => { setTimeout(() => iconMenu(anchor, list)); }));
    if (doneCount) p.append(menuItem(`🧹  Tamamlananları temizle (${doneCount})`, () => act((nb) => M.clearDone(nb, list.id))));
    if (list.type !== 'note' && items.length) {
      p.append(menuItem('↩️  Hepsini işaretsiz yap', () => act((nb) => items.forEach((i) => i.done && M.updateItem(nb, list.id, i.id, { done: false })))));
    }
    if (idx > 0) p.append(menuItem('⬆️  Yukarı taşı', () => swapOrder(list, lists[idx - 1])));
    if (idx < lists.length - 1) p.append(menuItem('⬇️  Aşağı taşı', () => swapOrder(list, lists[idx + 1])));
    p.append(h('div', { class: 'swatches' }, M.COLORS.map((c) => h('button', {
      class: `sw c-${c}${list.color === c ? ' on' : ''}`, title: 'Renk',
      onclick: () => { act((nb) => M.updateList(nb, list.id, { color: c })); closePopover(); },
    }))));
    p.append(confirmItem('🗑️  Listeyi sil', 'Emin misin? Silmek için tekrar tıkla', () => {
      act((nb) => M.deleteList(nb, list.id));
      toast(`“${list.title}” silindi`, 'Geri al', () => act((nb) => M.updateList(nb, list.id, { deleted: false })));
    }));
  });
}

function swapOrder(a, b) {
  act((nb) => {
    const oa = a.order || 0, ob = b.order || 0;
    M.updateList(nb, a.id, { order: ob === oa ? ob + 0.5 : ob });
    M.updateList(nb, b.id, { order: oa });
  });
}

function waMenu(anchor, list) {
  const text = list ? M.listToText(list) : wholeNotebookText();
  const phone = state.settings.phone;
  popover(anchor, (p) => {
    p.append(h('div', { class: 'mh' }, 'WhatsApp’a gönder'));
    if (WEB && navigator.share) {
      p.append(menuItem('📤  Paylaş (WhatsApp, SMS…)', () => { navigator.share({ text }).catch(() => {}); }));
    }
    if (phone && !WEB) p.append(menuItem('📱  Telefonuma gönder', () => openWa(text, phone)));
    p.append(menuItem('👤  Kişi seçerek gönder', () => openWa(text, '')));
    p.append(menuItem('📋  Metni kopyala', () => { navigator.clipboard.writeText(text); toast('Kopyalandı'); }));
    if (!phone && !WEB) p.append(menuItem('➕  Telefon numaramı ekle', () => openSettings('wa'), 'subtle'));
  });
}
// Defteri gönder: listeleri seçip WhatsApp'a gönder / kopyala
function sendMenu(anchor) {
  const lists = M.liveLists(state.nb);
  const hasContent = (l) => (l.type === 'note' ? (l.note || '').trim() : M.liveItems(l).some((i) => !i.done));
  const chosen = new Set(state.ui.sendPick?.length ? state.ui.sendPick.filter((id) => lists.some((l) => l.id === id)) : lists.filter(hasContent).map((l) => l.id));
  let withDone = !!state.ui.sendDone;
  const phone = state.settings.phone;
  const build = () => {
    const parts = lists.filter((l) => chosen.has(l.id)).map((l) => M.listToText(l, { withDone }));
    return parts.length ? `📒 *${nbName()}*\n\n` + parts.join('\n\n') : '';
  };
  const remember = () => saveUi({ sendPick: [...chosen], sendDone: withDone });
  const go = (fn) => {
    const text = build();
    if (!text) { toast('En az bir liste seç'); return; }
    remember(); closePopover(); fn(text);
  };
  popover(anchor, (p) => {
    p.append(h('div', { class: 'mh' }, 'Defteri gönder — listeleri seç'));
    const box = h('div', { class: 'pick' });
    const count = (l) => (l.type === 'note' ? 'not' : `${M.liveItems(l).filter((i) => !i.done).length} madde`);
    for (const l of lists) {
      const cb = h('input', { type: 'checkbox', checked: chosen.has(l.id), onchange: (e) => { e.target.checked ? chosen.add(l.id) : chosen.delete(l.id); } });
      box.append(h('label', { class: 'pick-row' }, cb,
        h('span', { class: 'pick-name' }, `${l.icon || (M.LIST_TYPES[l.type] || M.LIST_TYPES.todo).icon} ${l.title}`),
        h('small', null, count(l))));
    }
    p.append(box);
    p.append(h('div', { class: 'quick' },
      h('button', { type: 'button', onclick: () => { lists.forEach((l) => chosen.add(l.id)); box.querySelectorAll('input').forEach((c) => { c.checked = true; }); } }, 'Hepsini seç'),
      h('button', { type: 'button', onclick: () => { chosen.clear(); box.querySelectorAll('input').forEach((c) => { c.checked = false; }); } }, 'Hiçbirini')));
    p.append(h('label', { class: 'pick-row opt' },
      h('input', { type: 'checkbox', checked: withDone, onchange: (e) => { withDone = e.target.checked; } }),
      h('span', null, 'Tamamlananları da ekle (üstü çizili)')));
    p.append(h('div', { class: 'send-actions' },
      WEB && navigator.share ? h('button', { type: 'button', class: 'wa-btn', onclick: () => go((t) => navigator.share({ text: t }).catch(() => {})) }, '📤 Paylaş (WhatsApp…)') : null,
      phone && !WEB ? h('button', { type: 'button', class: 'wa-btn', onclick: () => go((t) => openWa(t, phone)) }, svg(ICON.wa), 'Telefonuma') : null,
      h('button', { type: 'button', class: 'wa-btn', onclick: () => go((t) => openWa(t, '')) }, svg(ICON.wa), 'Kişi seç'),
      h('button', { type: 'button', class: 'btn', onclick: () => go((t) => { navigator.clipboard.writeText(t); toast('📋 Kopyalandı, istediğin yere yapıştırabilirsin'); }) }, '📋 Kopyala')));
    if (!phone && !WEB) p.append(h('p', { class: 'hint' }, 'Kendi numaranı Ayarlar → WhatsApp’a yazarsan “Telefonuma” düğmesi de çıkar.'));
  }, 'wide form');
}

function openWa(text, phone) {
  chrome.tabs.create({ url: M.whatsappUrl(text, phone) });
}
function wholeNotebookText() {
  const parts = M.liveLists(state.nb)
    .filter((l) => (l.type === 'note' ? (l.note || '').trim() : M.liveItems(l).length))
    .map(M.listToText);
  return `📒 *${nbName()}*\n\n` + (parts.join('\n\n') || '(defter boş)');
}

// Aile üyeleri: daha önce eklenen ortak kullanıcılar (paylaşımı tek tıkla açabilmek için)
function familyEmails() {
  const set = new Set(state.settings.family || []);
  for (const e of Object.keys(state.nb?.people || {})) set.add(e);
  set.delete(me());
  return [...set].filter(Boolean);
}
function rememberFamily(emails) {
  const fam = new Set(state.settings.family || []);
  let changed = false;
  for (const e of emails) if (e && e !== me() && !fam.has(e)) { fam.add(e); changed = true; }
  if (changed) M.setSettings({ family: [...fam] });
}
function shareLabel(n) {
  if (!n.ownedByMe) return `ortak · ${n.owner.split(' ')[0]} paylaştı 👥`;
  if (!n.shared) return 'yalnızca sen görüyorsun 🔒';
  const names = familyEmails().map((e) => M.firstName(state.nb, e)).slice(0, 2).join(', ');
  return 'ortak' + (names ? ` · ${names} ile` : '') + ' 👥';
}
async function setShared(n, on, btn) {
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    if (on) {
      const fam = familyEmails();
      if (!fam.length) { closePopover(); openSettings('share'); toast('Önce eşinin e-postasını “Ortak kullanıcılar”a ekle'); return; }
      for (const e of fam) await D.addMember(n.id, e, '', false);
    } else {
      const members = await D.listMembers(n.id);
      rememberFamily(members.filter((m) => m.role !== 'owner').map((m) => m.emailAddress));
      for (const m of members) if (m.role !== 'owner') await D.removeMember(n.id, m.id);
    }
    state.settings = await M.setSettings({ notebooks: state.settings.notebooks.map((x) => (x.id === n.id ? { ...x, shared: on } : x)) });
    toast(on ? `👥 “${n.name}” artık ortak` : `🔒 “${n.name}” artık yalnızca senin`);
    if ($('#popover').hidden === false) notebookMenu($('#nbBtn'));
  } catch (e) {
    toast('Olmadı: ' + (e.message || e));
    if (btn) btn.disabled = false;
  }
}

function notebookMenu(anchor) {
  const s = state.settings;
  popover(anchor, (p) => {
    p.append(h('div', { class: 'mh' }, 'Defterler'));
    if (!signedIn()) {
      p.append(h('p', { class: 'mtext' }, 'Birden fazla defter ve aile paylaşımı için Google ile giriş yap.'));
      if (CLIENT_READY) p.append(menuItem('🔑  Google ile giriş yap', doSignIn));
      return;
    }
    for (const n of s.notebooks) {
      const open = menuItem(h('span', { class: 'nb-row' },
        h('span', { class: 'nb-check' }, n.id === s.activeId ? '●' : ''),
        h('span', null, n.name, h('small', null, shareLabel(n)))),
      () => { if (n.id !== s.activeId) S.switchNotebook(n.id); });
      let toggle = null;
      if (n.ownedByMe) {
        toggle = h('button', {
          class: 'share-toggle' + (n.shared ? ' on' : ''),
          title: n.shared ? 'Paylaşımı kapat (iki kez bas)' : 'Eşinle paylaş',
          onclick: (e) => {
            e.stopPropagation();
            const b = e.currentTarget;
            if (!n.shared) { setShared(n, true, b); return; }
            if (b.dataset.armed) { setShared(n, false, b); return; }
            b.dataset.armed = '1';
            b.textContent = 'Kapat?';
            b.classList.add('armed');
            setTimeout(() => { if (document.contains(b)) { delete b.dataset.armed; b.textContent = '👥 Ortak'; b.classList.remove('armed'); } }, 4000);
          },
        }, n.shared ? '👥 Ortak' : '🔒 Paylaş');
      }
      p.append(h('div', { class: 'nb-line' }, open, toggle));
    }
    p.append(h('hr'));
    const inp = h('input', { placeholder: 'Yeni defter adı (ör. Aile)', maxlength: '60' });
    p.append(h('form', {
      class: 'mform',
      onsubmit: async (e) => {
        e.preventDefault();
        const name = inp.value.trim();
        if (!name) return;
        closePopover();
        toast('Defter oluşturuluyor…');
        try { await S.createNotebook(name); toast(`“${name}” hazır`); } catch (err) { toast('Oluşturulamadı: ' + err.message); }
      },
    }, inp, h('button', { class: 'primary', type: 'submit' }, 'Oluştur')));
    p.append(menuItem('👨‍👩‍👧  Ortak kullanıcılar / paylaş', () => openSettings('share')));
  });
}

// ---------- Ayarlar ----------
const dlg = () => $('#settings');
function openSettings(section) {
  closePopover();
  state.invite = null;
  renderSettings();
  if (!dlg().open) dlg().showModal();
  loadMembers();
  if (section) setTimeout(() => dlg().querySelector(`[data-sec="${section}"]`)?.scrollIntoView({ block: 'start' }));
}

async function loadMembers() {
  const id = state.settings.activeId;
  if (!signedIn() || id === 'local') { state.members = null; return; }
  state.members = { id, list: null };
  renderSettings();
  try {
    state.members = { id, list: await D.listMembers(id) };
    rememberFamily(state.members.list.filter((m) => m.role !== 'owner').map((m) => m.emailAddress));
  } catch (e) {
    state.members = { id, list: [], error: e.status === 403 ? 'Üyeleri yalnızca defterin sahibi görebilir.' : e.message };
  }
  renderSettings();
}

function renderSettings() {
  const d = dlg();
  const keep = d.scrollTop;
  const s = state.settings;
  const info = activeInfo();
  d.textContent = '';
  const w = h('div', { class: 'sheet-in' });
  d.append(w);
  w.append(h('div', { class: 'sheet-head' },
    h('h2', null, 'Ayarlar'),
    h('button', { class: 'icon-btn', title: 'Kapat', onclick: () => d.close() }, svg(ICON.x))));

  // Hesap
  const acc = h('section', { class: 'sec', dataset: { sec: 'account' } }, h('h3', null, 'Google hesabı'));
  if (!CLIENT_READY) {
    acc.append(h('p', { class: 'muted' }, `Drive eşitlemesi henüz kurulmadı: ${SETUP_HINT}.`));
  } else if (signedIn()) {
    acc.append(
      h('div', { class: 'acct' },
        h('span', { class: 'avatar' }, (s.account.name || s.account.email)[0].toUpperCase()),
        h('div', null, h('b', null, s.account.name || ''), h('div', { class: 'muted' }, s.account.email))),
      h('p', { class: 'muted' }, s.lastSync ? `Son eşitleme: ${ago(s.lastSync)}. Defter Drive’ında “${D.FILE_PREFIX}${nbName()}.json” dosyasında duruyor.` : 'Henüz eşitlenmedi.'),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: async () => { await S.syncNow(); toast('Eşitlendi'); } }, 'Şimdi eşitle'),
        s.activeId !== 'local' ? h('a', { class: 'btn', href: D.driveLink(s.activeId), target: '_blank' }, 'Drive’da göster') : null,
        h('button', { class: 'ghost', onclick: (e) => armed(e.currentTarget, doSignOut, 'Emin misin? Çıkmak için tekrar tıkla') }, 'Çıkış yap')));
  } else {
    acc.append(
      h('p', { class: 'muted' }, WEB
        ? 'Giriş yapınca bilgisayardaki Ortak Defter eklentisiyle aynı defteri görürsün. Burada eklediğin, bilgisayarda da görünür.'
        : 'Giriş yapınca defterin Google Drive’ına kaydedilir; hangi bilgisayarda Chrome’u aynı hesapla açarsan aynı defteri görürsün.'),
      h('button', { class: 'primary', onclick: doSignIn }, 'Google ile giriş yap'));
  }
  w.append(acc);

  // Görünüm
  const L = state.look;
  w.append(h('section', { class: 'sec', dataset: { sec: 'look' } },
    h('h3', null, 'Görünüm'),
    h('div', { class: 'themes' }, THEMES.map(([id, name, c]) => h('button', {
      class: 'theme-opt' + (L.theme === id ? ' on' : ''), onclick: () => saveLook({ theme: id }), title: name + ' teması',
    }, h('div', { class: 'tp', style: `background:${c[0]}` },
        h('i', { style: `background:${c[1]}` }), h('i', { style: `background:${c[2]}` }), h('i', { style: `background:${c[3]}` })),
      h('span', null, name)))),
    h('div', { class: 'fonts' }, FONTS.map(([id, name, desc, fam]) => h('button', {
      class: 'font-opt' + (L.font === id ? ' on' : ''), onclick: () => saveLook({ font: id }),
    }, h('b', { style: `font-family:${fam}` }, 'Aa Çğış'), h('small', null, `${name} · ${desc}`)))),
    h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Yazı boyutu:'),
      h('div', { class: 'seg' }, [['s', 'Küçük'], ['m', 'Normal'], ['l', 'Büyük']].map(([id, label]) => h('button', {
        class: L.size === id ? 'on' : '', onclick: () => saveLook({ size: id }),
      }, label))))));

  // Arka plan
  const B = state.bg;
  w.append(h('section', { class: 'sec', dataset: { sec: 'bg' } },
    h('h3', null, 'Arka plan resmi'),
    h('div', { class: 'bgs' },
      h('button', { class: 'bg-opt' + (!B.img && !B.preset ? ' on' : ''), onclick: () => saveBg({ img: '', preset: '' }) }, h('i', { class: 'none' }), h('span', null, 'Yok')),
      BG_PRESETS.map(([id, name, css]) => h('button', {
        class: 'bg-opt' + (!B.img && B.preset === id ? ' on' : ''), onclick: () => saveBg({ img: '', preset: id }),
      }, h('i', { style: `background:${css}` }), h('span', null, name))),
      h('button', { class: 'bg-opt mine' + (B.img ? ' on' : ''), onclick: pickBgImage, title: 'Bilgisayarından bir resim seç' },
        B.img ? h('i', { style: `background-image:url("${B.img}")` }) : h('i', { class: 'add' }, '+'),
        h('span', null, B.img ? 'Resmim (değiştir)' : 'Kendi resmim'))),
    h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Soluklaştır:'),
      h('input', {
        type: 'range', min: '0', max: '0.8', step: '0.05', value: String(B.veil), class: 'veil',
        oninput: (e) => { state.bg.veil = Number(e.target.value); applyBg(); },
        onchange: (e) => saveBg({ veil: Number(e.target.value) }),
        'aria-label': 'Arka planı soluklaştır',
      })),
    !WEB ? h('div', { class: 'places' }, BG_PLACES.map(([k, label]) => h('label', null,
      h('input', { type: 'checkbox', checked: B.places[k] !== false, onchange: (e) => saveBg({ places: { ...state.bg.places, [k]: e.target.checked } }) }),
      ' ' + label))) : null,
    h('p', { class: 'muted small' }, 'Resim yalnızca bu bilgisayarda saklanır, eşinin ekranını değiştirmez.')));

  // Bu defter
  const nameInput = h('input', { value: nbName(), maxlength: '60', 'aria-label': 'Defter adı' });
  w.append(h('section', { class: 'sec', dataset: { sec: 'notebook' } },
    h('h3', null, 'Bu defter'),
    h('form', {
      class: 'row', onsubmit: async (e) => {
        e.preventDefault();
        const v = nameInput.value.trim();
        if (v && v !== nbName()) { await S.renameNotebook(v); toast('Adı değişti'); }
      },
    }, nameInput, h('button', { class: 'btn', type: 'submit' }, 'Kaydet')),
    info && !info.ownedByMe ? h('p', { class: 'muted' }, `Bu defteri ${info.owner} seninle paylaştı.`) : null,
    !WEB && state.nb?.links?.web ? h('p', { class: 'muted' }, '📱 Telefonda: ',
      h('a', { href: state.nb.links.web.url, target: '_blank' }, state.nb.links.web.url), ' ',
      h('button', { class: 'ghost', onclick: () => openWa(`📒 Ortak Defter telefonda: ${state.nb.links.web.url}`, state.settings.phone) }, 'Telefonuma gönder')) : null,
    h('button', { class: 'btn', onclick: (e) => sendMenu(e.currentTarget) }, svg(ICON.wa), 'Defteri gönder / kopyala (listeleri seç)')));

  // Paylaşım
  const share = h('section', { class: 'sec', dataset: { sec: 'share' } }, h('h3', null, 'Ortak kullanıcılar (aile)'));
  if (!signedIn() || s.activeId === 'local') {
    share.append(h('p', { class: 'muted' }, 'Ailenle paylaşmak için önce Google ile giriş yap.'));
  } else {
    share.append(h('p', { class: 'muted' }, 'Eklediğin kişiler bu defteri kendi bilgisayar ve telefonlarında görür ve düzenler. Google onlara e-postayla haber verir; istersen WhatsApp’tan da gönderebilirsin.'));
    const m = state.members;
    if (!m || m.id !== s.activeId || !m.list) share.append(h('p', { class: 'muted' }, 'Üyeler yükleniyor…'));
    else {
      if (m.error) share.append(h('p', { class: 'muted' }, m.error));
      const canShare = info?.canShare !== false;
      share.append(h('ul', { class: 'members' }, m.list.map((p) => h('li', null,
        h('span', { class: 'avatar sm' }, (p.displayName || p.emailAddress || '?')[0].toUpperCase()),
        h('div', { class: 'grow' }, h('b', null, p.displayName || p.emailAddress), h('div', { class: 'muted' }, p.emailAddress)),
        h('span', { class: 'role' }, p.role === 'owner' ? 'Sahibi' : p.role === 'writer' ? 'Düzenler' : 'Görür'),
        canShare && p.role !== 'owner' && p.emailAddress !== s.account.email
          ? h('button', {
              class: 'icon-btn', title: 'Çıkar',
              onclick: (e) => armed(e.currentTarget, async () => {
                try { await D.removeMember(s.activeId, p.id); toast('Çıkarıldı'); loadMembers(); } catch (err) { toast('Olmadı: ' + err.message); }
              }, `${p.emailAddress} çıkarılsın mı? Tekrar tıkla`),
            }, svg(ICON.x))
          : null))));
      if (canShare) {
        const email = h('input', { type: 'email', placeholder: 'esim@gmail.com', required: true, 'aria-label': 'E-posta' });
        share.append(h('form', {
          class: 'row', onsubmit: async (e) => {
            e.preventDefault();
            const addr = email.value.trim().toLowerCase();
            const btn = e.target.querySelector('button');
            btn.disabled = true;
            try {
              await D.addMember(s.activeId, addr, `“${nbName()}” Ortak Defter’ine eklendin. Chrome’daki Ortak Defter eklentisinde bu hesapla giriş yapman yeterli.`);
              state.invite = addr;
              rememberFamily([addr]);
              toast('Eklendi');
              await loadMembers();
            } catch (err) {
              toast('Eklenemedi: ' + err.message);
              btn.disabled = false;
            }
          },
        }, email, h('button', { class: 'primary', type: 'submit' }, 'Ortak kullanıcı ekle')));
        if (state.invite) {
          share.append(h('div', { class: 'invite' },
            h('p', null, `✅ ${state.invite} eklendi. WhatsApp’tan da haber ver:`),
            h('div', { class: 'row' },
              h('button', { class: 'wa-btn', onclick: () => openWa(inviteText(state.invite), '') }, svg(ICON.wa), 'WhatsApp ile davet gönder'),
              h('button', { class: 'ghost', onclick: () => { navigator.clipboard.writeText(inviteText(state.invite)); toast('Davet metni kopyalandı'); } }, 'Kopyala'))));
        }
      } else {
        share.append(h('p', { class: 'muted' }, 'Yeni kişi eklemeyi defterin sahibi yapabilir.'));
      }
    }
  }
  w.append(share);

  // Kodla katıl
  if (signedIn()) {
    const code = h('input', { placeholder: 'Defter kodu', 'aria-label': 'Defter kodu' });
    w.append(h('section', { class: 'sec', dataset: { sec: 'join' } },
      h('h3', null, 'Paylaşılan deftere katıl'),
      h('p', { class: 'muted' }, 'Seninle paylaşılan defterler genelde kendiliğinden görünür (üstteki defter adına tıkla). Görünmezse davetteki kodu yaz:'),
      h('form', {
        class: 'row', onsubmit: async (e) => {
          e.preventDefault();
          const id = code.value.trim().replace(/.*\/d\/([^/]+).*/, '$1');
          if (!id) return;
          try { await D.getInfo(id); await S.switchNotebook(id); toast('Deftere geçildi'); dlg().close(); }
          catch (err) { toast(err.status === 404 ? 'Bu defter bulunamadı ya da seninle paylaşılmamış' : err.message); }
        },
      }, code, h('button', { class: 'btn', type: 'submit' }, 'Katıl')),
      s.activeId !== 'local' ? h('p', { class: 'muted small' }, 'Bu defterin kodu: ', h('code', null, s.activeId)) : null));
  }

  // WhatsApp
  const phone = h('input', { type: 'tel', value: s.phone, placeholder: '0532 123 45 67', 'aria-label': 'Telefon numaran' });
  if (!WEB) w.append(h('section', { class: 'sec', dataset: { sec: 'wa' } },
    h('h3', null, 'WhatsApp'),
    h('p', { class: 'muted' }, 'Kendi numaranı yazarsan listeleri tek tıkla telefonuna (WhatsApp’ta kendine) gönderebilirsin.'),
    h('form', {
      class: 'row', onsubmit: async (e) => {
        e.preventDefault();
        await M.setSettings({ phone: phone.value.trim() });
        toast(phone.value.trim() ? 'Numara kaydedildi' : 'Numara silindi');
      },
    }, phone, h('button', { class: 'btn', type: 'submit' }, 'Kaydet'))));

  // Telefonda: ana ekrana ekleme
  if (WEB) {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    w.append(h('section', { class: 'sec' },
      h('h3', null, 'Ana ekrana ekle'),
      standalone
        ? h('p', { class: 'muted' }, '✅ Uygulama olarak açıksın.')
        : [
            installEvt ? h('button', { class: 'primary', onclick: async () => { installEvt.prompt(); installEvt = null; } }, 'Uygulamayı yükle') : null,
            h('ul', { class: 'tips' },
              h('li', null, h('b', null, 'Android (Chrome): '), 'sağ üstteki ⋮ menü → ', h('b', null, 'Ana ekrana ekle'), ' / ', h('b', null, 'Uygulamayı yükle')),
              h('li', null, h('b', null, 'iPhone (Safari): '), 'alttaki Paylaş düğmesi → ', h('b', null, 'Ana Ekrana Ekle'))),
          ],
      h('ul', { class: 'tips' },
        h('li', null, 'Birden çok satırı yapıştırınca her satır ayrı madde olur'),
        h('li', null, 'İnternet yokken de yazabilirsin; bağlanınca eşitlenir'))));
  }

  // Kısayollar
  if (!WEB) w.append(h('section', { class: 'sec' },
    h('h3', null, 'Kısayollar'),
    h('ul', { class: 'tips' },
      h('li', null, h('kbd', null, 'Alt+Shift+D'), ' defteri aç'),
      h('li', null, h('kbd', null, 'Alt+Shift+S'), ' yan panelde aç'),
      h('li', null, 'Bir sayfada yazı seç → sağ tık → ', h('b', null, 'Ortak Defter’e ekle'), ' (Gelen Kutusu listesine düşer)'),
      h('li', null, 'Birden çok satırı yapıştırınca her satır ayrı madde olur')),
    h('button', { class: 'ghost', onclick: () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }) }, 'Kısayolları değiştir')));

  d.scrollTop = keep;
}

function inviteText(email) {
  const id = state.settings.activeId;
  const links = state.nb?.links || {};
  return [
    `Merhaba! 📒 Seni “${nbName()}” Ortak Defter’ine ekledim. Alışveriş listelerini, yapılacakları ve notları birlikte tutacağız.`,
    '',
    '💻 Bilgisayarda:',
    links.store ? `1) Chrome’a Ortak Defter eklentisini kur: ${links.store.url}` : '1) Chrome’a “Ortak Defter” eklentisini kur',
    `2) Eklentide ${email} hesabınla giriş yap`,
    '3) Defter kendiliğinden gelir. Gelmezse Ayarlar → “Paylaşılan deftere katıl” kısmına şu kodu yaz:',
    id,
    '',
    links.web
      ? `📱 Telefonda: ${links.web.url} adresini aç, aynı hesapla giriş yap ve ana ekrana ekle.`
      : '📱 Telefonda: listeleri sana buradan WhatsApp’la gönderirim.',
  ].join('\n');
}

async function doSignIn() {
  if (!CLIENT_READY) { toast(`Önce kurulumu tamamla: ${SETUP_HINT}`); return; }
  try {
    toast(WEB ? 'Google’a yönlendiriliyorsun…' : 'Google izin penceresi açılıyor…');
    await S.signIn();
    toast('Giriş yapıldı, defter eşitlendi');
    if (dlg().open) { renderSettings(); loadMembers(); }
  } catch (e) {
    toast('Giriş yapılamadı: ' + (e.message || e));
  }
}
// İki tıkla onay (popup ve yan panelde window.confirm güvenilir değil)
function armed(btn, fn, question) {
  if (btn.dataset.armed) { fn(); return; }
  btn.dataset.armed = '1';
  btn.classList.add('armed');
  toast(question);
  setTimeout(() => { delete btn.dataset.armed; btn.classList.remove('armed'); }, 4000);
}
async function doSignOut() {
  await S.signOut();
  dlg().close();
  toast('Çıkış yapıldı');
}

// ---------- Küçük yardımcılar ----------
let toastTimer;
function toast(msg, actionLabel, action) {
  const t = $('#toast');
  t.textContent = '';
  t.append(h('span', null, msg));
  if (actionLabel) t.append(h('button', { onclick: () => { action(); t.hidden = true; } }, actionLabel));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, actionLabel ? 6000 : 2600);
}

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'az önce';
  if (s < 3600) return `${Math.round(s / 60)} dk önce`;
  if (s < 86400) return `${Math.round(s / 3600)} saat önce`;
  return new Date(ts).toLocaleString('tr-TR');
}

function tickClock() {
  const d = new Date();
  $('#clock').textContent = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  $('#today').textContent = d.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
  const hr = d.getHours();
  const g = hr < 5 ? 'İyi geceler' : hr < 11 ? 'Günaydın' : hr < 17 ? 'İyi günler' : hr < 22 ? 'İyi akşamlar' : 'İyi geceler';
  const first = (state.settings.account?.name || '').split(' ')[0];
  $('#greeting').textContent = first ? `${g}, ${first}` : g;
}

// ---------- Başlat ----------
let reloadTimer;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => { await reload(); render(); if (dlg().open) refreshSettingsIfNeeded(); }, 30);
}
let lastSettingsSig = '';
function refreshSettingsIfNeeded() {
  const s = state.settings;
  const sig = [s.activeId, s.account?.email, s.phone, s.lastSync, nbName()].join('|');
  if (sig === lastSettingsSig) return;
  const activeChanged = lastSettingsSig.split('|')[0] !== s.activeId;
  lastSettingsSig = sig;
  if (dlg().contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // yazarken bozma
  renderSettings();
  if (activeChanged) loadMembers();
}

async function init() {
  state.mode = await detectMode();
  document.body.classList.add('mode-' + state.mode);
  chrome.windows.getCurrent().then((w) => { state.windowId = w.id; }).catch(() => {});

  state.look = await loadLook();
  applyLook(state.look);
  state.bg = await loadBg();
  applyBg();
  state.seen = await loadSeen();
  const { ui } = await chrome.storage.local.get('ui');
  if (ui) Object.assign(state.ui, ui);
  await reload();
  render();

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.goruldu?.newValue) {
      state.seen = { ids: {}, base: {}, ...ch.goruldu.newValue };
      scheduleReload();
    }
    if (area === 'local' && ch.arkaplan) {
      state.bg = { ...BG_DEFAULT, ...(ch.arkaplan.newValue || {}) };
      applyBg();
    }
    if (ch.gorunum?.newValue) {
      state.look = { ...LOOK_DEFAULT, ...ch.gorunum.newValue };
      applyLook(state.look);
      if (dlg().open && !dlg().contains(document.activeElement)) renderSettings();
    }
    if (area !== 'local') return;
    if (ch.settings || Object.keys(ch).some((k) => k.startsWith('nb:'))) scheduleReload();
  });
  document.addEventListener('focusout', () => setTimeout(() => { if (state.pendingRender && !isSticky(document.activeElement)) render(); }));

  $('#nbBtn').addEventListener('click', (e) => notebookMenu(e.currentTarget));
  $('#sendBtn').addEventListener('click', (e) => sendMenu(e.currentTarget));
  $('#newBtn').addEventListener('click', () => { const n = newRecords().length; markSeen(newRecords()); toast(`${n} yeni kayıt görüldü sayıldı`); });
  $('#openSettings').addEventListener('click', () => openSettings());
  $('#openPanel').addEventListener('click', () => {
    // sidePanel.open kullanıcı tıklamasıyla, beklemeden çağrılmalı
    const p = state.windowId != null ? chrome.sidePanel.open({ windowId: state.windowId }) : Promise.reject();
    p.then(() => { if (state.mode === 'popup') window.close(); })
      .catch(() => toast('Yan panel açılamadı; Chrome’un sağ üstündeki yan panel simgesini kullan'));
  });
  $('#openWindow').addEventListener('click', async () => {
    await chrome.windows.create({ url: chrome.runtime.getURL('app.html?mode=window'), type: 'popup', width: 440, height: 760 });
    if (state.mode === 'popup') window.close();
  });
  $('#search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#searchInput').value.trim();
    if (q) location.href = 'https://www.google.com/search?q=' + encodeURIComponent(q);
  });
  $('#settings').addEventListener('click', (e) => { if (e.target === dlg()) dlg().close(); });

  if (location.hash === '#gorunum') { history.replaceState(null, '', location.pathname); openSettings('bg'); }
  if (state.mode === 'tab') { tickClock(); setInterval(tickClock, 10_000); document.title = 'Yeni Sekme'; }
  if (state.mode === 'window') document.title = 'Ortak Defter';

  // Açılışta eşitle (arka plan işi devralır; pencere kapansa da biter)
  if (signedIn()) chrome.runtime.sendMessage({ type: 'sync-now' })?.catch?.(() => {});
  window.addEventListener('online', () => chrome.runtime.sendMessage({ type: 'sync-now' })?.catch?.(() => {}));
}

init();
