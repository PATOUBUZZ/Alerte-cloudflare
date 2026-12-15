/* =====================================================================
   lib/kv.js — Signal de changement pour le moteur (Cloudflare KV).

   POURQUOI : sur le plan gratuit, Neon offre 100 CU-heures par mois.
   Si le moteur interrogeait Neon chaque minute pour voir s'il y a de
   nouvelles alertes, la base ne dormirait jamais (~180 CU-h/mois).

   SOLUTION : à chaque modification utile au moteur (alerte, clé API,
   canal de notification…), l'API écrit un simple numéro de version dans
   KV. Le moteur lit ce numéro via /api/engine/version (lecture KV, sans
   toucher Neon) et ne recharge la base que lorsqu'il a changé.
   ===================================================================== */

export async function bumpConfigVersion(env) {
  if (!env.CONFIG_KV) return;
  try {
    await env.CONFIG_KV.put("config_version", String(Date.now()));
  } catch (err) {
    // Quota d'écriture KV dépassé : le moteur rechargera quand même
    // lors de son rafraîchissement périodique (30 min par défaut).
    console.warn("KV indisponible :", err?.message);
  }
}

export async function getConfigVersion(env) {
  return (await env.CONFIG_KV?.get("config_version")) || "0";
}

export async function setHeartbeat(env, info) {
  await env.CONFIG_KV?.put("engine_heartbeat", JSON.stringify({ ...info, at: new Date().toISOString() }));
}

/** key : "engine_heartbeat" (moteur officiel) ou "engine_heartbeat_cloud" (moteur Cloudflare en observation) */
export async function getHeartbeat(env, key = "engine_heartbeat") {
  const raw = await env.CONFIG_KV?.get(key);
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}
