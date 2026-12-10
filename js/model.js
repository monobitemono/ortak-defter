// Ortak Defter — veri modeli, yerel depolama ve birleştirme (merge)
// Her liste ve her madde kendi "updatedAt" zamanını taşır. Farklı bilgisayarlardan
// ya da aile üyelerinden gelen değişiklikler kayıt kayıt birleştirilir; aynı kayıtta
// çakışma olursa en son değiştirilen kazanır. Silinenler "deleted" işaretiyle tutulur.

export const APP_ID = 'ortak-defter';
export const SCHEMA = 1;
export const TOMBSTONE_DAYS = 30;

export const LIST_TYPES = {
  todo: { icon: '✅', label: 'Yapılacaklar', def: 'Yapılacaklar' },
  shopping: { icon: '🛒', label: 'Alışveriş', def: 'Alışveriş Listesi' },
  note: { icon: '📝', label: 'Not', def: 'Not' },
};

export const COLORS = ['sun', 'peach', 'rose', 'lilac', 'sky', 'mint'];

export const DEFAULT_SETTINGS = {
  activeId: 'local',     // 'local' = henüz giriş yapılmadı, yalnızca bu bilgisayarda
  account: null,         // { email, name }
  notebooks: [],         // Drive'da bulunan defterler [{id,name,ownedByMe,owner,canShare}]
  phone: '',             // WhatsApp "telefonuma gönder" için
  lastSync: 0,
  syncState: 'idle',     // idle | syncing | ok | error | offline | signed-out
  syncError: '',
};

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const now = () => Date.now();

