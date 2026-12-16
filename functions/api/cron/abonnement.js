/* =====================================================================
   /api/cron/abonnement — réveil externe des tâches de l'abonnement
   (rappels, vérifications, performances). À appeler toutes les 2 à 3 h
   avec l'en-tête  Authorization: Bearer <ENGINE_TOKEN>  (cron-job.org).
   ===================================================================== */

import { safeEqual } from "../../../lib/crypto.js";
import { json } from "../../../lib/http.js";
import { lancerTaches } from "../../../lib/taches.js";

async function executer(context) {
  const jeton = (context.request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!context.env.ENGINE_TOKEN || !safeEqual(jeton, context.env.ENGINE_TOKEN)) {
    return json({ error: "Jeton invalide" }, 401);
  }
  const bilan = await lancerTaches(context.data.sql, context.env, { force: true });
  return json({ ok: true, ...bilan });
}

export const onRequestGet = executer;
export const onRequestPost = executer;
