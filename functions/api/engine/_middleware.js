/* =====================================================================
   functions/api/engine/_middleware.js — routes réservées au moteur Python.
   Authentification par jeton : en-tête "Authorization: Bearer <ENGINE_TOKEN>".
   Ces routes ne touchent JAMAIS Neon (uniquement KV) : la base peut dormir.
   ===================================================================== */

import { safeEqual } from "../../../lib/crypto.js";
import { json } from "../../../lib/http.js";

export async function onRequest(context) {
  const token = (context.request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!context.env.ENGINE_TOKEN || !safeEqual(token, context.env.ENGINE_TOKEN)) {
    return json({ error: "Jeton moteur invalide" }, 401);
  }
  return context.next();
}
