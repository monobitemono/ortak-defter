// Ortak Defter — Google Drive bağlantısı
// Chrome'da oturum açılmış Google hesabı üzerinden (chrome.identity) token alınır.

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const FILE_PREFIX = 'Ortak Defter — ';
const FILE_FIELDS = 'id,name,ownedByMe,shared,owners(displayName,emailAddress),modifiedTime,capabilities(canShare,canEdit)';

export class DriveError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function getToken(interactive = false) {
  try {
    const r = await chrome.identity.getAuthToken({ interactive });
    return typeof r === 'string' ? r : r?.token || null;
  } catch (e) {
    if (interactive) throw e;
    return null;
  }
}

export async function signOut() {
  try {
    const t = await getToken(false);
    // Not: Google tarafında izni iptal etmiyoruz; ederse diğer bilgisayarlardaki
    // eşitleme de dururdu. Yalnızca bu bilgisayardaki token önbelleği temizlenir.
    if (t) await chrome.identity.removeCachedAuthToken({ token: t });
    await chrome.identity.clearAllCachedAuthTokens?.();
  } catch (_) { /* yoksay */ }
}

async function call(path, { method = 'GET', body, headers = {}, base = API, raw = false, retry = true } = {}) {
  const token = await getToken(false);
  if (!token) throw new DriveError('Google hesabına giriş yapılmamış', 401);
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, ...headers },
    body,
  });
  if (res.status === 401 && retry) {
    await chrome.identity.removeCachedAuthToken({ token });
    return call(path, { method, body, headers, base, raw, retry: false });
  }
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error?.message || msg; } catch (_) {}
    throw new DriveError(msg, res.status);
  }
  if (raw) return res;
  if (res.status === 204) return null;
  return res.json();
}

const q = (o) => new URLSearchParams(o).toString();

export async function whoami() {
  const r = await call('/about?' + q({ fields: 'user(displayName,emailAddress)' }));
  return { email: r.user.emailAddress, name: r.user.displayName };
}

// Kullanıcının kendi defterleri + onunla paylaşılan defterler
export async function listNotebooks() {
  const r = await call('/files?' + q({
    q: `name contains '${FILE_PREFIX.trim()}' and mimeType = 'application/json' and trashed = false`,
    fields: `files(${FILE_FIELDS})`,
    orderBy: 'modifiedTime desc',
    pageSize: '50',
  }));
  return (r.files || []).map(toInfo);
}

export async function getInfo(id) {
  return toInfo(await call(`/files/${id}?` + q({ fields: FILE_FIELDS })));
}

function toInfo(f) {
  const o = f.owners?.[0] || {};
  return {
    id: f.id,
    name: f.name.replace(FILE_PREFIX, '').replace(/\.json$/i, ''),
    ownedByMe: !!f.ownedByMe,
    owner: o.displayName || o.emailAddress || '',
    ownerEmail: o.emailAddress || '',
    canShare: !!f.capabilities?.canShare,
    canEdit: f.capabilities?.canEdit !== false,
    shared: !!f.shared,
    modifiedTime: f.modifiedTime,
  };
}

export async function createFile(name, data) {
  const boundary = 'odb' + Math.random().toString(36).slice(2);
  const meta = {
    name: FILE_PREFIX + name + '.json',
    mimeType: 'application/json',
    description: 'Ortak Defter Chrome eklentisinin verisi. Elle düzenlemeyin; silerseniz defter silinir.',
    appProperties: { ortakDefter: '1' },
  };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(data, null, 1)}\r\n` +
    `--${boundary}--`;
  const f = await call('/files?' + q({ uploadType: 'multipart', fields: FILE_FIELDS }), {
    base: UPLOAD, method: 'POST', body,
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
  });
  return toInfo(f);
}

export async function download(id) {
  try {
    const res = await call(`/files/${id}?alt=media`, { raw: true });
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text);
  } catch (e) {
    if (e instanceof SyntaxError) throw new DriveError('Drive dosyası bozuk görünüyor', 422);
    throw e;
  }
}

export async function upload(id, data) {
  return call(`/files/${id}?` + q({ uploadType: 'media', fields: 'id' }), {
    base: UPLOAD, method: 'PATCH',
    body: JSON.stringify(data, null, 1),
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  });
}

export async function rename(id, name) {
  return call(`/files/${id}?fields=id`, {
    method: 'PATCH',
    body: JSON.stringify({ name: FILE_PREFIX + name + '.json' }),
    headers: { 'Content-Type': 'application/json' },
  });
}

// ---------- Paylaşım (ortak kullanıcılar) ----------
export async function listMembers(id) {
  const r = await call(`/files/${id}/permissions?` + q({
    fields: 'permissions(id,type,role,emailAddress,displayName)',
  }));
  return (r.permissions || []).filter((p) => p.type === 'user');
}

export async function addMember(id, email, message, notify = true) {
  const params = { sendNotificationEmail: String(!!notify), fields: 'id,emailAddress,role,displayName' };
  if (notify && message) params.emailMessage = message;
  return call(`/files/${id}/permissions?` + q(params), {
    method: 'POST',
    body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: email }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function removeMember(id, permissionId) {
  return call(`/files/${id}/permissions/${permissionId}`, { method: 'DELETE' });
}

// ---------- Fotoğraflar ----------
export async function createFolder(name) {
  return call('/files?fields=id', {
    method: 'POST',
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', appProperties: { ortakDefter: 'foto' } }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function uploadImage(blob, name, folderId) {
  const boundary = 'odi' + Math.random().toString(36).slice(2);
  const meta = { name, mimeType: blob.type || 'image/jpeg', ...(folderId ? { parents: [folderId] } : {}) };
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${meta.mimeType}\r\n\r\n`, blob, `\r\n--${boundary}--`,
  ]);
  return call('/files?uploadType=multipart&fields=id', {
    base: UPLOAD, method: 'POST', body,
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
  });
}

export async function downloadBlob(id) {
  const res = await call(`/files/${id}?alt=media`, { raw: true });
  return res.blob();
}

export async function trashFile(id) {
  return call(`/files/${id}?fields=id`, {
    method: 'PATCH', body: JSON.stringify({ trashed: true }), headers: { 'Content-Type': 'application/json' },
  });
}

export const driveLink = (id) => `https://drive.google.com/file/d/${id}/view`;
