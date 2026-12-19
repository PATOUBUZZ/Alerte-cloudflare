/* =====================================================================
   tests/api.test.js — Tests de l'API contre un PostgreSQL local.

   Lancement :  TEST_DATABASE_URL=postgresql://... npm test
   La base de test est VIDÉE puis recréée avec database/migrations.
   Google, Twelve Data et KV sont simulés : aucun appel extérieur.
   ===================================================================== */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import pg from "pg";

import { decryptApiKey } from "../lib/crypto.js";
import { resetJwksCache } from "../lib/google.js";

const DB_URL = process.env.TEST_DATABASE_URL;
if (!DB_URL) {
  console.log("TEST_DATABASE_URL absent : tests API ignorés");
  process.exit(0);
}

// ---------------------------------------------------------------------
// Routeur minimal qui imite Cloudflare Pages Functions
// ---------------------------------------------------------------------
const ROUTES = [
  ["/api/auth/google", "auth/google.js"], ["/api/auth/logout", "auth/logout.js"], ["/api/me", "me.js"],
  ["/api/symbols", "symbols.js"], ["/api/alerts", "alerts/index.js"], ["/api/alerts/:id", "alerts/[id].js"],
  ["/api/strategies", "strategies/index.js"], ["/api/strategies/:id/mute", "strategies/[id]/mute.js"],
  ["/api/settings", "settings.js"], ["/api/telegram/link", "telegram/link.js"],
  ["/api/push", "push/index.js"], ["/api/push/:id", "push/[id].js"],
  ["/api/test-notification", "test-notification.js"], ["/api/notification-log", "notification-log.js"],
  ["/api/apikey", "apikey.js"], ["/api/signals", "signals.js"],
  ["/api/admin/stats", "admin/stats.js"], ["/api/admin/users", "admin/users/index.js"],
  ["/api/admin/users/:id", "admin/users/[id].js"], ["/api/admin/strategies", "admin/strategies/index.js"],
  ["/api/admin/strategies/:id", "admin/strategies/[id].js"], ["/api/admin/symbols", "admin/symbols/index.js"],
  ["/api/admin/symbols/:id", "admin/symbols/[id].js"], ["/api/admin/signals", "admin/signals.js"],
  ["/api/admin/log", "admin/log.js"], ["/api/engine/version", "engine/version.js"],
  ["/api/engine/heartbeat", "engine/heartbeat.js"],
  ["/api/admin/backtests", "admin/backtests/index.js"], ["/api/admin/backtests/:id", "admin/backtests/[id].js"],
  ["/api/telegram/verify", "telegram/verify.js"], ["/api/telegram/confirm", "telegram/confirm.js"],
  ["/api/messages", "messages/index.js"], ["/api/messages/read", "messages/read.js"],
  ["/api/admin/broadcasts", "admin/broadcasts/index.js"],
];
const FN = new URL("../functions/api/", import.meta.url);
const rootMw = await import(new URL("_middleware.js", FN));
const engineMw = await import(new URL("engine/_middleware.js", FN));

function match(path) {
  for (const [pattern, file] of ROUTES) {
    const keys = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$");
    const m = re.exec(path);
    if (m) return { file, params: Object.fromEntries(keys.map((k, i) => [k, m[i + 1]])) };
  }
  return null;
}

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
  const handler = async (ctx) => (mod[name] ? mod[name](ctx) : new Response("405", { status: 405 }));
  const context = { request, env, params: route.params, data: {} };
  const res = await rootMw.onRequest({
    ...context,
    next: () => (path.startsWith("/api/engine/") ? engineMw.onRequest({ ...context, next: () => handler(context) }) : handler(context)),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get("set-cookie") };
}

