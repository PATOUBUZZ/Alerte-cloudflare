/* =====================================================================
   /api/apikey — clé Twelve Data de l'utilisateur
     GET    : métadonnées (indice ••••xxxx, statut, consommation)
     PUT    : { key, minute_limit, daily_limit } → testée auprès de
              Twelve Data, CHIFFRÉE (AES-256-GCM) puis enregistrée
     DELETE : suppression
   La clé en clair n'est jamais renvoyée au navigateur.
   ===================================================================== */

import { encryptApiKey } from "../../lib/crypto.js";
import { one } from "../../lib/db.js";
import { HttpError, json, readJson } from "../../lib/http.js";
import { bumpConfigVersion } from "../../lib/kv.js";
import { requireUser } from "../../lib/session.js";
import * as v from "../../lib/validate.js";

const META = `key_hint, status, status_message, minute_limit, daily_limit,
              credits_used_today, credits_day::text as credits_day, last_checked_at`;

/** Vérifie la clé auprès de Twelve Data (coût : 1 crédit). */
async function checkKey(key, fetchImpl) {
  try {
    const res = await fetchImpl(`https://api.twelvedata.com/price?symbol=EUR/USD&apikey=${encodeURIComponent(key)}`);
    const data = await res.json();
    if (data.code === 401) throw new HttpError(400, "Clé refusée par Twelve Data (401)");
    if (data.status === "error") return { status: "unverified", message: data.message || null };
    return { status: "valid", message: null };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return { status: "unverified", message: "Vérification impossible, le moteur la refera" };
  }
}

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const key = await one(sql, `select ${META} from api_keys where user_id = $1`, [user.id]);
  return json({ key });
}

export async function onRequestPut(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const b = await readJson(context.request);
  const plain = typeof b.key === "string" ? b.key.trim() : "";
  if (!/^[A-Za-z0-9]{16,64}$/.test(plain)) throw new HttpError(400, "Format de clé API invalide");
  const minute = b.minute_limit === undefined ? 8 : v.int(b.minute_limit, "Crédits par minute", 1, 20000);
  const daily = b.daily_limit === undefined ? 800 : v.int(b.daily_limit, "Crédits par jour", 1, 100000000);

  const check = await checkKey(plain, context.env.__fetch || fetch);
  const cipher = await encryptApiKey(plain, user.id, context.env.KEY_ENCRYPTION_SECRET);

  const key = await one(sql, `
    insert into api_keys (user_id, key_ciphertext, key_hint, status, status_message, minute_limit, daily_limit, last_checked_at)
    values ($1, $2, $3, $4, $5, $6, $7, now())
    on conflict (user_id) do update set key_ciphertext = excluded.key_ciphertext, key_hint = excluded.key_hint,
      status = excluded.status, status_message = excluded.status_message, minute_limit = excluded.minute_limit,
      daily_limit = excluded.daily_limit, last_checked_at = now()
    returning ${META}`,
    [user.id, cipher, `••••${plain.slice(-4)}`, check.status, check.message, minute, daily]);
  await bumpConfigVersion(context.env);
  return json({ key });
}

export async function onRequestDelete(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  await sql.query("delete from api_keys where user_id = $1", [user.id]);
  await bumpConfigVersion(context.env);
  return json({ ok: true });
}