// ---------- Ayarlar ----------
export async function getSettings() {
  const r = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(r.settings || {}) };
}
export async function setSettings(patch) {
  const s = await getSettings();
  const next = { ...s, ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

// ---------- Defter ----------
export function starterNotebook(name = 'Defterim') {
  // Başlangıç listeleri sabit kimlikli ve updatedAt=1: böylece iki bilgisayarda
  // ilk kurulumda çift liste oluşmaz ve gerçek bir değişiklik her zaman kazanır.
  return {
    app: APP_ID,
    schema: SCHEMA,
    meta: { name, updatedAt: 1 },
    lists: [
      { id: 'starter-todo', type: 'todo', title: 'Yapılacaklar', color: 'sun', order: 1, note: '', updatedAt: 1, items: [] },
      { id: 'starter-shop', type: 'shopping', title: 'Market Listesi', color: 'mint', order: 2, note: '', updatedAt: 1, items: [] },
      { id: 'starter-note', type: 'note', title: 'Notlar', color: 'sky', order: 3, note: '', updatedAt: 1, items: [] },
    ],
  };
}

export function emptyNotebook(name = '') {
  return { app: APP_ID, schema: SCHEMA, meta: { name, updatedAt: 0 }, lists: [] };
}

const nbKey = (id) => 'nb:' + id;

export async function getNotebook(id) {
  const k = nbKey(id);
  const r = await chrome.storage.local.get(k);
  return r[k] || (id === 'local' ? starterNotebook() : null);
}
export async function saveNotebook(id, nb) {
  await chrome.storage.local.set({ [nbKey(id)]: normalize(nb) });
}
export async function removeNotebook(id) {
  await chrome.storage.local.remove(nbKey(id));
}

// Etkin deftere bir değişiklik uygula (her zaman depodaki en güncel hali üzerinden)
export async function mutate(fn, id) {
  const s = await getSettings();
  const nbId = id || s.activeId;
  const nb = (await getNotebook(nbId)) || emptyNotebook();
  fn(nb);
  await saveNotebook(nbId, nb);
  try { chrome.runtime.sendMessage({ type: 'sync-soon' })?.catch?.(() => {}); } catch (_) { /* alıcı yok */ }
  return nb;
}

// ---------- Liste / madde işlemleri ----------
export function liveLists(nb) {
  return (nb?.lists || []).filter((l) => !l.deleted);
}
export function liveItems(list) {
  return (list.items || []).filter((i) => !i.deleted);
}
export function findList(nb, id) {
  return nb.lists.find((l) => l.id === id);
}

export function addList(nb, type, title, opts = {}) {
  const maxOrder = Math.max(0, ...nb.lists.map((l) => l.order || 0));
  const list = {
    id: uid(), type, title: title || LIST_TYPES[type].def,
    ...(opts.icon ? { icon: opts.icon } : {}),
    color: opts.color || COLORS[nb.lists.length % COLORS.length],
    order: maxOrder + 1, note: '', updatedAt: now(), createdAt: now(), items: [],
    ...(opts.by ? { by: opts.by } : {}),
  };
  nb.lists.push(list);
  return list;
}
export function updateList(nb, id, patch) {
  const l = findList(nb, id);
  if (!l) return;
  Object.assign(l, patch, { updatedAt: now() });
}
export function deleteList(nb, id) {
  updateList(nb, id, { deleted: true }); // geri alınabilsin diye içerik korunur, 30 gün sonra temizlenir
}
export function addItem(nb, listId, text, by = '') {
  const l = findList(nb, listId);
  if (!l || !text.trim()) return;
  const maxOrder = Math.max(0, ...(l.items || []).map((i) => i.order || 0));
  const it = { id: uid(), text: text.trim(), done: false, order: maxOrder + 1, updatedAt: now(), createdAt: now() };
  if (by) it.by = by;
  l.items.push(it);
  return it;
}

// ---------- Tarih, tekrar, kişi ----------
// item.due: zaman damgası (ms). item.allDay: true ise yalnızca gün seçilmiştir (09:00'da hatırlatılır).
// item.repeat: 'daily' | 'weekly' | 'monthly' | 'yearly'. item.assignee: kişinin e-postası.
export const REPEATS = { daily: 'Her gün', weekly: 'Her hafta', monthly: 'Her ay', yearly: 'Her yıl' };
export const ALLDAY_HOUR = 9;

export function remindAt(it) {
  if (!it.due) return null;
  const base = it.allDay ? it.due + ALLDAY_HOUR * 3600e3 : it.due;
  return it.snooze && it.snooze > base ? it.snooze : base; // "1 saat sonra" ertelemesi
}

function addPeriod(ts, rep, anchorDay) {
  const d = new Date(ts);
  const day = anchorDay || d.getDate();
  if (rep === 'daily') d.setDate(day + 1);
  else if (rep === 'weekly') d.setDate(day + 7);
  else if (rep === 'monthly' || rep === 'yearly') {
    d.setDate(1);
    if (rep === 'monthly') d.setMonth(d.getMonth() + 1); else d.setFullYear(d.getFullYear() + 1);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last)); // 31 → ayın son günü, 29 Şubat → 28 Şubat
  } else return null;
  return d.getTime();
}

// Tekrarlayan maddenin bir sonraki tarihi (geçmişte kalmışsa bugünden sonrasına kadar ilerletir)
export function nextDue(due, rep, after = now(), anchorDay) {
  let n = addPeriod(due, rep, anchorDay);
  for (let i = 0; n !== null && n <= after - (12 * 3600e3) && i < 2000; i++) n = addPeriod(n, rep, anchorDay);
  return n;
}

// İşaretle: tekrarlayan madde bir sonraki tarihe kurulur, diğerleri tamamlanır
export function completeItem(nb, listId, itemId, by = '') {
  const l = findList(nb, listId);
  const it = l?.items.find((i) => i.id === itemId);
  if (!it) return null;
  if (it.repeat && it.due) {
    const next = nextDue(it.due, it.repeat, now(), it.repeatDay);
    Object.assign(it, { due: next, done: false, snooze: 0, lastDone: now(), doneBy: by, updatedAt: now() });
    return next;
  }
  Object.assign(it, { done: true, snooze: 0, doneBy: by, doneAt: now(), updatedAt: now() });
  return null;
}
export function uncompleteItem(nb, listId, itemId) {
  updateItem(nb, listId, itemId, { done: false, doneBy: '' });
}

// Kaydın oluşturulma zamanı (eski kayıtlarda kimliğin başındaki zaman damgasından)
export function createdAt(r) {
  if (r.createdAt) return r.createdAt;
  const t = parseInt(String(r.id).slice(0, 8), 36);
  return t > 1.5e12 && t < 4e12 ? t : 0;
}

