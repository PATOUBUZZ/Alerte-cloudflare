/* =====================================================================
   /api/admin/broadcasts — notifications MANUELLES de l'administrateur
     GET  : 30 derniers envois (statut, nombre de destinataires, échecs)
     POST : { title, message, target: "all"|"subscribers"|"user",
              user_id?, channels: { telegram, webpush, webhook } }

   1. Le message est déposé tout de suite dans la messagerie du site de
      chaque destinataire (cloche 🔔), même si le moteur est arrêté.
   2. Les canaux externes (Telegram, notification du téléphone, webhook)
      sont envoyés par le moteur Python, qui voit la demande en ≈ 20 s.
      Les préférences de chaque utilisateur sont respectées : un canal
      qu'il a désactivé ne reçoit rien.
   ===================================================================== */

import { one } from "../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../lib/http.js";
import { bumpConfigVersion } from "../../../../lib/kv.js";
import { requireAdmin } from "../../../../lib/session.js";
import * as v from "../../../../lib/validate.js";

// Condition SQL qui sélectionne les destinataires de chaque cible
const TARGET_SQL = {
  all: "p.is_active",
  subscribers: `p.is_active and (p.role = 'admin' or (p.strategy_access
                and (p.strategy_access_until is null or p.strategy_access_until > now())))`,
  user: "p.is_active and p.id = $5",
};

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const broadcasts = await sql.query(`
    select b.id, b.title, b.message, b.target, b.channels, b.status, b.recipients, b.sent_count,
           b.failed_count, b.error, b.created_at, b.sent_at, t.email as target_email, a.email as author_email
    from broadcasts b
    left join profiles t on t.id = b.target_user_id
    left join profiles a on a.id = b.created_by
    order by b.created_at desc limit 30`);
  return json({ broadcasts });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  const admin = await requireAdmin(context, sql);
  const b = await readJson(context.request);

  const title = v.text(b.title, "Titre", 80);
  const message = v.text(b.message, "Message", 1000);
  const target = v.oneOf(b.target, "Destinataires", ["all", "subscribers", "user"]);
  const userId = target === "user" ? v.uuid(b.user_id, "Utilisateur") : null;
  const c = b.channels || {};
  const channels = { telegram: c.telegram === true, webpush: c.webpush === true, webhook: c.webhook === true };
  const external = channels.telegram || channels.webpush || channels.webhook;

  // 1) Le message, avec le nombre de destinataires
  const params = [admin.id, title, message, target, userId, JSON.stringify(channels), external ? "pending" : "sent"];
  const row = await one(sql, `
    insert into broadcasts (created_by, title, message, target, target_user_id, channels, status, recipients, sent_at)
    values ($1, $2, $3, $4, $5, $6::jsonb, $7,
            (select count(*) from profiles p where ${TARGET_SQL[target]}),
            case when $7 = 'sent' then now() end)
    returning id, recipients`, params);
  if (!row.recipients) {
    await sql.query("update broadcasts set status = 'error', error = 'Aucun destinataire' where id = $1", [row.id]);
    throw new HttpError(400, "Aucun destinataire actif pour cette cible");
  }

  // 2) Messagerie interne du site : un message par destinataire
  await sql.query(`
    insert into user_notifications (user_id, broadcast_id, kind, title, body)
    select p.id, $1, 'manual', $2, $3 from profiles p where ${TARGET_SQL[target].replace("$5", "$4")}`,
    target === "user" ? [row.id, title, message, userId] : [row.id, title, message]);

  if (external) await bumpConfigVersion(context.env); // le moteur envoie les canaux externes
  return json({ id: row.id, recipients: row.recipients }, 201);
}
