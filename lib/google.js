/* =====================================================================
   lib/google.js — Vérification du jeton "Se connecter avec Google".

   Le bouton Google (Google Identity Services) renvoie au navigateur un
   ID token (JWT signé RS256 par Google). Le navigateur l'envoie à
   /api/auth/google, qui le vérifie ICI avant de créer la session :
     1. signature avec les clés publiques de Google (JWKS) ;
     2. émetteur = accounts.google.com ;
     3. audience = NOTRE client ID (sinon un jeton d'un autre site passerait) ;
     4. non expiré, e-mail vérifié.
   ===================================================================== */

import { HttpError } from "./http.js";

const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["accounts.google.com", "https://accounts.google.com"];

let jwksCache = { keys: null, expires: 0 };

function b64urlToBytes(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function decodePart(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

async function getJwks(fetchImpl) {
  if (jwksCache.keys && Date.now() < jwksCache.expires) return jwksCache.keys;
  const res = await fetchImpl(JWKS_URL);
  if (!res.ok) throw new HttpError(502, "Clés Google indisponibles");
  const { keys } = await res.json();
  // Google indique la durée de validité dans Cache-Control (max-age)
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") || "")?.[1] || 3600);
  jwksCache = { keys, expires: Date.now() + maxAge * 1000 };
  return keys;
}

export function resetJwksCache() {
  jwksCache = { keys: null, expires: 0 };
}

/**
 * Vérifie un ID token Google et renvoie ses informations utiles.
 * fetchImpl est injectable pour les tests.
 */
export async function verifyGoogleIdToken(token, clientId, fetchImpl = fetch) {
  // Tolère les espaces ou guillemets copiés par erreur dans la variable Cloudflare
  clientId = String(clientId || "").trim().replace(/^["']|["']$/g, "");
  if (!clientId) throw new HttpError(500, "GOOGLE_CLIENT_ID manquant");
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new HttpError(401, "Jeton Google invalide");

  let header, payload;
  try {
    header = decodePart(parts[0]);
    payload = decodePart(parts[1]);
  } catch {
    throw new HttpError(401, "Jeton Google illisible");
  }
  if (header.alg !== "RS256") throw new HttpError(401, "Algorithme refusé");

  const jwk = (await getJwks(fetchImpl)).find((k) => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, "Clé de signature inconnue");

  const key = await crypto.subtle.importKey(
    "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new HttpError(401, "Signature Google invalide");

  const now = Math.floor(Date.now() / 1000);
  if (!ISSUERS.includes(payload.iss)) throw new HttpError(401, "Émetteur invalide");
  if (payload.aud !== clientId) throw new HttpError(401, "Jeton destiné à une autre application");
  if (typeof payload.exp !== "number" || payload.exp < now - 30) throw new HttpError(401, "Jeton expiré");
  if (!payload.email || payload.email_verified !== true) throw new HttpError(401, "E-mail Google non vérifié");

  return {
    sub: payload.sub,
    email: String(payload.email).toLowerCase(),
    name: payload.name || null,
    picture: payload.picture || null,
  };
}
