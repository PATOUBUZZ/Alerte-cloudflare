/* =====================================================================
   tests/abonnement.test.js — Plateforme d'abonnement : offres, essai,
   paiements crypto (Tron, EVM, Bitcoin simulés), codes promo,
   parrainage, rappels, performances, administration.

   Lancement :  TEST_DATABASE_URL=postgresql://... node --test tests/abonnement.test.js
   Aucune blockchain réelle : les réponses de TronGrid, du nœud RPC,
   de mempool et de Twelve Data sont simulées.
   ===================================================================== */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import pg from "pg";

import { resetJwksCache } from "../lib/google.js";
import { chercherSortie, calculerR } from "../lib/performances.js";
import { depuisUnites, versUnites } from "../lib/blockchain.js";

const DB_URL = process.env.TEST_DATABASE_URL;
if (!DB_URL) {
  console.log("TEST_DATABASE_URL absent : tests abonnement ignorés");
  process.exit(0);
}

// ---------------------------------------------------------------------
// Routeur minimal (comme Cloudflare Pages Functions)
// ---------------------------------------------------------------------
const ROUTES = [
  ["/api/auth/google", "auth/google.js"], ["/api/me", "me.js"],
  ["/api/abonnement", "abonnement/index.js"], ["/api/abonnement/cgu", "abonnement/cgu.js"],
  ["/api/abonnement/essai", "abonnement/essai.js"], ["/api/abonnement/parrain", "abonnement/parrain.js"],
  ["/api/abonnement/promo", "abonnement/promo.js"],
  ["/api/paiements", "paiements/index.js"], ["/api/paiements/:id", "paiements/[id].js"],
  ["/api/performances", "performances.js"], ["/api/signaux/apercu", "signaux/apercu.js"],
  ["/api/cron/abonnement", "cron/abonnement.js"],
  ["/api/admin/abonnement/reglages", "admin/abonnement/reglages.js"],
  ["/api/admin/abonnement/plans", "admin/abonnement/plans/index.js"],
  ["/api/admin/abonnement/plans/:id", "admin/abonnement/plans/[id].js"],
  ["/api/admin/abonnement/moyens", "admin/abonnement/moyens/index.js"],
  ["/api/admin/abonnement/moyens/:id", "admin/abonnement/moyens/[id].js"],
  ["/api/admin/abonnement/paiements", "admin/abonnement/paiements/index.js"],
  ["/api/admin/abonnement/paiements/:id", "admin/abonnement/paiements/[id].js"],
  ["/api/admin/abonnement/promos", "admin/abonnement/promos/index.js"],
  ["/api/admin/abonnement/promos/:id", "admin/abonnement/promos/[id].js"],
  ["/api/admin/abonnement/revenus", "admin/abonnement/revenus.js"],
  ["/api/admin/abonnement/performances", "admin/abonnement/performances.js"],
];
const FN = new URL("../functions/api/", import.meta.url);
const rootMw = await import(new URL("_middleware.js", FN));

function match(path) {
  const clean = path.split("?")[0];
  for (const [pattern, file] of ROUTES) {
    const keys = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$");
    const m = re.exec(clean);
    if (m) return { file, params: Object.fromEntries(keys.map((k, i) => [k, m[i + 1]])) };
  }
  return null;
}

