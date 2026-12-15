/* =====================================================================
   lib/http.js — Réponses JSON, erreurs et lecture du corps des requêtes.
   ===================================================================== */

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

/** Lit un corps JSON (taille limitée) et renvoie un objet. */
export async function readJson(request, maxBytes = 20_000) {
  const type = request.headers.get("content-type") || "";
  if (!type.includes("application/json")) throw new HttpError(415, "Corps JSON attendu");
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, "Requête trop volumineuse");
  try {
    const data = JSON.parse(text || "{}");
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new HttpError(400, "JSON invalide");
  }
}

/**
 * Traduit une erreur PostgreSQL en message lisible :
 *   P0001 = exception levée par un trigger (ex. "Limite atteinte…")
 *   23505 = doublon, 23514/22P02 = valeur refusée, 23503 = référence absente
 */
export function pgErrorToHttp(err) {
  switch (err?.code) {
    case "P0001": return new HttpError(400, err.message);
    case "23505": return new HttpError(409, "Cet élément existe déjà");
    case "23503": return new HttpError(400, "Référence inconnue");
    case "23514":
    case "22P02":
    case "22003": return new HttpError(400, "Valeur invalide");
    default: return null;
  }
}
