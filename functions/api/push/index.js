/* =====================================================================
   /api/push — abonnements Web Push de l'utilisateur
     GET  : appareils abonnés
     POST : enregistre l'abonnement créé par le service worker
            { endpoint, keys: { p256dh, auth } }
   ===================================================================== */

import { HttpError, json, readJson } from "../../../lib/http.js";
import { bumpConfigVersion } from "../../../lib/kv.js";
import { requireUser } from "../../../lib/session.js";
import * as v from "../../../lib/validate.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const devices = await sql.query(
    "select id, user_agent, created_at from push_subscriptions where user_id = $1 order by created_at", [user.id]);
  return json({ devices });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const b = await readJson(context.request);
  const endpoint = v.httpsUrl(b.endpoint, "endpoint");
  if (!endpoint) throw new HttpError(400, "endpoint manquant");
  const p256dh = v.text(b.keys?.p256dh, "p256dh", 200);
  const auth = v.text(b.keys?.auth, "auth", 100);
  const ua = (context.request.headers.get("user-agent") || "").slice(0, 200);

  // Si l'appareil était lié à un autre compte, il passe au compte actuel
  await sql.query(`
    insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) values ($1, $2, $3, $4, $5)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh,
      auth = excluded.auth, user_agent = excluded.user_agent`, [user.id, endpoint, p256dh, auth, ua]);
  await bumpConfigVersion(context.env);
  return json({ ok: true }, 201);
}
