/**
 * Tiny fetch client for the HomeHub REST API (/api/v1). Cookie session + CSRF header are handled here.
 * Modules import { api } and call api.get<T>('/hello/notes'). For uploads use api.upload().
 */
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Listener = () => void;
let onUnauthorized: Listener = () => {};
export const setUnauthorizedHandler = (fn: Listener) => { onUnauthorized = fn; };

async function request<T>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api/v1${path}`, {
    method, credentials: 'same-origin', ...init,
    headers: { 'X-Requested-With': 'homehub', ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized();
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json(); msg = j.message ?? j.error ?? msg; } catch { /* not json */ }
    throw new ApiError(res.status, msg);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
  /** Upload a file linked to any record: api.upload(file, 'bill', 42). Download via /api/v1/attachments/:id/download. */
  upload: (file: File, entityType: string, entityId: string | number, visibility: 'shared' | 'private' = 'shared') => {
    const f = new FormData();
    f.append('entityType', entityType); f.append('entityId', String(entityId)); f.append('visibility', visibility); f.append('file', file);
    return request<{ id: number; filename: string }>('POST', '/attachments', f);
  },
};
export const attachmentUrl = (id: number, download = false) => `/api/v1/attachments/${id}/download${download ? '?download=true' : ''}`;
