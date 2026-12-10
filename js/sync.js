// Ortak Defter — Drive eşitleme
import {
  getSettings, setSettings, getNotebook, saveNotebook, removeNotebook,
  mergeNotebooks, sameNotebook, emptyNotebook, starterNotebook, mutate, now, APP_ID, setLink, setPerson,
} from './model.js';
import * as drive from './drive.js';

// Aynı anda tek eşitleme: popup, yan panel, yeni sekme ve arka plan aynı kilidi paylaşır
export function syncNow() {
  if (globalThis.navigator?.locks) {
    return navigator.locks.request('ortak-defter-sync', { ifAvailable: false }, () => doSync());
  }
  return doSync();
}

export async function signIn() {
  await drive.getToken(true); // Google izin penceresi
  const me = await drive.whoami();
  await setSettings({ account: me, syncState: 'syncing', syncError: '' });
  return syncNow();
}

export async function signOut() {
  await drive.signOut();
  const all = await chrome.storage.local.get(null);
  const nbKeys = Object.keys(all).filter((k) => k.startsWith('nb:'));
  await chrome.storage.local.remove(nbKeys); // bu bilgisayardaki kopyalar silinir, Drive'dakiler durur
  await setSettings({ account: null, activeId: 'local', notebooks: [], syncState: 'signed-out', syncError: '', lastSync: 0 });
}

async function doSync() {
  const s = await getSettings();
  if (!s.account) {
    if (s.syncState !== 'signed-out') await setSettings({ syncState: 'signed-out' });
    return { ok: false };
  }
  if (globalThis.navigator && navigator.onLine === false) {
    await setSettings({ syncState: 'offline' });
    return { ok: false };
  }
  await setSettings({ syncState: 'syncing' });

  try {
    if (!(await drive.getToken(false))) {
      await setSettings({ syncState: 'error', syncError: 'Google oturumu bulunamadı, tekrar giriş yap.' });
      return { ok: false };
    }

    const notebooks = await drive.listNotebooks();
    let id = s.activeId;
    let lost = false;

    // Etkin defter listede yoksa (ör. kodla katılındıysa) doğrudan sor
    if (id !== 'local' && !notebooks.some((n) => n.id === id)) {
      try { notebooks.push(await drive.getInfo(id)); }
      catch (e) { if (e.status === 404 || e.status === 403) { lost = true; id = null; } else throw e; }
    }

    // İlk giriş ya da erişim kaybı: kendi defterini bul veya oluştur
    if (id === 'local' || id === null) {
      const local = s.activeId === 'local' ? await getNotebook('local') : null;
      const mine = notebooks.find((n) => n.ownedByMe);
      if (mine) {
        id = mine.id;
      } else {
        const seed = local || starterNotebook();
        const info = await drive.createFile(seed.meta?.name || 'Defterim', seed);
        notebooks.unshift(info);
        id = info.id;
      }
      if (local) {
        const cached = await getNotebook(id);
        await saveNotebook(id, mergeNotebooks(local, cached));
        await removeNotebook('local');
      }
      await setSettings({ activeId: id });
    }

    // Bütün defterleri eşitle (hepsi tek sayfada gösteriliyor)
    const link = await selfLink();
    let again = false;
    const reachable = [];
    for (const info of notebooks) {
      try {
        if (await syncOne(info, s, link)) again = true;
        reachable.push(info);
      } catch (e) {
        if ((e.status === 404 || e.status === 403) && info.id !== id) continue; // erişim kalkmış defter
        throw e;
      }
    }

    await setSettings({
      notebooks: reachable, lastSync: now(), syncState: 'ok',
      syncError: lost ? 'Önceki deftere artık erişimin yok; kendi defterine geçildi.' : '',
    });
    return { ok: true, again };
  } catch (e) {
    const offline = e instanceof TypeError; // fetch ağ hatası
    await setSettings({
      syncState: offline ? 'offline' : 'error',
      syncError: offline ? '' : friendly(e),
    });
    return { ok: false, error: e };
  }
}

async function syncOne(info, s, link) {
  const id = info.id;
  let remote = await drive.download(id);
  if (remote && remote.app !== APP_ID) remote = null;

  const local = (await getNotebook(id)) || emptyNotebook(info?.name || '');
  const merged = mergeNotebooks(local, remote);
  if (link) setLink(merged, link.key, link.url);
  setPerson(merged, s.account.email, s.account.name); // defteri kullananlar listesi (Kim yapacak?)
  if (!merged.meta.name) merged.meta.name = info?.name || 'Defter';

  if ((!remote || !sameNotebook(merged, remote)) && info?.canEdit !== false) {
    await drive.upload(id, merged);
  }

  // Ağ işlemleri sırasında kullanıcı yazmış olabilir: onu da kat
  const latest = (await getNotebook(id)) || emptyNotebook();
  const final = mergeNotebooks(latest, merged);
  if (!sameNotebook(final, latest)) await saveNotebook(id, final);
  return !sameNotebook(final, merged);
}

// Bu kopyanın adresi: telefon sürümü kendi adresini, mağazadan kurulan eklenti mağaza linkini
// deftere yazar; böylece davet mesajında ikisi de hazır olur.
async function selfLink() {
  const loc = globalThis.location;
  if (loc && /^https?:$/.test(loc.protocol) && loc.hostname !== 'localhost') return { key: 'web', url: loc.origin + loc.pathname };
  try {
    const me = await chrome.management?.getSelf?.();
    if (me?.installType === 'normal') return { key: 'store', url: `https://chromewebstore.google.com/detail/${chrome.runtime.id}` };
  } catch (_) {}
  return null;
}

function friendly(e) {
  if (e.status === 401) return 'Google oturumunun süresi dolmuş. Ayarlar’dan tekrar giriş yap.';
  if (e.status === 403) return 'Drive izni yok ya da Drive API kapalı (kurulum rehberine bak).';
  return e.message || String(e);
}

// ---------- Defter yönetimi ----------
export async function createNotebook(name) {
  const seed = starterNotebook(name);
  seed.meta.updatedAt = now();
  const info = await drive.createFile(name, seed);
  await saveNotebook(info.id, seed);
  const s = await getSettings();
  await setSettings({ activeId: info.id, notebooks: [info, ...s.notebooks] });
  return syncNow();
}

export async function switchNotebook(id) {
  await setSettings({ activeId: id });
  return syncNow();
}

export async function renameNotebook(name) {
  const s = await getSettings();
  await mutate((nb) => { nb.meta = { name, updatedAt: now() }; });
  if (s.activeId !== 'local') {
    const info = s.notebooks.find((n) => n.id === s.activeId);
    if (info?.canEdit !== false) await drive.rename(s.activeId, name).catch(() => {});
    await setSettings({ notebooks: s.notebooks.map((n) => (n.id === s.activeId ? { ...n, name } : n)) });
  }
}
