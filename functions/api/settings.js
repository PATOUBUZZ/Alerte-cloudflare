/* =====================================================================
   PATCH /api/settings — préférences de notification de l'utilisateur.
   Seuls ces champs sont modifiables : rôle, accès, limites restent
   réservés à l'admin (/api/admin/users/:id).
   { telegram_unlink: true } délie le compte Telegram.
   { theme: "bleu-vert" | "classique" } mémorise le thème de l'interface.
   ===================================================================== */

import { buildSet, one } from "../../lib/db.js";
import { HttpError, json, readJson } from "../../lib/http.js";
import { bumpConfigVersion } from "../../lib/kv.js";
import { publicProfile, requireUser } from "../../lib/session.js";
import * as v from "../../lib/validate.js";

const EDITABLE = ["notify_telegram", "notify_webhook", "notify_webpush", "webhook_url", "webhook_format",
  "telegram_chat_id", "theme"];

export async function onRequestPatch(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const body = await readJson(context.request);
  const fields = v.pick(body, {
    notify_telegram: (x) => v.bool(x, "Telegram"),
    notify_webhook: (x) => v.bool(x, "Webhook"),
    notify_webpush: (x) => v.bool(x, "Web Push"),
    webhook_url: (x) => v.httpsUrl(x, "URL du webhook"),
    webhook_format: (x) => v.oneOf(x, "Format", v.WEBHOOK_FORMATS),
    theme: (x) => v.oneOf(x, "Thème", ["bleu-vert", "classique"]),
  });
  if (body.telegram_unlink === true) fields.telegram_chat_id = null;
  if (fields.notify_webhook && !(fields.webhook_url ?? user.webhook_url)) {
    throw new HttpError(400, "Renseigne d'abord l'URL du webhook");
  }

  const set = buildSet(fields, EDITABLE, 2);
  if (!set) throw new HttpError(400, "Aucune modification");
  const profile = await one(sql, `update profiles set ${set.clause} where id = $1 returning *`, [user.id, ...set.values]);
  await bumpConfigVersion(context.env);
  return json({ profile: publicProfile(profile) });
}