// Bağlantıyı düzelt: "trendyol.com/x" → "https://trendyol.com/x"
export function normalizeUrl(u) {
  u = (u || '').trim();
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  try { const x = new URL(u); return /^(https?|mailto|tel):$/.test(x.protocol) ? x.href : ''; } catch (_) { return ''; }
}

export function setPerson(nb, email, name) {
  if (!email) return false;
  const p = nb.people?.[email];
  const nm = (name || email.split('@')[0]).trim();
  if (p && p.name === nm) return false;
  nb.people = { ...(nb.people || {}), [email]: { name: nm, updatedAt: now() } };
  return true;
}
export function firstName(nb, email) {
  const n = nb?.people?.[email]?.name || (email || '').split('@')[0];
  return n.split(/\s+/)[0];
}
export function updateItem(nb, listId, itemId, patch) {
  const l = findList(nb, listId);
  const it = l?.items.find((i) => i.id === itemId);
  if (!it) return;
  Object.assign(it, patch, { updatedAt: now() });
}
export function deleteItem(nb, listId, itemId) {
  updateItem(nb, listId, itemId, { deleted: true });
}
// Liste türünü değiştir: not ↔ yapılacak/alışveriş listesi
export function convertList(nb, id, type) {
  const l = findList(nb, id);
  if (!l || l.type === type) return;
  if (l.type === 'note') {
    const lines = (l.note || '').split(/\r?\n/)
      .map((s) => s.replace(/^\s*([-*•▫️✔️☐☑✓]|\d+[.)])\s*/u, '').trim()).filter(Boolean);
    let o = Math.max(0, ...(l.items || []).filter((i) => !i.deleted).map((i) => i.order || 0));
    for (const text of lines) l.items.push({ id: uid(), text, done: false, order: ++o, updatedAt: now(), createdAt: now() });
    l.note = '';
  } else if (type === 'note') {
    const items = liveItems(l);
    l.note = items.map((i) => (i.done ? '✓ ' : '') + i.text + (i.link ? ' ' + i.link : '')).join('\n');
    const photos = items.flatMap((i) => i.photos || []);
    if (photos.length) l.photos = [...(l.photos || []), ...photos];
    for (const i of items) Object.assign(i, { deleted: true, updatedAt: now() });
  }
  Object.assign(l, { type, updatedAt: now() });
}

// Bir listeyi başka deftere taşımak için kopya (aynı kimlik) — eskisine silindi işareti konur
export function cloneListInto(nb, list, order) {
  const copy = JSON.parse(JSON.stringify(list));
  Object.assign(copy, { deleted: false, order, updatedAt: now() });
  for (const i of copy.items || []) i.updatedAt = now();
  const idx = nb.lists.findIndex((l) => l.id === list.id);
  if (idx >= 0) nb.lists[idx] = copy; else nb.lists.push(copy);
}
export function insertItemCopy(nb, listId, item) {
  const l = findList(nb, listId);
  if (!l) return;
  const maxOrder = Math.max(0, ...(l.items || []).filter((i) => !i.deleted).map((i) => i.order || 0));
  const copy = { ...JSON.parse(JSON.stringify(item)), deleted: false, order: maxOrder + 1, updatedAt: now() };
  const idx = l.items.findIndex((i) => i.id === item.id);
  if (idx >= 0) l.items[idx] = copy; else l.items.push(copy);
}

export const MARKERS = { check: '☑', number: '1.', bullet: '•', dash: '–' };

// Maddeyi başka listeye taşı (aynı kimlikle; eski yerinde silindi işareti kalır, böylece eşitleme doğru birleşir)
export function moveItem(nb, fromId, itemId, toId) {
  const from = findList(nb, fromId), to = findList(nb, toId);
  const it = from?.items.find((i) => i.id === itemId);
  if (!it || !to || from === to) return false;
  const maxOrder = Math.max(0, ...(to.items || []).filter((i) => !i.deleted).map((i) => i.order || 0));
  const copy = { ...it, deleted: false, order: maxOrder + 1, updatedAt: now() };
  const existing = to.items.findIndex((i) => i.id === itemId);
  if (existing >= 0) to.items[existing] = copy; else to.items.push(copy);
  Object.assign(it, { deleted: true, updatedAt: now() });
  return true;
}

