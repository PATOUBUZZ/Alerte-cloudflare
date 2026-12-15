/* =====================================================================
   lib/db.js — Accès à Neon depuis les Cloudflare Pages Functions.

   Le pilote @neondatabase/serverless envoie chaque requête SQL en HTTPS
   (pas de connexion TCP persistante) : idéal pour des fonctions courtes
   comme celles de Cloudflare. Neon se réveille automatiquement à la
   première requête puis se rendort après 5 min sans activité.

   Toutes les requêtes sont PARAMÉTRÉES ($1, $2…) : aucune concaténation
   de valeurs saisies par l'utilisateur → pas d'injection SQL.
   ===================================================================== */

import { neon } from "@neondatabase/serverless";

/**
 * Renvoie un objet { query(text, params) → lignes }.
 * env.__sql permet aux tests d'injecter une autre connexion (pg local).
 */
export function getSql(env) {
  if (env.__sql) return env.__sql;
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL manquant");
  const sql = neon(env.DATABASE_URL);
  return { query: (text, params = []) => sql.query(text, params) };
}

/** Première ligne ou null. */
export async function one(sql, text, params = []) {
  const rows = await sql.query(text, params);
  return rows[0] ?? null;
}

/**
 * Construit "col1 = $n, col2 = $n+1" à partir d'un objet de champs déjà
 * validés. Les noms de colonnes viennent TOUJOURS d'une liste blanche.
 */
export function buildSet(fields, allowed, startIndex = 1) {
  const cols = Object.keys(fields).filter((k) => allowed.includes(k));
  if (!cols.length) return null;
  return {
    clause: cols.map((c, i) => `${c} = $${startIndex + i}`).join(", "),
    values: cols.map((c) => fields[c]),
    next: startIndex + cols.length,
  };
}