const enFond = [];
async function call(env, method, path, { body, cookie, headers = {} } = {}) {
  const route = match(path);
  assert.ok(route, `route inconnue ${path}`);
  const mod = await import(new URL(route.file, FN));
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h["content-type"] = "application/json";
  if (method !== "GET" && !("x-requested-with" in h)) h["x-requested-with"] = "fetch";
  const request = new Request(`https://app.test${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const name = `onRequest${method[0]}${method.slice(1).toLowerCase()}`;
  const context = { request, env, params: route.params, data: {}, waitUntil: (p) => enFond.push(p) };
  const res = await rootMw.onRequest({ ...context, next: () => (mod[name] ? mod[name](context) : new Response("405", { status: 405 })) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get("set-cookie") };
}

// ---------------------------------------------------------------------
// Faux Google
// ---------------------------------------------------------------------
const CLIENT_ID = "test-client.apps.googleusercontent.com";
const rsa = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]);
const publicJwk = { ...(await crypto.subtle.exportKey("jwk", rsa.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const b64url = (obj) => Buffer.from(typeof obj === "string" ? obj : JSON.stringify(obj)).toString("base64url");
async function googleToken(email, sub) {
  const head = b64url({ alg: "RS256", kid: "k1", typ: "JWT" });
  const payload = b64url({ iss: "https://accounts.google.com", aud: CLIENT_ID, sub, email, email_verified: true,
    name: email.split("@")[0], exp: Math.floor(Date.now() / 1000) + 600 });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", rsa.privateKey, new TextEncoder().encode(`${head}.${payload}`));
  return `${head}.${payload}.${Buffer.from(sig).toString("base64url")}`;
}

// ---------------------------------------------------------------------
// Blockchains simulées
// ---------------------------------------------------------------------
const TRON_ADDR = "TJmmqjb1DK9TTZbQXzRQ2AuA94z4gKAPFh";
const USDT_TRC20 = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const BSC_ADDR = "0x1111111111111111111111111111111111111111";
const USDT_BEP20 = "0x55d398326f99059fF775485246999027B3197955";
const BTC_ADDR = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const monde = {
  tron: [],          // { transaction_id, to, value, confirmed, block_timestamp, token }
  evm: {},           // hash → { to, contrat, value (BigInt), bloc }
  evmHauteur: 100,
  btc: {},           // hash → { vout: [{ address, sats }], height | null }
  btcHauteur: 800000,
  btcPrix: "100000.00",
  bougies: [],       // Twelve Data
  appels: [],
};
const hex = (n) => "0x" + BigInt(n).toString(16);
const repondre = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

const fakeFetch = async (url, init = {}) => {
  const u = String(url);
  monde.appels.push(u);
  if (u.includes("googleapis.com/oauth2/v3/certs")) return repondre({ keys: [publicJwk] });
  if (u.startsWith("https://api.trongrid.io/v1/accounts/")) {
    const q = new URL(u).searchParams;
    const addr = u.split("/v1/accounts/")[1].split("/")[0];
    const lignes = monde.tron.filter((t) => t.to === addr && t.token === q.get("contract_address")
      && (q.get("only_confirmed") !== "true" || t.confirmed) && t.block_timestamp >= Number(q.get("min_timestamp") || 0));
    return repondre({ success: true, data: lignes.map((t) => ({
      transaction_id: t.transaction_id, from: "TXXXfrom", to: t.to, value: String(t.value), type: "Transfer",
      block_timestamp: t.block_timestamp, token_info: { address: t.token, decimals: 6, symbol: "USDT" } })) });
  }
  if (u.startsWith("https://bsc-rpc.test")) {
    const { method, params } = JSON.parse(init.body);
    const tx = monde.evm[params?.[0]];
    if (method === "eth_blockNumber") return repondre({ result: hex(monde.evmHauteur) });
    if (method === "eth_getBlockByNumber") return repondre({ result: { timestamp: hex(Math.floor(Date.now() / 1000)) } });
    if (method === "eth_getTransactionByHash") return repondre({ result: tx ? { to: tx.contrat, value: "0x0" } : null });
    if (method === "eth_getTransactionReceipt") {
      if (!tx || tx.bloc === null) return repondre({ result: null });
      return repondre({ result: { status: "0x1", blockNumber: hex(tx.bloc), logs: [{
        address: tx.contrat.toLowerCase(), topics: [TRANSFER, "0x" + "0".repeat(24) + "2".repeat(40), "0x" + "0".repeat(24) + tx.to.slice(2).toLowerCase()],
        data: hex(tx.value) }] } });
    }
  }
  if (u.startsWith("https://mempool.test/api/")) {
    if (u.endsWith("/blocks/tip/height")) return new Response(String(monde.btcHauteur));
    const tx = monde.btc[u.split("/tx/")[1]];
    if (!tx) return new Response("Transaction not found", { status: 404 });
    return repondre({ vout: tx.vout.map((o) => ({ scriptpubkey_address: o.address, value: o.sats })),
      status: tx.height ? { confirmed: true, block_height: tx.height, block_time: Math.floor(Date.now() / 1000) } : { confirmed: false } });
  }
  if (u.startsWith("https://api.coinbase.com/v2/prices/BTC-USD/spot")) return repondre({ data: { amount: monde.btcPrix } });
  if (u.startsWith("https://api.twelvedata.com/time_series")) return repondre({ status: "ok", values: monde.bougies });
  throw new Error("appel réseau inattendu " + u);
};

// ---------------------------------------------------------------------
let pool, env;
const kv = new Map();
const cookieOf = (res) => res.cookie.split(";")[0];

before(async () => {
  pool = new pg.Pool({ connectionString: DB_URL });
  await pool.query("drop schema public cascade; create schema public;");
  await pool.query(`do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'app_api') then create role app_api; end if;
    if not exists (select 1 from pg_roles where rolname = 'app_engine') then create role app_engine; end if;
  end $$;`);
  for (const f of ["001_schema.sql", "002_admin_and_roles.sql", "003_grants.sql", "004_backtests.sql",
    "005_backtests_long.sql", "006_notifications_theme.sql", "007_abonnement.sql"]) {
    await pool.query(readFileSync(new URL(`../../database/migrations/${f}`, import.meta.url), "utf8"));
  }
  await pool.query(readFileSync(new URL("../../database/seed.sql", import.meta.url), "utf8"));
  // Les tâches « en arrière-plan » ne se lancent pas pendant les tests (on les appelle via le cron)
  await pool.query("update abonnement_reglages set taches_derniere_execution = now()");
  resetJwksCache();
  env = {
    __sql: { query: async (t, p = []) => (await pool.query(t, p)).rows },
    __fetch: fakeFetch,
    GOOGLE_CLIENT_ID: CLIENT_ID, ADMIN_EMAILS: "boss@gmail.com",
    SESSION_SECRET: "x".repeat(48), KEY_ENCRYPTION_SECRET: Buffer.alloc(32, 7).toString("base64"),
    ENGINE_TOKEN: "engine-secret-token", PERF_TWELVEDATA_KEY: "perf-key",
    CONFIG_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } },
  };
  const login = async (email, sub) => cookieOf(await call(env, "POST", "/api/auth/google", { body: { credential: await googleToken(email, sub) } }));
  env.admin = await login("boss@gmail.com", "1");
  env.alice = await login("alice@gmail.com", "2");
  env.bob = await login("bob@gmail.com", "3");
  env.carla = await login("carla@gmail.com", "4");
});
after(async () => { await Promise.allSettled(enFond); await pool?.end(); });

const profil = async (email) => (await pool.query("select * from profiles where email = $1", [email])).rows[0];
const joursRestants = (d) => (new Date(d).getTime() - Date.now()) / 86400000;

// ---------------------------------------------------------------------
test("montants exacts (BigInt) et calcul des sorties", () => {
  assert.equal(versUnites("39.07", 6), 39070000n);
  assert.equal(versUnites("39.070000000000000000", 18), 39070000000000000000n);
  assert.equal(depuisUnites(15230000n, 6), "15.23");
  assert.equal(depuisUnites(15000n, 8), "0.00015");
  const t = { direction: "buy", entree: 100, stop: 98.5, objectif: 103 };
  assert.equal(chercherSortie(t, [{ t: 1, high: 101, low: 99 }, { t: 2, high: 103.2, low: 100 }]).statut, "tp");
  assert.equal(chercherSortie(t, [{ t: 1, high: 103.5, low: 98 }]).statut, "sl", "les deux dans la même bougie → stop");
  // Stop au point d'entrée (+1 R) : actif à partir de la bougie qui suit l'entrée
  const be = { direction: "buy", entree: 100, stop: 98, objectif: 106 };
  const s1 = chercherSortie(be, [{ t: 1, high: 102.5, low: 99 }, { t: 2, high: 103, low: 101 }, { t: 3, high: 101, low: 99.9 }], { beR: 1 });
  assert.equal(s1.statut, "sl"); assert.equal(s1.sortie, 100); assert.equal(calculerR("buy", 100, 98, s1.sortie), 0);
  assert.equal(chercherSortie(be, [{ t: 1, high: 102.5, low: 99.5 }, { t: 2, high: 101, low: 99.9 }], { beR: 1 }), null,
    "seuil atteint sur la bougie d'entrée : pas encore déplacé");
  // Bougie d'exécution d'un ordre limite : l'objectif n'y compte pas, le stop si
  assert.equal(chercherSortie(be, [{ t: 1, high: 107, low: 99 }], { bougieExecution: true }), null);
  assert.equal(chercherSortie(be, [{ t: 1, high: 107, low: 97 }], { bougieExecution: true }).statut, "sl");
  assert.equal(calculerR("buy", 100, 98.5, 103), 2);
  assert.equal(calculerR("sell", 100, 101.5, 101.5), -1);
});

test("ventes fermées par défaut, offres publiques, routes admin protégées", async () => {
  const pub = await call(env, "GET", "/api/abonnement");
  assert.equal(pub.status, 200);
  assert.equal(pub.body.ventes_ouvertes, false);
  assert.equal(pub.body.plans.length, 3);
  assert.equal(pub.body.moi, null);

  const refus = await call(env, "POST", "/api/paiements", { cookie: env.alice, body: { plan_id: 1, moyen_id: 1 } });
  assert.equal(refus.status, 403);
  assert.equal((await call(env, "GET", "/api/admin/abonnement/revenus", { cookie: env.alice })).status, 403);
  assert.equal((await call(env, "PATCH", "/api/admin/abonnement/reglages", { cookie: env.alice, body: { ventes_ouvertes: true } })).status, 403);
});

test("administration : réglages, offres, cryptos (adresses vérifiées), codes promo", async () => {
  const a = env.admin;
  const r = await call(env, "PATCH", "/api/admin/abonnement/reglages", { cookie: a, body: { ventes_ouvertes: true, essai_jours: 2, parrainage_jours: 7 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.reglages.ventes_ouvertes, true);
  assert.equal(r.body.reglages.cgu_version, 1);

  const plan = await call(env, "POST", "/api/admin/abonnement/plans", { cookie: a, body: { nom: "Hebdo", duree_jours: 7, prix_usd: 5, avantages: "Ligne 1\nLigne 2", ordre: 0 } });
  assert.equal(plan.status, 201);
  assert.deepEqual(plan.body.plan.avantages, ["Ligne 1", "Ligne 2"]);
  assert.equal((await call(env, "PATCH", `/api/admin/abonnement/plans/${plan.body.plan.id}`, { cookie: a, body: { actif: false } })).body.plan.actif, false);

  // Adresse incohérente avec le réseau → refusée
  const mauvais = await call(env, "POST", "/api/admin/abonnement/moyens", { cookie: a, body: { nom: "usdt", reseau: "tron", reseau_libelle: "TRC20", adresse: BSC_ADDR, contrat: USDT_TRC20 } });
  assert.equal(mauvais.status, 400);

  const trc = await call(env, "POST", "/api/admin/abonnement/moyens", { cookie: a, body: {
    nom: "usdt", reseau: "tron", reseau_libelle: "TRC20", adresse: TRON_ADDR, contrat: USDT_TRC20, decimales: 6, stable: true,
    noeud_url: "https://api.trongrid.io", explorateur_tx: "https://tronscan.org/#/transaction/{hash}", confirmations: 1, ordre: 1 } });
  assert.equal(trc.status, 201, JSON.stringify(trc.body));
  assert.equal(trc.body.moyen.nom, "USDT");
  const bep = await call(env, "POST", "/api/admin/abonnement/moyens", { cookie: a, body: {
    nom: "USDT", reseau: "evm", reseau_libelle: "BEP20", adresse: BSC_ADDR, contrat: USDT_BEP20, decimales: 18, stable: true,
    noeud_url: "https://bsc-rpc.test", explorateur_tx: "https://bscscan.com/tx/{hash}", confirmations: 3, ordre: 2 } });
  assert.equal(bep.status, 201, JSON.stringify(bep.body));
  const btc = await call(env, "POST", "/api/admin/abonnement/moyens", { cookie: a, body: {
    nom: "BTC", reseau: "bitcoin", reseau_libelle: "Bitcoin", adresse: BTC_ADDR, decimales: 8, stable: false, symbole_prix: "btc",
    noeud_url: "https://mempool.test/api", confirmations: 1, ordre: 3 } });
  assert.equal(btc.status, 201, JSON.stringify(btc.body));
  const man = await call(env, "POST", "/api/admin/abonnement/moyens", { cookie: a, body: {
    nom: "SOL", reseau: "manuel", reseau_libelle: "Solana", adresse: "7cVfgArCheMR6Cs4t6vz5rfnqd56vZq4ndaBrY5xkxXy", stable: false, taux_secours_usd: 150 } });
  assert.equal(man.status, 201, JSON.stringify(man.body));
  env.moyens = { trc: trc.body.moyen.id, bep: bep.body.moyen.id, btc: btc.body.moyen.id, man: man.body.moyen.id };

  // Test d'une transaction depuis l'admin (outil de contrôle de la configuration)
  monde.tron.push({ transaction_id: "a".repeat(64), to: TRON_ADDR, value: 1500000, confirmed: true, block_timestamp: Date.now(), token: USDT_TRC20 });
  const essai = await call(env, "POST", `/api/admin/abonnement/moyens/${env.moyens.trc}`, { cookie: a, body: { tx_hash: "A".repeat(64) } });
  assert.equal(essai.body.etat, "ok");
  assert.equal(essai.body.montant, "1.5");
  assert.equal(essai.body.destinataire_ok, true);

  assert.equal((await call(env, "POST", "/api/admin/abonnement/promos", { cookie: a, body: { code: "gratuit", type: "pourcentage", valeur: 100, utilisations_max: 1 } })).status, 201);
  assert.equal((await call(env, "POST", "/api/admin/abonnement/promos", { cookie: a, body: { code: "BONUS10", type: "jours", valeur: 10 } })).status, 201);
  assert.equal((await call(env, "POST", "/api/admin/abonnement/promos", { cookie: a, body: { code: "X", type: "jours", valeur: 10 } })).status, 400);
  assert.equal((await call(env, "POST", "/api/admin/abonnement/promos", { cookie: a, body: { code: "TROP", type: "pourcentage", valeur: 150 } })).status, 400);

  const pub = await call(env, "GET", "/api/abonnement");
  assert.equal(pub.body.plans.length, 3, "l'offre désactivée n'est pas publique");
  assert.equal(pub.body.moyens.length, 4);
  assert.equal(pub.body.moyens.find((m) => m.nom === "SOL").verification_auto, false);
  assert.ok(!("adresse" in pub.body.moyens[0]), "les adresses ne sont données qu'à la commande");
});

test("conditions obligatoires, puis essai gratuit une seule fois", async () => {
  const c = env.carla;
  const sansCgu = await call(env, "POST", "/api/abonnement/essai", { cookie: c, body: {} });
  assert.equal(sansCgu.status, 400);
  assert.match(sansCgu.body.error, /conditions/);
  assert.equal((await call(env, "POST", "/api/abonnement/cgu", { cookie: c, body: { version: 99 } })).status, 409);
  assert.equal((await call(env, "POST", "/api/abonnement/cgu", { cookie: c, body: { version: 1 } })).status, 200);

  let moi = (await call(env, "GET", "/api/abonnement", { cookie: c })).body.moi;
  assert.equal(moi.essai_disponible, true);
  assert.match(moi.code_parrainage, /^[A-Z2-9]{6}$/);

  const essai = await call(env, "POST", "/api/abonnement/essai", { cookie: c, body: {} });
  assert.equal(essai.status, 200);
  assert.ok(Math.abs(joursRestants(essai.body.jusqu_au) - 2) < 0.01);
  assert.equal((await call(env, "GET", "/api/me", { cookie: c })).body.profile.has_strategy_access, true);
  assert.equal((await call(env, "POST", "/api/abonnement/essai", { cookie: c, body: {} })).status, 400);
  moi = (await call(env, "GET", "/api/abonnement", { cookie: c })).body.moi;
  assert.equal(moi.essai_disponible, false);
  assert.ok(kv.get("config_version"), "le moteur doit relire la liste des abonnés");
  const { rows } = await pool.query("select title from user_notifications u join profiles p on p.id = u.user_id where p.email = 'carla@gmail.com'");
  assert.ok(rows.some((r) => /Essai gratuit/.test(r.title)));
});

test("parrainage : code enregistré, pas soi-même", async () => {
  const carla = (await call(env, "GET", "/api/abonnement", { cookie: env.carla })).body.moi.code_parrainage;
  assert.equal((await call(env, "POST", "/api/abonnement/parrain", { cookie: env.carla, body: { code: carla } })).status, 400);
  assert.equal((await call(env, "POST", "/api/abonnement/parrain", { cookie: env.bob, body: { code: "ZZZZZZ" } })).status, 404);
  assert.equal((await call(env, "POST", "/api/abonnement/parrain", { cookie: env.bob, body: { code: carla.toLowerCase() } })).status, 200);
  assert.equal((await call(env, "POST", "/api/abonnement/parrain", { cookie: env.bob, body: { code: carla } })).status, 400, "un seul parrain");
});

test("paiement USDT TRC20 vérifié automatiquement → accès, reçu, notifications", async () => {
  const al = env.alice;
  await call(env, "POST", "/api/abonnement/cgu", { cookie: al, body: { version: 1 } });
  const cmd = await call(env, "POST", "/api/paiements", { cookie: al, body: { plan_id: 1, moyen_id: env.moyens.trc } });
  assert.equal(cmd.status, 201, JSON.stringify(cmd.body));
  const p = cmd.body.paiement;
  assert.match(p.reference, /^MA-[A-Z2-9]{6}$/);
  assert.equal(p.adresse, TRON_ADDR);
  assert.equal(p.qr, TRON_ADDR);
  const montant = Number(p.montant);
  assert.ok(montant > 15 && montant <= 15.6, `montant unique ${p.montant}`);

  // Une 2e commande ouverte en même temps a forcément un montant différent
  await call(env, "POST", "/api/abonnement/cgu", { cookie: env.bob, body: { version: 1 } });
  const autre = await call(env, "POST", "/api/paiements", { cookie: env.bob, body: { plan_id: 1, moyen_id: env.moyens.trc } });
  assert.notEqual(autre.body.paiement.montant, p.montant);

  // Hash au mauvais format
  assert.equal((await call(env, "POST", `/api/paiements/${p.id}`, { cookie: al, body: { action: "hash", tx_hash: "123" } })).status, 400);
  // La commande d'Alice n'est pas visible par Bob
  assert.equal((await call(env, "GET", `/api/paiements/${p.id}`, { cookie: env.bob })).status, 404);

  const hash = "b".repeat(64);
  monde.tron.push({ transaction_id: hash, to: TRON_ADDR, value: Number(versUnites(p.montant, 6)), confirmed: true, block_timestamp: Date.now(), token: USDT_TRC20 });
  kv.delete("config_version");
  const ok = await call(env, "POST", `/api/paiements/${p.id}`, { cookie: al, body: { action: "hash", tx_hash: "0x" + hash.toUpperCase() } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.paiement.statut, "valide", ok.body.paiement.verif_message);
  assert.equal(ok.body.paiement.validation, "auto");
  assert.equal(ok.body.paiement.recu_numero, 1);
  assert.equal(ok.body.paiement.lien_tx, `https://tronscan.org/#/transaction/${hash}`);
  assert.ok(Math.abs(joursRestants(ok.body.paiement.acces_jusqu_au) - 30) < 0.01);
  assert.ok(kv.get("config_version"));
  const alice = await profil("alice@gmail.com");
  assert.equal(alice.strategy_access, true);

  const notes = (await pool.query("select b.title, b.target_user_id, b.status from broadcasts b order by id")).rows;
  assert.ok(notes.some((n) => n.title === "✅ Abonnement activé" && n.target_user_id === alice.id && n.status === "pending"));
  assert.ok(notes.some((n) => n.title === "💰 Paiement reçu"));

  // La même transaction ne sert pas deux fois
  const reutilise = await call(env, "POST", `/api/paiements/${autre.body.paiement.id}`, { cookie: env.bob, body: { action: "hash", tx_hash: hash } });
  assert.equal(reutilise.status, 409);
});