export function clearDone(nb, listId) {
  const l = findList(nb, listId);
  if (!l) return;
  for (const it of l.items) if (it.done && !it.deleted) Object.assign(it, { deleted: true, updatedAt: now() });
}

// ---------- Birleştirme ----------
const newer = (a, b) => (!a ? b : !b ? a : (b.updatedAt || 0) > (a.updatedAt || 0) ? b : a);

export function mergeNotebooks(local, remote) {
  if (!remote) return normalize(local);
  if (!local) return normalize(remote);
  const out = {
    app: APP_ID,
    schema: SCHEMA,
    meta: { ...newer(local.meta, remote.meta) },
    links: mergeLinks(local.links, remote.links),
    people: mergeLinks(local.people, remote.people),
    lists: [],
  };
  const byId = new Map();
  for (const src of [remote.lists || [], local.lists || []]) {
    for (const l of src) {
      const prev = byId.get(l.id);
      if (!prev) { byId.set(l.id, { meta: l, items: new Map((l.items || []).map((i) => [i.id, i])) }); continue; }
      prev.meta = newer(prev.meta, l);
      for (const it of l.items || []) prev.items.set(it.id, newer(prev.items.get(it.id), it));
    }
  }
  for (const { meta, items } of byId.values()) {
    const { items: _drop, ...rest } = meta;
    out.lists.push({ ...rest, items: [...items.values()] });
  }
  return normalize(out);
}

// Uygulama adresleri (mağaza linki, telefon adresi): davet mesajında kullanılır
function mergeLinks(a = {}, b = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = newer(a[k], b[k]);
  return out;
}
export function setLink(nb, key, url) {
  if (!url || nb.links?.[key]?.url === url) return false;
  nb.links = { ...(nb.links || {}), [key]: { url, updatedAt: now() } };
  return true;
}

// Sıralama + eski silinmiş kayıtları temizleme; sonuç her zaman aynı biçimde çıkar
export function normalize(nb) {
  const cutoff = now() - TOMBSTONE_DAYS * 864e5;
  const keep = (r) => !(r.deleted && (r.updatedAt || 0) < cutoff);
  const byOrder = (a, b) => (a.order || 0) - (b.order || 0) || (a.id < b.id ? -1 : 1);
  return {
    app: APP_ID,
    schema: SCHEMA,
    meta: nb.meta || { name: 'Defterim', updatedAt: 1 },
    links: nb.links || {},
    people: nb.people || {},
    lists: (nb.lists || []).filter(keep).sort(byOrder).map((l) => ({
      ...l,
      items: (l.items || []).filter(keep).sort(byOrder),
    })),
  };
}

export const sameNotebook = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

// ---------- WhatsApp ----------
export function listToText(list, opts = {}) {
  const t = LIST_TYPES[list.type] || LIST_TYPES.todo;
  const lines = [`${list.icon || t.icon} *${list.title}*`];
  if (list.type === 'note') {
    lines.push(list.note || '');
  } else {
    const items = liveItems(list);
    const open = items.filter((i) => !i.done);
    const done = items.filter((i) => i.done);
    const mk = list.marker || 'check';
    const pre = (n) => (mk === 'number' ? `${n}.` : mk === 'bullet' ? '•' : mk === 'dash' ? '-' : '▫️');
    open.forEach((i, n) => lines.push(`${pre(n + 1)} ${i.text}${i.link ? ' — ' + i.link : ''}`));
    if (opts.withDone !== false) for (const i of done) lines.push(`✔️ ~${i.text}~`);
    if (!items.length) lines.push('(boş liste)');
    else if (!open.length && opts.withDone === false) lines.push('(hepsi tamamlandı ✔️)');
  }
  return lines.join('\n');
}

export function normalizePhone(p) {
  let d = (p || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = '9' + d;   // 05xx… → 905xx…
  if (d.length === 10 && d.startsWith('5')) d = '90' + d;  // 5xx…  → 905xx…
  return d;
}

export function whatsappUrl(text, phone) {
  const p = normalizePhone(phone);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}
