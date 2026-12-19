/* =====================================================================
   lib/performances.js — Résultat RÉEL des signaux envoyés (page publique
   « Performances »). Lecture seule de la table signals : le moteur et la
   stratégie ne sont pas concernés.

   1. Copie chaque signal d'entrée des stratégies dans performances_trades
      (entrée = prix du signal, stop et objectif = ceux envoyés).
   2. Clôture « sortie » si le moteur a envoyé l'alerte « tendance
      invalidée » pour ce trade.
   3. Suit le prix (Twelve Data) : objectif ou stop touché ?
      Les deux dans la même bougie → on compte le stop (comme le backtest).
   Options v4 de la stratégie :
      • entrée sur repli : le trade est copié quand l'ordre limite est
        EXÉCUTÉ (message « fill », prix d'exécution) ; un ordre jamais
        exécuté n'est pas un trade ;
      • stop au point d'entrée : mêmes règles que le moteur (le stop passe
        au prix d'entrée à partir de la bougie qui suit celle où le gain
        a atteint breakeven_r × R).
   ===================================================================== */

import { one } from "./db.js";
import { decryptApiKey } from "./crypto.js";

const TF_MIN = { "1min": 1, "5min": 5, "15min": 15, "30min": 30, "1h": 60, "4h": 240, "1day": 1440 };
const DUREE_MAX_JOURS = 30;

/** Résultat en multiples du risque */
export function calculerR(direction, entree, stop, sortie) {
  const risque = Math.abs(entree - stop);
  if (!risque) return 0;
  const gain = direction === "buy" ? sortie - entree : entree - sortie;
  return Math.round((gain / risque) * 1000) / 1000;
}

/**
 * Parcourt les bougies (ordre chronologique) et renvoie la première sortie.
 * bougies : [{ t (ms), high, low, close }]
 */
export function chercherSortie(trade, bougies, { beR = 0, bougieExecution = false } = {}) {
  const buy = trade.direction === "buy";
  const entree = Number(trade.entree);
  let stop = Number(trade.stop);
  const objectif = Number(trade.objectif);
  const risque = Math.abs(entree - stop);
  let deplace = false;
  for (let k = 0; k < bougies.length; k++) {
    const b = bougies[k];
    // Bougie d'exécution d'un ordre limite : seul le stop compte (prudence, comme le moteur)
    const sl = buy ? b.low <= stop : b.high >= stop;
    const tp = bougieExecution && k === 0 ? false : (buy ? b.high >= objectif : b.low <= objectif);
    if (sl || tp) return { statut: sl ? "sl" : "tp", sortie: sl ? stop : objectif, sortie_le: new Date(b.t).toISOString() };
    // Stop au point d'entrée : à partir de la bougie qui suit celle de l'entrée
    if (beR > 0 && !deplace && k >= 1 && risque > 0) {
      const atteint = buy ? b.high >= entree + beR * risque : b.low <= entree - beR * risque;
      if (atteint) { deplace = true; stop = entree; }
    }
  }
  return null;
}

// ---------------------------------------------------------------------
// 1 + 2 : copie des nouveaux signaux et sorties « tendance invalidée »
// ---------------------------------------------------------------------
export async function importerSignaux(sql) {
  await sql.query(`
    insert into performances_trades (signal_id, strategy_id, strategie_nom, symbol, timeframe, direction,
                                     entree, stop, objectif, signal_le, envoye_le)
    select s.id, s.strategy_id, st.name, s.symbol, s.timeframe, s.direction::text,
           s.price, (s.payload->>'stop_loss')::numeric, (s.payload->>'take_profit')::numeric,
           coalesce((s.payload->>'candle_time')::timestamptz, s.created_at), s.created_at
    from signals s
    left join strategies st on st.id = s.strategy_id
    where s.source::text in ('confluence', 'divergence', 'ipa')
      and s.direction in ('buy', 'sell')
      and (coalesce(s.payload->>'kind', 'entry') = 'entry' and s.payload->>'limit_price' is null
           or s.payload->>'kind' = 'fill')
      and s.price is not null and s.timeframe is not null
      and jsonb_typeof(s.payload->'stop_loss') = 'number'
      and jsonb_typeof(s.payload->'take_profit') = 'number'
      and s.created_at > now() - interval '35 days'
    on conflict (signal_id) do nothing`);

  // Alerte « tendance invalidée » envoyée par le moteur → sortie au prix de l'alerte
  await sql.query(`
    update performances_trades t set
      statut = 'sortie', sortie = s.price, sortie_le = s.created_at, derniere_maj = now(),
      r = round((case when t.direction = 'buy' then s.price - t.entree else t.entree - s.price end)
                / nullif(abs(t.entree - t.stop), 0), 3)
    from signals s
    where t.statut = 'ouvert'
      and s.strategy_id = t.strategy_id
      and s.payload->>'kind' = 'invalidation'
      and (s.payload->>'signal_time')::timestamptz = coalesce(
            (select (f.payload->>'signal_time')::timestamptz from signals f
             where f.id = t.signal_id and f.payload->>'kind' = 'fill'), t.signal_le)
      and s.price is not null`);
}

// ---------------------------------------------------------------------
// 3 : suivi du prix
// ---------------------------------------------------------------------
async function cleTwelveData(sql, env) {
  if (env.PERF_TWELVEDATA_KEY) return { cle: env.PERF_TWELVEDATA_KEY, dediee: true };
  // Sinon : la clé d'un administrateur, avec prudence pour ne pas gêner le moteur
  const row = await one(sql, `
    select ak.key_ciphertext, ak.user_id from api_keys ak join profiles p on p.id = ak.user_id
    where p.role = 'admin' and p.is_active and ak.status = 'valid'
    order by ak.credits_used_today asc limit 1`);
  if (!row || !env.KEY_ENCRYPTION_SECRET) return null;
  try {
    return { cle: await decryptApiKey(row.key_ciphertext, row.user_id, env.KEY_ENCRYPTION_SECRET), dediee: false };
  } catch {
    return null;
  }
}