test("montant différent → à vérifier → validation manuelle par l'admin (jours ajoutés à la fin)", async () => {
  const al = env.alice;
  const avant = (await profil("alice@gmail.com")).strategy_access_until;
  const cmd = (await call(env, "POST", "/api/paiements", { cookie: al, body: { plan_id: 2, moyen_id: env.moyens.trc, code_promo: "bonus10" } })).body.paiement;
  assert.equal(cmd.jours_bonus, 10);
  const hash = "c".repeat(64);
  monde.tron.push({ transaction_id: hash, to: TRON_ADDR, value: Number(versUnites(cmd.montant, 6)) - 1000000, confirmed: true, block_timestamp: Date.now(), token: USDT_TRC20 });
  const r = await call(env, "POST", `/api/paiements/${cmd.id}`, { cookie: al, body: { action: "hash", tx_hash: hash } });
  assert.equal(r.body.paiement.statut, "a_verifier");
  assert.match(r.body.paiement.verif_message, /inférieur/);

  const liste = await call(env, "GET", "/api/admin/abonnement/paiements?statut=a_verifier", { cookie: env.admin });
  assert.equal(liste.body.paiements[0].id, cmd.id);
  assert.equal(liste.body.paiements[0].email, "alice@gmail.com");

  const v = await call(env, "POST", `/api/admin/abonnement/paiements/${cmd.id}`, { cookie: env.admin, body: { action: "valider", note: "1 USDT de frais accepté" } });
  assert.equal(v.body.paiement.statut, "valide");
  assert.equal(v.body.paiement.validation, "manuel");
  const apres = (await profil("alice@gmail.com")).strategy_access_until;
  const ajout = (new Date(apres) - new Date(avant)) / 86400000;
  assert.ok(Math.abs(ajout - 100) < 0.01, `90 jours + 10 bonus ajoutés à la fin (${ajout})`);
  assert.equal((await pool.query("select utilisations from codes_promo where code = 'BONUS10'")).rows[0].utilisations, 1);
  assert.equal((await call(env, "POST", `/api/admin/abonnement/paiements/${cmd.id}`, { cookie: env.admin, body: { action: "valider" } })).status, 409);
});

