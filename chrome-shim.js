// Ortak Defter — telefon/web sürümü için "chrome" uyarlayıcısı.
// Eklentinin kodu (app.js, sync.js, drive.js, model.js) hiç değişmeden tarayıcıda çalışsın diye
// kullandığı chrome.* işlevlerini taklit eder: depolama → localStorage, Google girişi → OAuth yönlendirmesi.
(function () {
  'use strict';
  const CFG = window.OD_CONFIG || {};
  const SCOPE = 'https://www.googleapis.com/auth/drive';
  const P = 'od:';         // defter verileri
  const I = 'od:_';        // iç kayıtlar (token vb.)
  const TOKEN = I + 'token';
  const REDIRECT = location.origin + location.pathname;

  // ---------- Depolama ----------
  const listeners = new Set();
  const read = (k) => { const v = localStorage.getItem(P + k); return v == null ? undefined : JSON.parse(v); };
  const keys = () => Object.keys(localStorage).filter((k) => k.startsWith(P) && !k.startsWith(I)).map((k) => k.slice(P.length));
  const emit = (changes) => {
    if (!Object.keys(changes).length) return;
    setTimeout(() => listeners.forEach((fn) => { try { fn(changes, 'local'); } catch (e) { console.error(e); } }));
  };
  // Aynı telefonda iki sekme açıksa birbirini güncellesin
  window.addEventListener('storage', (e) => {
    if (!e.key || !e.key.startsWith(P) || e.key.startsWith(I)) return;
    emit({ [e.key.slice(P.length)]: { oldValue: e.oldValue && JSON.parse(e.oldValue), newValue: e.newValue && JSON.parse(e.newValue) } });
  });
  const local = {
    async get(k) {
      const out = {};
      for (const key of k == null ? keys() : [].concat(k)) { const v = read(key); if (v !== undefined) out[key] = v; }
      return out;
    },
    async set(o) {
      const ch = {};
      for (const [k, v] of Object.entries(o)) { ch[k] = { oldValue: read(k), newValue: v }; localStorage.setItem(P + k, JSON.stringify(v)); }
      emit(ch);
    },
    async remove(ks) {
      const ch = {};
      for (const k of [].concat(ks)) { const old = read(k); if (old !== undefined) { localStorage.removeItem(P + k); ch[k] = { oldValue: old }; } }
      emit(ch);
    },
  };

  // ---------- Google girişi (yönlendirmeli OAuth) ----------
  function storedToken() {
    try {
      const t = JSON.parse(localStorage.getItem(TOKEN));
      if (t && t.exp > Date.now() + 60_000) return t.token;
    } catch (_) {}
    return null;
  }
  function startAuth(silent) {
    const st = Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem(I + 'authState', JSON.stringify({ st, silent: !!silent }));
    const q = new URLSearchParams({
      client_id: CFG.clientId, redirect_uri: REDIRECT, response_type: 'token',
      scope: SCOPE, include_granted_scopes: 'true', state: st,
    });
    const email = read('settings')?.account?.email;
    if (email) q.set('login_hint', email);
    if (silent) q.set('prompt', 'none');
    else q.set('prompt', 'select_account'); // telefonda birden çok Google hesabı varsa hangisiyle girileceğini sor
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
  }
  // Google'dan dönüşte adres çubuğundaki #access_token=… bilgisini al
  (function parseReturn() {
    if (!location.hash.includes('state=')) return;
    const h = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search);
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(I + 'authState')); } catch (_) {}
    if (!saved || saved.st !== h.get('state')) return;
    localStorage.removeItem(I + 'authState');
    if (h.get('access_token')) {
      localStorage.setItem(TOKEN, JSON.stringify({ token: h.get('access_token'), exp: Date.now() + (Number(h.get('expires_in')) || 3600) * 1000 }));
      localStorage.removeItem(I + 'silentFail');
      if (!saved.silent) localStorage.setItem(I + 'pendingSignIn', '1');
    } else if (saved.silent) {
      localStorage.setItem(I + 'silentFail', String(Date.now()));
    }
  })();

  // Google tokenı 1 saat geçerli. Uygulama açılınca süresi dolmuşsa sessizce yenile
  // (Google'a gidip ~1 sn'de geri döner; yeniden şifre sormaz).
  window.__odMaybeRenew = function () {
    const acc = read('settings')?.account;
    if (!acc || !CFG.clientId || storedToken() || navigator.onLine === false) return false;
    const fail = Number(localStorage.getItem(I + 'silentFail')) || 0;
    if (Date.now() - fail < 10 * 60_000) return false;
    if (document.activeElement?.classList?.contains('sticky')) return false;
    startAuth(true);
    return true;
  };

  const open = (url) => { if (!/^chrome:/.test(url)) { const w = window.open(url, '_blank'); if (w) w.opener = null; else location.href = url; } };

  window.chrome = {
    storage: { local, onChanged: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) } },
    identity: {
      async getAuthToken({ interactive } = {}) {
        const t = storedToken();
        if (t) return { token: t };
        if (interactive) {
          if (!CFG.clientId || /^BURAYA/.test(CFG.clientId)) throw new Error('config.js içinde Client ID yok');
          startAuth(false);
          return new Promise(() => {}); // sayfa Google'a gidiyor
        }
        throw new Error('Token yok');
      },
      async removeCachedAuthToken() { localStorage.removeItem(TOKEN); },
      async clearAllCachedAuthTokens() { localStorage.removeItem(TOKEN); },
    },
    runtime: {
      getManifest: () => ({ platform: 'web', oauth2: { client_id: CFG.clientId || 'BURAYA' } }),
      getURL: (p) => new URL(p, location.href).href,
      sendMessage: (msg) => { try { window.__odOnMessage?.(msg); } catch (e) { console.error(e); } return Promise.resolve({ ok: true }); },
    },
    extension: { getViews: () => [] },
    windows: { getCurrent: () => Promise.resolve({ id: 0 }), create: ({ url }) => { open(url); return Promise.resolve(); } },
    sidePanel: { open: () => Promise.reject(new Error('web')) },
    tabs: { create: ({ url }) => { open(url); return Promise.resolve(); } },
  };
})();