/** Minutes où le moteur ne lit pas les bougies (loin des clôtures de 15 min). */
function fenetreCalme(date = new Date()) {
  const m = date.getUTCMinutes() % 15;
  return m >= 5 && m <= 11;
}

const fmtTd = (d) => d.toISOString().slice(0, 19).replace("T", " ");

async function bougiesDepuis(env, cle, trade, debut) {
  const f = env.__fetch || fetch;
  const q = new URLSearchParams({
    symbol: trade.symbol, interval: trade.timeframe, start_date: fmtTd(debut),
    timezone: "UTC", order: "ASC", outputsize: "5000", apikey: cle,
  });
  const res = await f(`https://api.twelvedata.com/time_series?${q}`);
  const data = await res.json().catch(() => ({}));
  if (data.status === "error") {
    // « No data is available » : aucune bougie depuis le début (marché fermé)
    if (/no data/i.test(data.message || "")) return [];
    throw new Error(data.message || `Twelve Data HTTP ${res.status}`);
  }
  return (data.values || []).map((v) => ({
    t: Date.parse(v.datetime.replace(" ", "T") + (v.datetime.length > 10 ? "Z" : "T00:00:00Z")),
    high: Number(v.high), low: Number(v.low), close: Number(v.close),
  })).filter((b) => Number.isFinite(b.t) && b.t >= debut.getTime()).sort((a, b) => a.t - b.t);
}

export async function suivreTrades(sql, env, { max = 2 } = {}) {
  const ouverts = await sql.query(`
    select t.*, coalesce(s.payload->>'kind', 'entry') as genre, (s.payload->>'breakeven_r')::float as be_r
    from performances_trades t left join signals s on s.id = t.signal_id
    where t.statut = 'ouvert'
    order by t.derniere_maj nulls first, t.signal_le limit 5`);
  if (!ouverts.length) return { suivis: 0 };

  const cle = await cleTwelveData(sql, env);
  if (!cle) return { suivis: 0, message: "Aucune clé Twelve Data disponible" };
  if (!cle.dediee && !fenetreCalme()) return { suivis: 0, message: "En dehors de la fenêtre calme" };
  const limite = cle.dediee ? max : 1;

  let suivis = 0;
  for (const t of ouverts.slice(0, limite)) {
    const tf = TF_MIN[t.timeframe] || 15;
    // Ordre limite exécuté : on part de la bougie d'exécution ; sinon de la bougie qui suit le signal
    const execution = t.genre === "fill";
    const debut = new Date(new Date(t.signal_le).getTime() + (execution ? 0 : tf * 60000));
    try {
      const bougies = await bougiesDepuis(env, cle.cle, t, debut);
      const sortie = chercherSortie(t, bougies, { beR: Number(t.be_r) || 0, bougieExecution: execution });
      const ageJours = (Date.now() - new Date(t.envoye_le).getTime()) / 86400000;
      if (sortie) {
        await sql.query(`update performances_trades set statut = $2, sortie = $3, sortie_le = $4, r = $5, derniere_maj = now()
                         where signal_id = $1 and statut = 'ouvert'`,
        [t.signal_id, sortie.statut, sortie.sortie, sortie.sortie_le,
          calculerR(t.direction, Number(t.entree), Number(t.stop), sortie.sortie)]);
      } else if (ageJours > DUREE_MAX_JOURS && bougies.length) {
        const der = bougies[bougies.length - 1];
        await sql.query(`update performances_trades set statut = 'expire', sortie = $2, sortie_le = $3, r = $4, derniere_maj = now()
                         where signal_id = $1 and statut = 'ouvert'`,
        [t.signal_id, der.close, new Date(der.t).toISOString(), calculerR(t.direction, Number(t.entree), Number(t.stop), der.close)]);
      } else {
        await sql.query("update performances_trades set derniere_maj = now() where signal_id = $1", [t.signal_id]);
      }
      suivis++;
    } catch (err) {
      console.warn("Suivi performance :", err?.message);
      await sql.query("update performances_trades set derniere_maj = now() where signal_id = $1", [t.signal_id]);
    }
  }
  return { suivis };
}

// ---------------------------------------------------------------------
// Statistiques (page publique)
// ---------------------------------------------------------------------
export async function statistiques(sql) {
  const resume = await one(sql, `
    select count(*)::int as trades,
           count(*) filter (where r > 0)::int as gagnants,
           count(*) filter (where r < 0)::int as perdants,
           coalesce(round(sum(r), 2), 0)::float as r_total,
           coalesce(round(avg(r), 3), 0)::float as r_moyen,
           min(signal_le) as depuis,
           (select count(*)::int from performances_trades where statut = 'ouvert' and not exclu) as ouverts
    from performances_trades where statut <> 'ouvert' and not exclu`);
  const mois = await sql.query(`
    select to_char(date_trunc('month', signal_le), 'YYYY-MM') as mois, count(*)::int as trades,
           count(*) filter (where r > 0)::int as gagnants, round(sum(r), 2)::float as r
    from performances_trades where statut <> 'ouvert' and not exclu
    group by 1 order by 1 desc limit 12`);
  const derniers = await sql.query(`
    select symbol, timeframe, direction, entree::float, stop::float, objectif::float, statut, r::float,
           sortie::float, signal_le, sortie_le
    from performances_trades where statut <> 'ouvert' and not exclu
    order by signal_le desc limit 30`);
  return { resume, mois, derniers };
}
