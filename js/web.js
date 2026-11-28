// Ortak Defter — telefon/web sürümünün başlangıcı (eklentideki arka plan işinin karşılığı)
import * as S from './sync.js';

let timer = null;
async function run() {
  const r = await S.syncNow();
  if (r?.again) { clearTimeout(timer); timer = setTimeout(run, 500); }
}
window.__odOnMessage = (msg) => {
  if (msg?.type === 'sync-soon') { clearTimeout(timer); timer = setTimeout(run, 1200); }
  if (msg?.type === 'sync-now') run();
};

// Token süresi dolmuşsa önce Google'dan sessizce yenisini al (sayfa kısa süre yönlenir)
if (!window.__odMaybeRenew()) {
  await import('./app.js');

  // Google'dan ilk girişle dönüldüyse girişi tamamla
  if (localStorage.getItem('od:_pendingSignIn')) {
    localStorage.removeItem('od:_pendingSignIn');
    S.signIn().catch((e) => console.error('Giriş tamamlanamadı', e));
  }

  setInterval(() => { if (!document.hidden) run(); }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!window.__odMaybeRenew()) run();
  });
  window.addEventListener('online', () => run());

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}