// ---------------------------------------------------------------------
// Faux Google (clé RSA locale) et faux Twelve Data
// ---------------------------------------------------------------------
const CLIENT_ID = "test-client.apps.googleusercontent.com";
const rsa = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]);
const publicJwk = { ...(await crypto.subtle.exportKey("jwk", rsa.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const b64url = (obj) => Buffer.from(typeof obj === "string" ? obj : JSON.stringify(obj)).toString("base64url");

async function googleToken(email, sub, overrides = {}) {
  const head = b64url({ alg: "RS256", kid: "k1", typ: "JWT" });
  const payload = b64url({ iss: "https://accounts.google.com", aud: CLIENT_ID, sub, email, email_verified: true,
    name: email.split("@")[0], exp: Math.floor(Date.now() / 1000) + 600, ...overrides });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", rsa.privateKey, new TextEncoder().encode(`${head}.${payload}`));
  return `${head}.${payload}.${Buffer.from(sig).toString("base64url")}`;
}

const fakeFetch = async (url) => {
  if (String(url).includes("googleapis.com/oauth2/v3/certs")) {
    return new Response(JSON.stringify({ keys: [publicJwk] }), { headers: { "cache-control": "max-age=60" } });
  }
  if (String(url).includes("api.twelvedata.com")) {
    const bad = String(url).includes("apikey=BAD");
    return new Response(JSON.stringify(bad ? { code: 401, status: "error", message: "invalid" } : { price: "1.08" }));
  }
  throw new Error("appel réseau inattendu " + url);
};

// ---------------------------------------------------------------------
let pool, env;
const kv = new Map();

before(async () => {
  pool = new pg.Pool({ connectionString: DB_URL });
  await pool.query("drop schema public cascade; create schema public;");
  for (const f of ["001_schema.sql", "002_admin_and_roles.sql"]) {
    await pool.query(readFileSync(new URL(`../../database/migrations/${f}`, import.meta.url), "utf8"));
  }
  await pool.query(readFileSync(new URL("../../database/seed.sql", import.meta.url), "utf8"));
  // 004 donne des droits aux rôles app_api / app_engine : on les crée s'ils manquent
  await pool.query(`do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'app_api') then create role app_api; end if;
    if not exists (select 1 from pg_roles where rolname = 'app_engine') then create role app_engine; end if;
  end $$;`);
  await pool.query(readFileSync(new URL("../../database/migrations/004_backtests.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../database/migrations/005_backtests_long.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../database/migrations/006_notifications_theme.sql", import.meta.url), "utf8"));
  await pool.query(readFileSync(new URL("../../database/migrations/008_ipa.sql", import.meta.url), "utf8"));
  resetJwksCache();
  env = {
    __sql: { query: async (t, p = []) => (await pool.query(t, p)).rows },
    __fetch: fakeFetch,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    ADMIN_EMAILS: "boss@gmail.com",
    SESSION_SECRET: "x".repeat(48),
    KEY_ENCRYPTION_SECRET: Buffer.alloc(32, 7).toString("base64"),
    ENGINE_TOKEN: "engine-secret-token",
    CONFIG_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } },
  };
});
after(async () => pool?.end());

const cookieOf = (res) => res.cookie.split(";")[0];

test("connexion Google, rôles et protections", async () => {
  // jeton pour une autre application → refusé
  const wrongAud = await call(env, "POST", "/api/auth/google", { body: { credential: await googleToken("a@gmail.com", "1", { aud: "x" }) } });
  assert.equal(wrongAud.status, 401);

  const admin = await call(env, "POST", "/api/auth/google", { body: { credential: await googleToken("boss@gmail.com", "100") } });
  assert.equal(admin.status, 200);
  assert.equal(admin.body.profile.role, "admin");
  assert.match(admin.cookie, /HttpOnly; Secure; SameSite=Lax/);

  const user = await call(env, "POST", "/api/auth/google", { body: { credential: await googleToken("client@gmail.com", "200") } });
  assert.equal(user.body.profile.role, "user");
  assert.equal(user.body.profile.has_strategy_access, false);
  env.adminCookie = cookieOf(admin);
  env.userCookie = cookieOf(user);
  env.userId = user.body.profile.id;

  assert.equal((await call(env, "GET", "/api/me")).status, 401);                                    // sans cookie
  assert.equal((await call(env, "GET", "/api/me", { cookie: "__Host-ma_session=faux.cookie" })).status, 401);
  assert.equal((await call(env, "GET", "/api/admin/users", { cookie: env.userCookie })).status, 403);
  // CSRF : modification sans l'en-tête X-Requested-With
  const csrf = await call(env, "POST", "/api/alerts", { cookie: env.userCookie, body: {}, headers: { "x-requested-with": "" } });
  assert.equal(csrf.status, 403);
});

test("alertes de prix : création, limite, modification, droits", async () => {
  const c = env.userCookie;
  const { body: { symbols } } = await call(env, "GET", "/api/symbols", { cookie: c });
  assert.ok(symbols.length > 5 && symbols.every((s) => s.symbol !== "SPX"));   // indices inactifs masqués

  kv.delete("config_version");
  const created = await call(env, "POST", "/api/alerts", { cookie: c, body: { symbol_id: symbols[0].id, condition: "above", target_price: 1.1, repeat: true } });
  assert.equal(created.status, 201);
  assert.ok(kv.get("config_version"), "la version KV doit changer");

  assert.equal((await call(env, "POST", "/api/alerts", { cookie: c, body: { symbol_id: symbols[0].id, condition: "nimporte", target_price: 1 } })).status, 400);
  assert.equal((await call(env, "POST", "/api/alerts", { cookie: c, body: { symbol_id: symbols[0].id, condition: "below", target_price: -3 } })).status, 400);

  // L'admin limite le compte à 1 alerte → la 2e est refusée par le trigger SQL
  await call(env, "PATCH", `/api/admin/users/${env.userId}`, { cookie: env.adminCookie, body: { max_price_alerts: 1 } });
  const refused = await call(env, "POST", "/api/alerts", { cookie: c, body: { symbol_id: symbols[0].id, condition: "below", target_price: 1 } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Limite atteinte/);

  // Modification : le moteur l'avait désarmée, changer le niveau la réarme
  await pool.query("update price_alerts set armed = false where id = $1", [created.body.id]);
  assert.equal((await call(env, "PATCH", `/api/alerts/${created.body.id}`, { cookie: c, body: { target_price: 1.2 } })).status, 200);
  const { rows: [a] } = await pool.query("select armed, target_price from price_alerts where id = $1", [created.body.id]);
  assert.equal(a.armed, true);
  assert.equal(Number(a.target_price), 1.2);

  // Un autre compte (admin) ne peut pas modifier l'alerte de l'utilisateur via la route utilisateur
  assert.equal((await call(env, "DELETE", `/api/alerts/${created.body.id}`, { cookie: env.adminCookie })).status, 404);
  assert.equal((await call(env, "DELETE", `/api/alerts/${created.body.id}`, { cookie: c })).status, 200);
});

test("clé API : test Twelve Data, chiffrement, jamais renvoyée en clair", async () => {
  const c = env.userCookie;
  assert.equal((await call(env, "PUT", "/api/apikey", { cookie: c, body: { key: "BAD" + "0".repeat(29) } })).status, 400);
  const plain = "abcdef0123456789abcdef0123456789";
  const res = await call(env, "PUT", "/api/apikey", { cookie: c, body: { key: plain } });
  assert.equal(res.status, 200);
  assert.equal(res.body.key.key_hint, "••••6789");
  assert.equal(res.body.key.status, "valid");
  assert.ok(!JSON.stringify(res.body).includes(plain));

  const { rows: [k] } = await pool.query("select key_ciphertext from api_keys where user_id = $1", [env.userId]);
  assert.ok(!k.key_ciphertext.includes(plain));
  assert.equal(await decryptApiKey(k.key_ciphertext, env.userId, env.KEY_ENCRYPTION_SECRET), plain);
  // copié sur un autre compte, le chiffré ne se déchiffre pas (AAD = id utilisateur)
  await assert.rejects(decryptApiKey(k.key_ciphertext, "00000000-0000-0000-0000-000000000000", env.KEY_ENCRYPTION_SECRET));
});

test("stratégies : verrouillées puis ouvertes par l'admin", async () => {
  const c = env.userCookie;
  const locked = await call(env, "GET", "/api/strategies", { cookie: c });
  assert.equal(locked.body.locked, true);
  assert.equal(locked.body.strategies.length, 0);

  const { body: { strategies } } = await call(env, "GET", "/api/admin/strategies", { cookie: env.adminCookie });
  assert.equal((await call(env, "PUT", `/api/strategies/${strategies[0].id}/mute`, { cookie: c })).status, 403);

  const until = new Date(Date.now() + 7 * 864e5).toISOString();
  await call(env, "PATCH", `/api/admin/users/${env.userId}`, { cookie: env.adminCookie, body: { strategy_access: true, strategy_access_until: until } });
  const open = await call(env, "GET", "/api/strategies", { cookie: c });
  assert.equal(open.body.locked, false);
  assert.equal(open.body.strategies.length, 2);

  await call(env, "PUT", `/api/strategies/${strategies[0].id}/mute`, { cookie: c });
  const muted = await call(env, "GET", "/api/strategies", { cookie: c });
  assert.equal(muted.body.strategies.filter((s) => s.muted).length, 1);

  // Accès expiré → de nouveau verrouillé
  await call(env, "PATCH", `/api/admin/users/${env.userId}`, { cookie: env.adminCookie, body: { strategy_access_until: "2020-01-01" } });
  assert.equal((await call(env, "GET", "/api/strategies", { cookie: c })).body.locked, true);
});

test("admin : stratégies, symboles, garde-fous", async () => {
  const a = env.adminCookie;
  const { body: { symbols } } = await call(env, "GET", "/api/admin/symbols", { cookie: a });
  const created = await call(env, "POST", "/api/admin/strategies", { cookie: a, body: {
    name: "Test M5", type: "confluence", symbol_id: symbols[0].id, timeframe: "5min", params: { ma_fast: 9 } } });
  assert.equal(created.status, 201);
  assert.equal((await call(env, "PATCH", `/api/admin/strategies/${created.body.id}`, { cookie: a, body: { is_active: false } })).status, 200);
  assert.equal((await call(env, "POST", "/api/admin/strategies", { cookie: a, body: { name: "X", type: "magie", symbol_id: 1, timeframe: "5min" } })).status, 400);
  assert.equal((await call(env, "DELETE", `/api/admin/strategies/${created.body.id}`, { cookie: a })).status, 200);
  // Stratégie IPA : création, puis réglages refusés
  const ipa = await call(env, "POST", "/api/admin/strategies", { cookie: a, body: {
    name: "IPA M15", type: "ipa", symbol_id: symbols[0].id, timeframe: "15min",
    params: { setup: "both", session_filter: true, sessions: ["07:00-10:00"], min_rr: 2 } } });
  assert.equal(ipa.status, 201, JSON.stringify(ipa.body));
  for (const bad of [{ setup: "magie" }, { entry_level: "haut" }, { sessions: ["7h-10h"] }, { swing_bars: 0 },
    { session_filter: true, sessions: [] }, { premium_discount: "oui" }]) {
    const r = await call(env, "POST", "/api/admin/strategies", { cookie: a, body: {
      name: "IPA X", type: "ipa", symbol_id: symbols[0].id, timeframe: "15min", params: bad } });
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  assert.equal((await call(env, "DELETE", `/api/admin/strategies/${ipa.body.id}`, { cookie: a })).status, 200);

  assert.equal((await call(env, "POST", "/api/admin/symbols", { cookie: a, body: { symbol: "nzd/usd", display_name: "Kiwi", market: "forex" } })).status, 201);
  assert.equal((await call(env, "POST", "/api/admin/symbols", { cookie: a, body: { symbol: "NZD/USD", display_name: "Kiwi", market: "forex" } })).status, 409);

  const { body: { profile } } = await call(env, "GET", "/api/me", { cookie: a });
  assert.equal((await call(env, "PATCH", `/api/admin/users/${profile.id}`, { cookie: a, body: { role: "user" } })).status, 400);

  const stats = await call(env, "GET", "/api/admin/stats", { cookie: a });
  assert.equal(stats.body.stats.users_total, 2);
});

test("notifications : réglages, Telegram, push, test limité", async () => {
  const c = env.userCookie;
  assert.equal((await call(env, "PATCH", "/api/settings", { cookie: c, body: { webhook_url: "http://exemple.com" } })).status, 400);
  const s = await call(env, "PATCH", "/api/settings", { cookie: c, body: { webhook_url: "https://ntfy.sh/abc", webhook_format: "ntfy", notify_webhook: true } });
  assert.equal(s.body.profile.notify_webhook, true);
  // l'utilisateur ne peut pas changer son rôle par cette route (champ ignoré)
  await call(env, "PATCH", "/api/settings", { cookie: c, body: { role: "admin", notify_telegram: false } });
  assert.equal((await call(env, "GET", "/api/me", { cookie: c })).body.profile.role, "user");

  const link = await call(env, "POST", "/api/telegram/link", { cookie: c });
  assert.match(link.body.code, /^[a-f0-9]{24}$/);

  const sub = await call(env, "POST", "/api/push", { cookie: c, body: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "p", auth: "a" } } });
  assert.equal(sub.status, 201);
  const { body: { devices } } = await call(env, "GET", "/api/push", { cookie: c });
  assert.equal(devices.length, 1);
  assert.equal((await call(env, "DELETE", `/api/push/${devices[0].id}`, { cookie: c })).status, 200);

  assert.equal((await call(env, "POST", "/api/test-notification", { cookie: c })).status, 201);
  assert.equal((await call(env, "POST", "/api/test-notification", { cookie: c })).status, 429);
});

test("routes du moteur : jeton obligatoire, KV seulement", async () => {
  assert.equal((await call(env, "GET", "/api/engine/version")).status, 401);
  const auth = { authorization: "Bearer engine-secret-token" };
  const v = await call(env, "GET", "/api/engine/version", { headers: auth });
  assert.equal(v.body.version, kv.get("config_version"));
  assert.equal((await call(env, "POST", "/api/engine/heartbeat", { headers: auth, body: { alerts: 3 } })).status, 200);
  assert.equal(JSON.parse(kv.get("engine_heartbeat")).alerts, 3);
});

test("backtests : lancement, copie des réglages, droits, limite", async () => {
  const a = env.adminCookie;
  const { body: { strategies } } = await call(env, "GET", "/api/admin/strategies", { cookie: a });
  const st = strategies.find((x) => x.type === "confluence");

  assert.equal((await call(env, "POST", "/api/admin/backtests", { cookie: env.userCookie, body: { strategy_id: st.id } })).status, 403);
  assert.equal((await call(env, "POST", "/api/admin/backtests", { cookie: a, body: { strategy_id: st.id, split_ratio: 0.3 } })).status, 400);
  assert.equal((await call(env, "POST", "/api/admin/backtests", { cookie: a, body: { strategy_id: st.id, bars: 100 } })).status, 400);
  assert.equal((await call(env, "POST", "/api/admin/backtests", { cookie: a, body: { strategy_id: st.id, bars: 60000 } })).status, 400);

  kv.delete("config_version");
  const res = await call(env, "POST", "/api/admin/backtests", { cookie: a, body: {
    strategy_id: st.id, label: "EMA 9/21", params: { ma_fast: 9, ma_slow: 21 }, bars: 40000, spread: 0.0001, split_ratio: 0.7 } });
  assert.equal(res.status, 201);
  assert.ok(kv.get("config_version"), "le moteur doit être prévenu");

  const { body: { backtest } } = await call(env, "GET", `/api/admin/backtests/${res.body.id}`, { cookie: a });
  assert.equal(backtest.status, "pending");
  assert.equal(backtest.symbol, "EUR/USD");
  assert.deepEqual(backtest.params, { ma_fast: 9, ma_slow: 21 });           // réglages testés copiés
  const { rows: [orig] } = await pool.query("select params from strategies where id = $1", [st.id]);
  assert.equal(orig.params.ma_fast, 20);                                      // stratégie NON modifiée

  await call(env, "POST", "/api/admin/backtests", { cookie: a, body: { strategy_id: st.id } });
  await call(env, "POST", "/api/admin/backtests", { cookie: a, body: { strategy_id: st.id } });
  assert.equal((await call(env, "POST", "/api/admin/backtests", { cookie: a, body: { strategy_id: st.id } })).status, 429);

  const list = await call(env, "GET", "/api/admin/backtests", { cookie: a });
  assert.equal(list.body.backtests.length, 3);
  assert.ok(!("trades" in list.body.backtests[0]));                           // liste légère
  assert.equal((await call(env, "DELETE", `/api/admin/backtests/${res.body.id}`, { cookie: a })).status, 200);
});

test("filtres horaires : paramètres vérifiés à l'enregistrement", async () => {
  const a = env.adminCookie;
  const { body: { strategies } } = await call(env, "GET", "/api/admin/strategies", { cookie: a });
  const st = strategies.find((x) => x.type === "confluence");
  const bad = await call(env, "PATCH", `/api/admin/strategies/${st.id}`, { cookie: a,
    body: { params: { ...st.params, excluded_hours: ["25:00-05:00"] } } });
  assert.equal(bad.status, 400);
  assert.equal((await call(env, "PATCH", `/api/admin/strategies/${st.id}`, { cookie: a,
    body: { params: { ...st.params, excluded_days: ["jourférié"] } } })).status, 400);
  const good = await call(env, "PATCH", `/api/admin/strategies/${st.id}`, { cookie: a,
    body: { params: { ...st.params, excluded_days: ["vendredi", "samedi", "dimanche"], excluded_hours: ["23:00-05:00", "14:00-15:00"] } } });
  assert.equal(good.status, 200);
  assert.equal((await call(env, "POST", "/api/admin/backtests", { cookie: a,
    body: { strategy_id: st.id, params: { excluded_hours: "23:00-05:00" } } })).status, 400);
});

test("plusieurs administrateurs (ADMIN_EMAILS et console)", async () => {
  env.ADMIN_EMAILS = "boss@gmail.com, second@gmail.com,third@gmail.com";
  const second = await call(env, "POST", "/api/auth/google", { body: { credential: await googleToken("second@gmail.com", "300") } });
  const third = await call(env, "POST", "/api/auth/google", { body: { credential: await googleToken("Third@gmail.com", "400") } });
  assert.equal(second.body.profile.role, "admin");
  assert.equal(third.body.profile.role, "admin");
  assert.equal((await call(env, "GET", "/api/admin/users", { cookie: cookieOf(third) })).status, 200);
  const { rows: [n] } = await pool.query("select count(*)::int as n from profiles where role = 'admin'");
  assert.equal(n.n, 3);
  // un admin peut en rétrograder un autre depuis la console, mais pas lui-même
  assert.equal((await call(env, "PATCH", `/api/admin/users/${third.body.profile.id}`, { cookie: cookieOf(second), body: { role: "user" } })).status, 200);
  assert.equal((await call(env, "PATCH", `/api/admin/users/${second.body.profile.id}`, { cookie: cookieOf(second), body: { role: "user" } })).status, 400);
});

test("thème : mémorisé dans le profil, valeurs contrôlées", async () => {
  const c = env.userCookie;
  assert.equal((await call(env, "GET", "/api/me", { cookie: c })).body.profile.theme, "bleu-vert");   // défaut
  assert.equal((await call(env, "PATCH", "/api/settings", { cookie: c, body: { theme: "rose" } })).status, 400);
  const r = await call(env, "PATCH", "/api/settings", { cookie: c, body: { theme: "classique" } });
  assert.equal(r.body.profile.theme, "classique");
  assert.equal((await call(env, "GET", "/api/me", { cookie: c })).body.profile.theme, "classique");
});

test("Telegram par Chat ID : code obligatoire, essais limités, un chat = un compte", async () => {
  const c = env.userCookie;
  assert.equal((await call(env, "POST", "/api/telegram/verify", { cookie: c, body: { chat_id: "abc" } })).status, 400);
  assert.equal((await call(env, "POST", "/api/telegram/confirm", { cookie: c, body: { code: "000000" } })).status, 400); // rien en cours

  const v = await call(env, "POST", "/api/telegram/verify", { cookie: c, body: { chat_id: "987654321" } });
  assert.equal(v.status, 200);
  assert.equal(v.body.profile.telegram_verify_status, "pending");
  assert.equal(v.body.profile.telegram_linked, false);                 // pas lié tant que non confirmé
  assert.equal("telegram_verify_code" in v.body.profile, false);       // le code n'est jamais renvoyé
  assert.equal((await call(env, "POST", "/api/telegram/verify", { cookie: c, body: { chat_id: "987654321" } })).status, 429);

  // un autre compte possède déjà ce chat : il le perdra à la confirmation
  await pool.query("update profiles set telegram_chat_id = 987654321 where email = 'boss@gmail.com'");
  const { rows: [{ telegram_verify_code: code }] } = await pool.query("select telegram_verify_code from profiles where id = $1", [env.userId]);
  assert.match(code, /^\d{6}$/);
  const wrong = code === "000000" ? "111111" : "000000";
  assert.equal((await call(env, "POST", "/api/telegram/confirm", { cookie: c, body: { code: wrong } })).status, 400);
  const ok = await call(env, "POST", "/api/telegram/confirm", { cookie: c, body: { code } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.profile.telegram_linked, true);
  assert.equal(ok.body.profile.telegram_chat_hint, "••••4321");
  assert.equal(ok.body.profile.telegram_verify_status, null);
  const { rows } = await pool.query("select email from profiles where telegram_chat_id = 987654321");
  assert.deepEqual(rows.map((r) => r.email), ["client@gmail.com"]);

  // 5 essais maximum
  await pool.query("update profiles set telegram_verify_status = null where id = $1", [env.userId]);
  await call(env, "POST", "/api/telegram/verify", { cookie: c, body: { chat_id: "1234567" } });
  await pool.query("update profiles set telegram_verify_attempts = 5 where id = $1", [env.userId]);
  const { rows: [{ telegram_verify_code: c2 }] } = await pool.query("select telegram_verify_code from profiles where id = $1", [env.userId]);
  assert.equal((await call(env, "POST", "/api/telegram/confirm", { cookie: c, body: { code: c2 } })).status, 429);
});

test("notifications manuelles de l'admin et messagerie", async () => {
  const a = env.adminCookie;
  const c = env.userCookie;
  // réservé aux administrateurs
  assert.equal((await call(env, "POST", "/api/admin/broadcasts", { cookie: c, body: {} })).status, 403);
  assert.equal((await call(env, "POST", "/api/admin/broadcasts", { cookie: a,
    body: { title: "x", message: "y", target: "user" } })).status, 400);                    // user_id manquant
  assert.equal((await call(env, "POST", "/api/admin/broadcasts", { cookie: a,
    body: { title: "x".repeat(81), message: "y", target: "all" } })).status, 400);           // titre trop long

  const v0 = kv.get("config_version");
  const one = await call(env, "POST", "/api/admin/broadcasts", { cookie: a, body: {
    title: "Bonjour", message: "Message perso", target: "user", user_id: env.userId,
    channels: { telegram: true, webpush: false } } });
  assert.equal(one.status, 201);
  assert.equal(one.body.recipients, 1);
  assert.notEqual(kv.get("config_version"), v0);                                           // le moteur est prévenu

  const { rows: [{ n: active }] } = await pool.query("select count(*)::int as n from profiles where is_active");
  const all = await call(env, "POST", "/api/admin/broadcasts", { cookie: a, body: {
    title: "Maintenance", message: "Ce soir 22 h", target: "all", channels: {} } });
  assert.equal(all.body.recipients, active);

  const { body: hist } = await call(env, "GET", "/api/admin/broadcasts", { cookie: a });
  assert.equal(hist.broadcasts[0].status, "sent");          // aucun canal externe : terminé tout de suite
  assert.equal(hist.broadcasts[1].status, "pending");       // Telegram : en attente du moteur
  assert.deepEqual(hist.broadcasts[1].channels, { telegram: true, webpush: false, webhook: false });

  const inbox = await call(env, "GET", "/api/messages", { cookie: c });
  assert.equal(inbox.body.unread, 2);
  assert.equal(inbox.body.messages[0].title, "Maintenance");
  await call(env, "POST", "/api/messages/read", { cookie: c, body: { ids: [inbox.body.messages[0].id] } });
  assert.equal((await call(env, "GET", "/api/messages", { cookie: c })).body.unread, 1);
  await call(env, "POST", "/api/messages/read", { cookie: c, body: { all: true } });
  assert.equal((await call(env, "GET", "/api/messages", { cookie: c })).body.unread, 0);
  // l'admin ne voit pas les messages d'un autre comme les siens : il n'a reçu que « Maintenance »
  assert.equal((await call(env, "GET", "/api/messages", { cookie: a })).body.messages.length, 1);
});

test("déconnexion", async () => {
  const res = await call(env, "POST", "/api/auth/logout", { cookie: env.userCookie });
  assert.match(res.cookie, /Max-Age=0/);
});