test("USDT BEP20 (EVM) : attente des confirmations puis validation ; parrain récompensé", async () => {
  const bob = env.bob;
  const cmd = (await call(env, "POST", "/api/paiements", { cookie: bob, body: { plan_id: 1, moyen_id: env.moyens.bep } })).body.paiement;
  // L'ancienne commande TRC20 en attente de Bob est annulée automatiquement
  assert.equal((await pool.query("select count(*)::int as n from paiements p join profiles u on u.id = p.user_id where u.email = 'bob@gmail.com' and p.statut = 'en_attente'")).rows[0].n, 1);

  const hash = "0x" + "d".repeat(64);
  monde.evm[hash] = { to: BSC_ADDR, contrat: USDT_BEP20, value: versUnites(cmd.montant, 18), bloc: 99 };
  const r = await call(env, "POST", `/api/paiements/${cmd.id}`, { cookie: bob, body: { action: "hash", tx_hash: hash } });
  assert.equal(r.body.paiement.statut, "verification");
  assert.equal(r.body.paiement.confirmations, 2);

  monde.evmHauteur = 101;
  await pool.query("update paiements set derniere_verif = now() - interval '1 minute' where id = $1", [cmd.id]);
  const ok = await call(env, "POST", `/api/paiements/${cmd.id}`, { cookie: bob, body: { action: "verifier" } });
  assert.equal(ok.body.paiement.statut, "valide", ok.body.paiement.verif_message);

  const carla = await profil("carla@gmail.com");
  assert.ok(joursRestants(carla.strategy_access_until) > 8.9, "essai 2 j + 7 j de parrainage");
  assert.equal((await pool.query("select count(*)::int as n from parrainages")).rows[0].n, 1);
  const moi = (await call(env, "GET", "/api/abonnement", { cookie: env.carla })).body.moi;
  assert.equal(moi.filleuls, 1);
});

