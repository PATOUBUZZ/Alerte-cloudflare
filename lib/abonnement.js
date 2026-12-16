/* =====================================================================
   lib/abonnement.js — Cœur de la plateforme d'abonnement.

   Principe : l'abonnement ne fait QUE prolonger strategy_access_until
   (la colonne que le moteur lit déjà). Le moteur et la stratégie ne
   sont donc pas modifiés.

     • réglages, offres, codes promo ;
     • création d'une commande (montant crypto exact et unique) ;
     • vérification de la transaction (lib/blockchain.js) ;
     • validation → accès prolongé, reçu, parrainage, notifications.
   ===================================================================== */

import { one } from "./db.js";
import { HttpError } from "./http.js";
import { bumpConfigVersion } from "./kv.js";
import { depuisUnites, verifierTransaction, versUnites } from "./blockchain.js";

export const STATUTS_OUVERTS = ["en_attente", "verification", "a_verifier"];

// Alphabet sans caractères ambigus (0/O, 1/I/L)
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function codeAleatoire(n = 6) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}

export async function getReglages(sql) {
  const r = await one(sql, "select * from abonnement_reglages where id");
  if (!r) throw new HttpError(500, "Réglages d'abonnement absents : exécute database/migrations/007_abonnement.sql");
  return r;
}

export async function exigerVentesOuvertes(sql) {
  const r = await getReglages(sql);
  if (!r.ventes_ouvertes) throw new HttpError(403, "Les abonnements ne sont pas ouverts pour le moment");
  return r;
}

export function cguOk(profil, reglages) {
  return (profil.cgu_version_acceptee || 0) >= reglages.cgu_version;
}

// ---------------------------------------------------------------------
// Accès : prolonge strategy_access_until de N jours
//   • accès illimité (accordé à la main, sans date) : on n'y touche pas ;
//   • accès encore valable : on ajoute les jours à la date de fin ;
//   • sinon : à partir de maintenant.
// ---------------------------------------------------------------------
export async function prolongerAcces(sql, env, userId, jours) {
  const row = await one(sql, `
    with avant as (select strategy_access, strategy_access_until from profiles where id = $1)
    update profiles p set
      strategy_access = true,
      strategy_access_until = case
        when avant.strategy_access and avant.strategy_access_until is null then null
        else greatest(coalesce(avant.strategy_access_until, now()), now()) + make_interval(days => $2)
      end,
      rappel_abonnement = null
    from avant
    where p.id = $1
    returning avant.strategy_access_until as avant, p.strategy_access_until as apres`, [userId, jours]);
  await bumpConfigVersion(env); // le moteur relit la liste des abonnés
  return row;
}

// ---------------------------------------------------------------------
// Notifications : messagerie du site + Telegram / téléphone via le moteur
// (même mécanisme que les messages manuels de l'administrateur)
// ---------------------------------------------------------------------
export async function notifier(sql, env, userIds, titre, message, { externe = true } = {}) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  const t = titre.slice(0, 80);
  const m = message.slice(0, 1000);
  const channels = JSON.stringify({ telegram: externe, webpush: externe, webhook: false });
  for (const id of ids) {
    const b = await one(sql, `
      insert into broadcasts (created_by, title, message, target, target_user_id, channels, status, recipients, sent_at)
      values (null, $1, $2, 'user', $3, $4::jsonb, $5, 1, case when $5 = 'sent' then now() end)
      returning id`, [t, m, id, channels, externe ? "pending" : "sent"]);
    await sql.query(`insert into user_notifications (user_id, broadcast_id, kind, title, body)
                     values ($1, $2, 'system', $3, $4)`, [id, b.id, t, m]);
  }
  if (externe) await bumpConfigVersion(env);
}

export async function idsAdmins(sql) {
  return (await sql.query("select id from profiles where role = 'admin' and is_active")).map((r) => r.id);
}

const dateFr = (d) => (d ? new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "sans date de fin");

