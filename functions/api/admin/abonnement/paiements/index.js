/* GET /api/admin/abonnement/paiements?statut=a_verifier — commandes (100 dernières) */
import { json } from "../../../../../lib/http.js";
import { requireAdmin } from "../../../../../lib/session.js";
import { expirerCommandes, SELECT_PAIEMENT, vuePaiement } from "../../../../../lib/abonnement.js";

const STATUTS = ["en_attente", "verification", "a_verifier", "valide", "rejete", "expire", "annule"];

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  await expirerCommandes(sql);
  const statut = new URL(context.request.url).searchParams.get("statut");
  const filtre = STATUTS.includes(statut) ? statut : null;
  const rows = await sql.query(`
    select x.*, u.email, u.full_name from (${SELECT_PAIEMENT}) x
    join profiles u on u.id = x.user_id
    where ($1::text is null or x.statut = $1)
    order by (x.statut = 'a_verifier') desc, x.cree_le desc limit 100`, [filtre]);
  return json({ paiements: rows.map((r) => ({ ...vuePaiement(r), email: r.email, nom: r.full_name, note_admin: r.note_admin })) });
}