test("Bitcoin : prix en direct, mauvais destinataire refusé puis bon paiement", async () => {
  const al = env.alice;
  const cmd = (await call(env, "POST", "/api/paiements", { cookie: al, body: { plan_id: 1, moyen_id: env.moyens.btc } })).body.paiement;
  assert.ok(Number(cmd.montant) > 0.00015 && Number(cmd.montant) < 0.0001601, cmd.montant);
  assert.equal(cmd.qr, `bitcoin:${BTC_ADDR}?amount=${cmd.montant}`);

  const faux = "e".repeat(64);
  monde.btc[faux] = { vout: [{ address: "bc1qautreadresse000000000000000000000000000", sats: 99999 }], height: 800000 };
  const r1 = await call(env, "POST", `/api/paiements/${cmd.id}`, { cookie: al, body: { action: "hash", tx_hash: faux } });
  assert.equal(r1.body.paiement.statut, "en_attente");
  assert.equal(r1.body.paiement.tx_hash, null);
  assert.match(r1.body.paiement.verif_message, /adresse/);

  const bon = "f".repeat(64);
  monde.btc[bon] = { vout: [{ address: BTC_ADDR, sats: Number(versUnites(cmd.montant, 8)) }], height: 800000 };
  const r2 = await call(env, "POST", `/api/paiements/${cmd.id}`, { cookie: al, body: { action: "hash", tx_hash: bon } });
  assert.equal(r2.body.paiement.statut, "valide", r2.body.paiement.verif_message);
});

