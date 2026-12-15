/* =====================================================================
   api.js — Appels à l'API (Cloudflare Pages Functions, même domaine).

   Remplace supabase-js : le navigateur ne parle jamais directement à
   Neon. Le cookie de session (HttpOnly) est envoyé automatiquement.
   L'en-tête X-Requested-With sert de protection CSRF côté serveur.
   ===================================================================== */

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(method, path, body) {
  const options = {
    method,
    credentials: "same-origin",
    headers: { "x-requested-with": "fetch" },
  };
  if (body !== undefined) {
    options.headers["content-type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  const res = await fetch(`/api${path}`, options);
  const data = await res.json().catch(() => ({}));

  if (res.status === 401 && !location.pathname.endsWith("index.html") && location.pathname !== "/") {
    location.replace("index.html");   // session expirée → reconnexion
  }
  if (!res.ok) throw new ApiError(res.status, data.error || `Erreur ${res.status}`);
  return data;
}

export const get = (path) => api("GET", path);
export const post = (path, body = {}) => api("POST", path, body);
export const patch = (path, body) => api("PATCH", path, body);
export const put = (path, body = {}) => api("PUT", path, body);
export const del = (path) => api("DELETE", path);