// ---------------------------------------------------------------------
// Codes promo
// ---------------------------------------------------------------------
export async function lireCodePromo(sql, code, planId) {
  const c = String(code || "").trim().toUpperCase();
  if (!c) return null;
  const promo = await one(sql, "select * from codes_promo where code = $1", [c]);
  if (!promo || !promo.actif) throw new HttpError(400, "Code promo inconnu ou désactivé");
  if (promo.expire_le && new Date(promo.expire_le) < new Date()) throw new HttpError(400, "Ce code promo a expiré");
  if (promo.utilisations_max && promo.utilisations >= promo.utilisations_max) throw new HttpError(400, "Ce code promo a déjà été utilisé le nombre maximum de fois");
  if (promo.plan_ids?.length && !promo.plan_ids.includes(Number(planId))) throw new HttpError(400, "Ce code promo ne s'applique pas à cette offre");
  return promo;
}

/** Prix et jours après application du code promo. */
export function appliquerPromo(plan, promo) {
  const initial = Number(plan.prix_usd);
  let prix = initial;
  let bonus = 0;
  if (promo?.type === "pourcentage") prix = Math.round(initial * (100 - promo.valeur)) / 100;
  if (promo?.type === "jours") bonus = promo.valeur;
  return { prix_initial: initial, prix: Math.max(0, Math.round(prix * 100) / 100), jours_bonus: bonus };
}

// ---------------------------------------------------------------------
// Prix d'une crypto en USD (non stable) : Coinbase puis CoinGecko,
// puis le taux de secours saisi par l'administrateur.
// ---------------------------------------------------------------------
const COINGECKO_IDS = { BTC: "bitcoin", ETH: "ethereum", BNB: "binancecoin", TRX: "tron", LTC: "litecoin", POL: "polygon-ecosystem-token", MATIC: "matic-network", SOL: "solana" };