test("crypto sans vérification automatique → l'admin est prévenu et refuse", async () => {
  const al = env.alice;
  const cmd = (await call(env, "POST", "/api/paiements", { cookie: al, body: { plan_id: 1, moyen_id: env.moyens.man } })).body.paiement;
  assert.ok(Math.abs(Number(cmd.montant) - 0.1) < 0.002, cmd.montant);
  const r = await call(env, "POST", `/api/paiements/${cmd.id}`, { cookie: al, body: { action: "hash", tx_hash: "5VERYlongSolanaSignature123" } });
  assert.equal(r.body.paiement.statut, "a_verifier");
  const refus = await call(env, "POST", `/api/admin/abonnement/paiements/${cmd.id}`, { cookie: env.admin, body: { action: "rejeter", note: "Aucun paiement reçu" } });
  assert.equal(refus.body.paiement.statut, "rejete");
});

test("code promo 100 % : activé sans paiement, utilisable une seule fois", async () => {
  const pr = await call(env, "POST", "/api/abonnement/promo", { cookie: env.carla, body: { code: "GRATUIT", plan_id: 1 } });
  assert.equal(pr.body.prix, 0);
  const cmd = await call(env, "POST", "/api/paiements", { cookie: env.carla, body: { plan_id: 1, code_promo: "gratuit" } });
  assert.equal(cmd.status, 201, JSON.stringify(cmd.body));
  assert.equal(cmd.body.paiement.statut, "valide");
  assert.equal(cmd.body.paiement.validation, "gratuit");
  const encore = await call(env, "POST", "/api/abonnement/promo", { cookie: env.bob, body: { code: "GRATUIT", plan_id: 1 } });
  assert.equal(encore.status, 400);
});

