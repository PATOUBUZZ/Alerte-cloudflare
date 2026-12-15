/* =====================================================================
   POST /api/auth/google  { credential }
   Vérifie le jeton Google, crée ou met à jour le profil, pose le cookie.
   Les e-mails listés dans ADMIN_EMAILS deviennent administrateurs.
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { verifyGoogleIdToken } from "../../../lib/google.js";
import { HttpError, json, readJson } from "../../../lib/http.js";
import { createSessionCookie, publicProfile } from "../../../lib/session.js";

export async function onRequestPost({ request, env, data }) {
  const body = await readJson(request);
  const google = await verifyGoogleIdToken(body.credential, env.GOOGLE_CLIENT_ID, env.__fetch || fetch);

  const admins = String(env.ADMIN_EMAILS || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  const isAdmin = admins.includes(google.email);

  const profile = await one(data.sql, `
    insert into profiles (google_sub, email, full_name, avatar_url, role, strategy_access, last_login_at)
    values ($1, $2, $3, $4, case when $5 then 'admin'::user_role else 'user'::user_role end, $5, now())
    on conflict (email) do update set
      google_sub      = coalesce(profiles.google_sub, excluded.google_sub),
      full_name       = coalesce(excluded.full_name, profiles.full_name),
      avatar_url      = excluded.avatar_url,
      last_login_at   = now(),
      role            = case when $5 then 'admin'::user_role else profiles.role end,
      strategy_access = profiles.strategy_access or $5
    returning *`,
    [google.sub, google.email, google.name, google.picture, isAdmin]);

  // Un e-mail déjà lié à un AUTRE compte Google est refusé
  if (profile.google_sub && profile.google_sub !== google.sub) {
    throw new HttpError(403, "Cet e-mail est lié à un autre compte Google");
  }
  if (!profile.is_active) throw new HttpError(403, "Compte suspendu : contacte l'administrateur");

  return json({ profile: publicProfile(profile) }, 200, {
    "set-cookie": await createSessionCookie(profile.id, env.SESSION_SECRET),
  });
}