export async function prixUsd(env, moyen) {
  if (moyen.stable) return 1;
  const f = env.__fetch || fetch;
  const sym = moyen.symbole_prix;
  if (sym) {
    try {
      const r = await f(`https://api.coinbase.com/v2/prices/${sym}-USD/spot`, { headers: { accept: "application/json" } });
      if (r.ok) {
        const v = Number((await r.json())?.data?.amount);
        if (v > 0) return v;
      }
    } catch { /* service suivant */ }
    if (COINGECKO_IDS[sym]) {
      try {
        const id = COINGECKO_IDS[sym];
        const r = await f(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd`);
        if (r.ok) {
          const v = Number((await r.json())?.[id]?.usd);
          if (v > 0) return v;
        }
      } catch { /* secours */ }
    }
  }
  if (moyen.taux_secours_usd) return Number(moyen.taux_secours_usd);
  throw new HttpError(503, `Prix du ${moyen.nom} indisponible pour le moment, réessaie dans une minute`);
}

/** Nombre de décimales du montant à payer. */
export function precisionMontant(moyen) {
  if (moyen.stable) return Math.min(2, moyen.decimales);
  if (moyen.reseau === "bitcoin") return Math.min(8, moyen.decimales);
  return Math.min(6, moyen.decimales);
}

/**
 * Montant de base en crypto (chaîne décimale exacte), arrondi au-dessus.
 * Le décalage unique (quelques centimes) est ajouté à la création.
 */
export function montantDeBase(prixUsdCommande, taux, precision) {
  const echelle = 10 ** precision;
  const unites = Math.ceil((prixUsdCommande / taux) * echelle - 1e-9);
  return BigInt(unites);
}

// ---------------------------------------------------------------------
// Commande
// ---------------------------------------------------------------------
export async function creerPaiement(sql, env, user, { plan, moyen, promo, reglages }) {
  const { prix_initial, prix, jours_bonus } = appliquerPromo(plan, promo);
  const expire = `now() + make_interval(mins => ${Number(reglages.expiration_paiement_min)})`;

  // Une seule commande en attente par compte : l'ancienne est annulée
  await sql.query(`update paiements set statut = 'annule'
                   where user_id = $1 and statut = 'en_attente'`, [user.id]);

  const commun = [user.id, plan.id, plan.nom, plan.duree_jours, jours_bonus, prix_initial, prix,
    promo?.id ?? null, promo?.code ?? null];

  // Offre gratuite (code promo 100 %) : activée tout de suite
  if (prix <= 0) {
    const p = await insererAvecReference(sql, `
      insert into paiements (reference, user_id, plan_id, plan_nom, jours, jours_bonus, prix_initial_usd, prix_usd,
                             code_promo_id, code_promo, statut, expire_le, soumis_le)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'en_attente', now(), now())
      returning *`, commun);
    return validerPaiement(sql, env, p.id, { mode: "gratuit", message: "Offert (code promo)" });
  }

  const taux = await prixUsd(env, moyen);
  const precision = precisionMontant(moyen);
  const base = montantDeBase(prix, taux, precision);
  // Décalage unique : 1 à 60 centimes (stablecoin) ou 1 à 999 plus petites unités affichées
  const maxDecalage = moyen.stable ? 60 : 999;
  const essais = [...crypto.getRandomValues(new Uint16Array(12))].map((v) => 1 + (v % maxDecalage));

  for (const k of essais) {
    const montant = depuisUnites(base + BigInt(k), precision);
    try {
      return await insererAvecReference(sql, `
        insert into paiements (reference, user_id, plan_id, plan_nom, jours, jours_bonus, prix_initial_usd, prix_usd,
                               code_promo_id, code_promo, moyen_id, moyen_libelle, reseau, adresse, contrat, decimales,
                               precision_montant, taux_usd, montant, expire_le)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, ${expire})
        returning *`,
        [...commun, moyen.id, `${moyen.nom} · ${moyen.reseau_libelle}`, moyen.reseau, moyen.adresse, moyen.contrat,
          moyen.decimales, precision, taux, montant]);
    } catch (err) {
      if (err?.code === "23505" && String(err?.constraint || err?.detail || err?.message).includes("montant")) continue;
      throw err;
    }
  }
  throw new HttpError(503, "Trop de commandes en cours sur ce moyen de paiement, réessaie dans quelques minutes");
}

async function insererAvecReference(sql, texte, params) {
  for (let i = 0; i < 5; i++) {
    try {
      return await one(sql, texte, [`MA-${codeAleatoire(6)}`, ...params]);
    } catch (err) {
      if (err?.code === "23505" && String(err?.constraint || err?.detail || err?.message).includes("reference")) continue;
      throw err;
    }
  }
  throw new HttpError(500, "Impossible de créer la référence de commande");
}

/** Passe en « expire » les commandes en attente trop anciennes. */
export async function expirerCommandes(sql, userId = null) {
  await sql.query(`update paiements set statut = 'expire'
                   where statut = 'en_attente' and expire_le < now()
                     and ($1::uuid is null or user_id = $1)`, [userId]);
}

// ---------------------------------------------------------------------
// Vérification d'une transaction et décision
// ---------------------------------------------------------------------
const MARGE_AVANT_COMMANDE_MS = 10 * 60 * 1000; // tolérance d'horloge

// Hash refusé : la commande redevient « en attente » (ou « expirée » si son délai est passé)
const retourCommande = (p) => (new Date(p.expire_le) < new Date() ? "expire" : "en_attente");

export async function verifierPaiement(sql, env, paiement) {
  if (!paiement.tx_hash || !["verification", "en_attente", "expire"].includes(paiement.statut)) return paiement;

  const moyen = await one(sql, "select * from paiement_moyens where id = $1", [paiement.moyen_id]);
  // On vérifie avec l'adresse et le jeton COPIÉS dans la commande
  const cible = {
    reseau: paiement.reseau, adresse: paiement.adresse, contrat: paiement.contrat, decimales: paiement.decimales,
    noeud_url: moyen?.noeud_url, confirmations: moyen?.confirmations ?? 1,
  };
  const depuis = new Date(paiement.cree_le).getTime() - MARGE_AVANT_COMMANDE_MS;
  const r = await verifierTransaction(env, cible, paiement.tx_hash, depuis);

  const maj = (statut, message, extra = {}) => one(sql, `
    update paiements set statut = $2, verif_message = $3, derniere_verif = now(), nb_verifs = nb_verifs + 1,
      montant_recu = coalesce($4, montant_recu), confirmations = coalesce($5, confirmations),
      tx_hash = case when $6 then null else tx_hash end
    where id = $1 returning *`,
  [paiement.id, statut, message, extra.recu ?? null, extra.confirmations ?? null, extra.effacerHash === true]);

  if (r.etat === "manuel") {
    const p = await maj("a_verifier", "Vérification par l'administrateur");
    await alerterAdmins(sql, env, p, "Paiement à vérifier");
    return p;
  }
  if (r.etat === "erreur") return maj("verification", `Vérification impossible pour l'instant : ${r.message}`);

  const ancienneteMin = (Date.now() - new Date(paiement.soumis_le || paiement.cree_le).getTime()) / 60000;
  if (r.etat === "introuvable") {
    // Les explorateurs peuvent mettre quelques minutes à voir une transaction
    if (ancienneteMin < 30) return maj("verification", "Transaction pas encore visible, nouvelle vérification automatique…");
    const p = await maj("a_verifier", "Transaction introuvable après 30 minutes : vérification par l'administrateur");
    await alerterAdmins(sql, env, p, "Paiement introuvable");
    return p;
  }

  if (r.destinataire_ok === false) {
    // Mauvaise transaction (autre adresse, autre jeton) : le client peut corriger
    return maj(retourCommande(paiement),
      "Cette transaction n'envoie pas le bon jeton à l'adresse indiquée. Vérifie le hash.", { effacerHash: true });
  }
  if (r.horodatage && r.horodatage < depuis) {
    return maj(retourCommande(paiement),
      "Cette transaction est antérieure à la commande. Envoie le paiement puis colle le nouveau hash.", { effacerHash: true });
  }

  const recu = depuisUnites(r.unites ?? 0n, paiement.decimales);
  if (r.etat === "attente") {
    return maj("verification", r.message || "En attente de confirmations", { recu, confirmations: r.confirmations ?? 0 });
  }

  // Confirmée : le montant doit correspondre au montant exact demandé
  const attendu = versUnites(paiement.montant, paiement.decimales);
  const pas = 10n ** BigInt(Math.max(0, paiement.decimales - paiement.precision_montant));
  const ecart = r.unites - attendu;
  if (ecart >= -(pas / 2n) && ecart <= pas / 2n) {
    return validerPaiement(sql, env, paiement.id, {
      mode: "auto", recu, confirmations: r.confirmations, message: "Paiement vérifié automatiquement",
    });
  }
  const sens = ecart < 0n ? "inférieur" : "supérieur";
  const p = await maj("a_verifier",
    `Montant reçu ${recu} (${sens} aux ${depuisUnites(attendu, paiement.decimales)} attendus) : vérification par l'administrateur`,
    { recu, confirmations: r.confirmations });
  await alerterAdmins(sql, env, p, "Montant à vérifier");
  return p;
}

async function alerterAdmins(sql, env, p, titre) {
  const client = await one(sql, "select email from profiles where id = $1", [p.user_id]);
  await notifier(sql, env, await idsAdmins(sql), `💳 ${titre}`,
    `${client?.email || "Un client"} · ${p.plan_nom} · ${p.montant ?? "—"} ${p.moyen_libelle || ""}\n` +
    `Référence ${p.reference}\n${p.verif_message || ""}\nAdmin > Abonnement > Paiements pour valider ou refuser.`);
}

// ---------------------------------------------------------------------
// Validation : accès prolongé + reçu + code promo + parrainage
// ---------------------------------------------------------------------
export async function validerPaiement(sql, env, paiementId, { mode, adminId = null, recu = null, confirmations = null, message = null }) {
  const p = await one(sql, `
    update paiements set statut = 'valide', validation = $2, valide_par = $3, valide_le = now(),
      recu_numero = nextval('recu_numero_seq'), montant_recu = coalesce($4, montant_recu),
      confirmations = coalesce($5, confirmations), verif_message = coalesce($6, verif_message),
      derniere_verif = now()
    where id = $1 and statut in ('en_attente', 'verification', 'a_verifier', 'expire')
    returning *`, [paiementId, mode, adminId, recu, confirmations, message]);
  if (!p) throw new HttpError(409, "Ce paiement a déjà été traité");

  const acces = await prolongerAcces(sql, env, p.user_id, p.jours + p.jours_bonus);
  const final = await one(sql, `update paiements set acces_avant = $2, acces_jusqu_au = $3 where id = $1 returning *`,
    [p.id, acces?.avant ?? null, acces?.apres ?? null]);
  if (p.code_promo_id) await sql.query("update codes_promo set utilisations = utilisations + 1 where id = $1", [p.code_promo_id]);

  await notifier(sql, env, [p.user_id], "✅ Abonnement activé",
    `Merci ! Ton offre ${p.plan_nom} est active ${acces?.apres ? `jusqu'au ${dateFr(acces.apres)}` : "sans date de fin"}.\n` +
    `Tu recevras désormais les signaux sur Telegram et sur ton téléphone. Reçu n° ${final.recu_numero}.`);
  if (mode === "auto") {
    const client = await one(sql, "select email from profiles where id = $1", [p.user_id]);
    await notifier(sql, env, await idsAdmins(sql), "💰 Paiement reçu",
      `${client?.email} · ${p.plan_nom} · ${p.prix_usd} USD (${p.montant_recu ?? p.montant} ${p.moyen_libelle || ""}) · vérifié automatiquement.`);
  }
  if (Number(p.prix_usd) > 0) await recompenserParrain(sql, env, p);
  return final;
}

async function recompenserParrain(sql, env, p) {
  const reglages = await getReglages(sql);
  if (!reglages.parrainage_jours) return;
  const filleul = await one(sql, "select parrain_id, email from profiles where id = $1", [p.user_id]);
  if (!filleul?.parrain_id) return;
  const ins = await one(sql, `insert into parrainages (filleul_id, parrain_id, paiement_id, jours)
                              values ($1, $2, $3, $4) on conflict (filleul_id) do nothing returning *`,
  [p.user_id, filleul.parrain_id, p.id, reglages.parrainage_jours]);
  if (!ins) return; // déjà récompensé pour ce filleul
  const acces = await prolongerAcces(sql, env, filleul.parrain_id, reglages.parrainage_jours);
  await notifier(sql, env, [filleul.parrain_id], "🎁 Parrainage récompensé",
    `Un ami que tu as invité vient de s'abonner : ${reglages.parrainage_jours} jours offerts ! ` +
    `Ton accès court ${acces?.apres ? `jusqu'au ${dateFr(acces.apres)}` : "sans date de fin"}.`);
}

/** Code de parrainage de l'utilisateur (créé à la première demande). */
export async function codeParrainage(sql, user) {
  if (user.code_parrainage) return user.code_parrainage;
  for (let i = 0; i < 5; i++) {
    try {
      const r = await one(sql, `update profiles set code_parrainage = coalesce(code_parrainage, $2)
                                where id = $1 returning code_parrainage`, [user.id, codeAleatoire(6)]);
      return r.code_parrainage;
    } catch (err) {
      if (err?.code !== "23505") throw err;
    }
  }
  return null;
}

export { dateFr };

// ---------------------------------------------------------------------
// Présentation d'une commande pour le navigateur
// ---------------------------------------------------------------------
export function nettoyerMontant(v) {
  if (v === null || v === undefined) return null;
  const s = String(v);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

const SCHEMAS_QR = { BTC: "bitcoin", LTC: "litecoin" };

export function vuePaiement(p) {
  // Montant affiché avec ses décimales (39.20 et non 39.2)
  const brut = nettoyerMontant(p.montant);
  const montant = brut && p.precision_montant != null ? Number(brut).toFixed(p.precision_montant) : brut;
  const nom = String(p.moyen_libelle || "").split(" ")[0];
  const qr = p.adresse
    ? (p.reseau === "bitcoin" && SCHEMAS_QR[nom] ? `${SCHEMAS_QR[nom]}:${p.adresse}?amount=${montant}` : p.adresse)
    : null;
  return {
    id: p.id, reference: p.reference, statut: p.statut,
    plan_nom: p.plan_nom, jours: p.jours, jours_bonus: p.jours_bonus,
    prix_initial_usd: Number(p.prix_initial_usd), prix_usd: Number(p.prix_usd), code_promo: p.code_promo,
    moyen_libelle: p.moyen_libelle, reseau: p.reseau, adresse: p.adresse, montant, qr,
    consigne: p.consigne ?? null,
    tx_hash: p.tx_hash, lien_tx: p.explorateur_tx && p.tx_hash ? p.explorateur_tx.replace("{hash}", encodeURIComponent(p.tx_hash)) : null,
    montant_recu: nettoyerMontant(p.montant_recu), confirmations: p.confirmations, verif_message: p.verif_message,
    validation: p.validation, recu_numero: p.recu_numero, acces_jusqu_au: p.acces_jusqu_au,
    cree_le: p.cree_le, expire_le: p.expire_le, soumis_le: p.soumis_le, valide_le: p.valide_le,
  };
}

export const SELECT_PAIEMENT = `
  select p.*, m.explorateur_tx, m.consigne from paiements p
  left join paiement_moyens m on m.id = p.moyen_id`;