test("tâches : commandes expirées, rappels sans doublon, jeton du réveil externe", async () => {
  const cmd = (await call(env, "POST", "/api/paiements", { cookie: env.bob, body: { plan_id: 1, moyen_id: env.moyens.trc } })).body.paiement;
  await pool.query("update paiements set expire_le = now() - interval '1 minute' where id = $1", [cmd.id]);
  await pool.query("update profiles set strategy_access_until = now() + interval '2 days', rappel_abonnement = null where email = 'bob@gmail.com'");

  assert.equal((await call(env, "POST", "/api/cron/abonnement", { headers: { authorization: "Bearer faux" } })).status, 401);
  const r = await call(env, "POST", "/api/cron/abonnement", { headers: { authorization: "Bearer engine-secret-token" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.rappels, 1);
  assert.equal((await pool.query("select statut from paiements where id = $1", [cmd.id])).rows[0].statut, "expire");
  const r2 = await call(env, "GET", "/api/cron/abonnement", { headers: { authorization: "Bearer engine-secret-token" } });
  assert.equal(r2.body.rappels, 0, "pas deux fois le même rappel");
  // Passage au dernier jour → nouveau rappel
  await pool.query("update profiles set strategy_access_until = now() + interval '20 hours' where email = 'bob@gmail.com'");
  assert.equal((await call(env, "POST", "/api/cron/abonnement", { headers: { authorization: "Bearer engine-secret-token" } })).body.rappels, 1);
});

test("performances réelles : import des signaux, TP touché, sortie « tendance invalidée »", async () => {
  const { rows: [st] } = await pool.query("select id from strategies limit 1");
  const t0 = new Date(Date.now() - 3 * 3600 * 1000);
  t0.setUTCMinutes(0, 0, 0);
  const iso = t0.toISOString();
  await pool.query(`insert into signals (source, strategy_id, symbol, timeframe, direction, price, title, message, payload, dedupe_key)
    values ('confluence', $1, 'XAU/USD', '15min', 'buy', 100, 'Achat', 'm', $2::jsonb, 'k1'),
           ('confluence', $1, 'XAU/USD', '15min', 'sell', 200, 'Vente', 'm', $3::jsonb, 'k2'),
           ('confluence', $1, 'XAU/USD', '15min', 'buy', 199, 'Invalidé', 'm', $4::jsonb, 'k3')`,
  [st.id,
    JSON.stringify({ kind: "entry", stop_loss: 98.5, take_profit: 103, candle_time: iso }),
    JSON.stringify({ kind: "entry", stop_loss: 203, take_profit: 194, candle_time: new Date(t0.getTime() + 900000).toISOString() }),
    JSON.stringify({ kind: "invalidation", signal_time: new Date(t0.getTime() + 900000).toISOString() })]);
  const d = (min) => new Date(t0.getTime() + min * 60000).toISOString().slice(0, 19).replace("T", " ");
  monde.bougies = [
    { datetime: d(15), open: "100", high: "101", low: "99.5", close: "100.5" },
    { datetime: d(30), open: "100.5", high: "103.4", low: "100.2", close: "103" },
  ];
  const r = await call(env, "POST", "/api/admin/abonnement/performances", { cookie: env.admin, body: { action: "actualiser" } });
  assert.equal(r.status, 200);
  const { rows } = await pool.query("select direction, statut, r::float from performances_trades order by signal_id");
  assert.deepEqual(rows, [{ direction: "buy", statut: "tp", r: 2 }, { direction: "sell", statut: "sortie", r: 0.333 }]);

  const pub = await call(env, "GET", "/api/performances");
  assert.equal(pub.body.resume.trades, 2);
  assert.equal(pub.body.resume.gagnants, 2);
  assert.equal(pub.body.derniers.length, 2);
  // L'admin peut retirer un trade des statistiques
  const sig = (await pool.query("select signal_id from performances_trades where statut = 'tp'")).rows[0].signal_id;
  await call(env, "POST", "/api/admin/abonnement/performances", { cookie: env.admin, body: { signal_id: Number(sig), exclu: true } });
  assert.equal((await call(env, "GET", "/api/performances")).body.resume.trades, 1);

  // Aperçu des signaux pour les non-abonnés : aucun niveau
  const ap = await call(env, "GET", "/api/signaux/apercu", { cookie: env.bob });
  assert.equal(ap.body.signaux.length, 3);
  assert.ok(!JSON.stringify(ap.body).includes("98.5"));
});

test("tableau de bord des revenus", async () => {
  const r = await call(env, "GET", "/api/admin/abonnement/revenus", { cookie: env.admin });
  assert.equal(r.status, 200);
  const c = r.body.chiffres;
  assert.equal(c.abonnes_payants, 2);          // Alice et Bob
  assert.equal(c.revenus_total, 15 + 39 + 15 + 15); // TRC20 + trimestriel + BEP20 + BTC (le code 100 % compte 0)
  assert.equal(c.parrainages, 1);
  assert.ok(r.body.fins.some((f) => f.email === "bob@gmail.com"));
});
