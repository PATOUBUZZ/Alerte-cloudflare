/* GET /api/me — profil de l'utilisateur connecté (401 sinon) */
import { json } from "../../lib/http.js";
import { publicProfile, requireUser } from "../../lib/session.js";

export async function onRequestGet(context) {
  const profile = await requireUser(context, context.data.sql);
  return json({ profile: publicProfile(profile) });
}
