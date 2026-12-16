/* =====================================================================
   lib/blockchain.js — Vérification d'une transaction crypto, sans
   intermédiaire : on interroge directement des services PUBLICS et
   gratuits de chaque blockchain.

     tron    : TronGrid (api.trongrid.io)  — TRX et jetons TRC20 (USDT…)
     evm     : nœud RPC public (Ethereum, BNB Chain, Polygon, Base…)
               — ETH/BNB/POL et jetons ERC20/BEP20 (USDT, USDC…)
     bitcoin : API type mempool (mempool.space, litecoinspace.org)
     manuel  : pas de vérification automatique

   Résultat commun :
     { etat: "ok" | "attente" | "introuvable" | "erreur",
       destinataire_ok, unites (BigInt, montant reçu en plus petites unités),
       confirmations, horodatage (ms), message }
   ===================================================================== */

// Événement ERC20 Transfer(address,address,uint256)
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const TIMEOUT_MS = 8000;

// ---------------------------------------------------------------------
// Montants exacts (BigInt) : pas d'erreur d'arrondi des nombres à virgule
// ---------------------------------------------------------------------
/** "39.07" (6 décimales) → 39070000n */
export function versUnites(valeur, decimales) {
  const s = String(valeur).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Montant invalide : ${s}`);
  const [ent, frac = ""] = s.split(".");
  const f = (frac + "0".repeat(decimales)).slice(0, decimales);
  return BigInt(ent) * 10n ** BigInt(decimales) + BigInt(f || "0");
}

/** 39070000n (6 décimales) → "39.07" */
export function depuisUnites(unites, decimales) {
  const neg = unites < 0n;
  let u = neg ? -unites : unites;
  const base = 10n ** BigInt(decimales);
  const ent = u / base;
  let frac = (u % base).toString().padStart(decimales, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${ent}${frac ? "." + frac : ""}`;
}

// ---------------------------------------------------------------------
// Format des hash et des adresses
// ---------------------------------------------------------------------
export function normaliserHash(reseau, hash) {
  let h = String(hash || "").trim();
  if (reseau === "evm") {
    h = h.toLowerCase();
    if (/^[0-9a-f]{64}$/.test(h)) h = "0x" + h;
    return /^0x[0-9a-f]{64}$/.test(h) ? h : null;
  }
  if (reseau === "tron" || reseau === "bitcoin") {
    h = h.toLowerCase().replace(/^0x/, "");
    return /^[0-9a-f]{64}$/.test(h) ? h : null;
  }
  // manuel : on accepte un identifiant raisonnable
  return /^[A-Za-z0-9:_-]{8,120}$/.test(h) ? h : null;
}

export function adresseValide(reseau, adresse) {
  const a = String(adresse || "").trim();
  if (reseau === "tron") return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a);
  if (reseau === "evm") return /^0x[0-9a-fA-F]{40}$/.test(a);
  if (reseau === "bitcoin") return /^(bc1|ltc1|tb1)[0-9a-z]{20,90}$|^[13LM][1-9A-HJ-NP-Za-km-z]{25,40}$/.test(a);
  return a.length >= 10 && a.length <= 120;
}

function memeAdresse(reseau, a, b) {
  if (!a || !b) return false;
  if (reseau === "evm") return a.toLowerCase() === b.toLowerCase();
  if (reseau === "bitcoin" && /^(bc1|ltc1|tb1)/i.test(a)) return a.toLowerCase() === b.toLowerCase();
  return a === b; // base58 : la casse compte
}

// ---------------------------------------------------------------------
// Appels réseau (avec délai maximum)
// ---------------------------------------------------------------------
async function appel(env, url, init = {}) {
  const f = env.__fetch || fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await f(url, { ...init, signal: ctrl.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function appelJson(env, url, init) {
  const res = await appel(env, url, init);
  if (res.status === 404) return { __404: true };
  if (!res.ok) throw new Error(`HTTP ${res.status} (${new URL(url).host})`);
  return res.json();
}

const erreur = (message) => ({ etat: "erreur", message });

// ---------------------------------------------------------------------
// TRON (TronGrid)
// ---------------------------------------------------------------------
function tronHeaders(env) {
  const h = { accept: "application/json" };
  if (env.TRONGRID_API_KEY) h["TRON-PRO-API-KEY"] = env.TRONGRID_API_KEY;
  return h;
}

async function verifierTron(env, moyen, hash, depuisMs) {
  const base = (moyen.noeud_url || "https://api.trongrid.io").replace(/\/+$/, "");

  if (moyen.contrat) {
    // Jeton TRC20 : on cherche la transaction parmi les virements REÇUS par l'adresse
    const liste = async (confirmees) => {
      const q = new URLSearchParams({
        only_to: "true", limit: "200", contract_address: moyen.contrat,
        min_timestamp: String(Math.max(0, depuisMs)),
      });
      if (confirmees) q.set("only_confirmed", "true");
      const data = await appelJson(env, `${base}/v1/accounts/${moyen.adresse}/transactions/trc20?${q}`,
        { headers: tronHeaders(env) });
      if (data.__404) return [];
      if (data.success === false) throw new Error(data.error || "TronGrid a refusé la requête");
      return Array.isArray(data.data) ? data.data : [];
    };
    const trouve = (lignes) => lignes.find((t) => String(t.transaction_id).toLowerCase() === hash && t.type === "Transfer");

    let tx = trouve(await liste(true));
    let confirmee = true;
    if (!tx) {
      tx = trouve(await liste(false));
      confirmee = false;
    }
    if (!tx) return { etat: "introuvable", message: "Transaction introuvable vers cette adresse (réseau, jeton ou adresse différents ?)" };
    if (tx.token_info?.address && tx.token_info.address !== moyen.contrat) {
      return { etat: "ok", destinataire_ok: false, message: "Ce n'est pas le bon jeton" };
    }
    return {
      etat: confirmee ? "ok" : "attente",
      destinataire_ok: memeAdresse("tron", tx.to, moyen.adresse),
      unites: BigInt(tx.value),
      confirmations: confirmee ? Math.max(1, moyen.confirmations) : 0,
      horodatage: Number(tx.block_timestamp) || Date.now(),
      message: confirmee ? "Transaction confirmée" : "Transaction en cours de confirmation",
    };
  }

  // TRX natif : lecture directe de la transaction
  const post = (chemin, body) => appelJson(env, `${base}${chemin}`, {
    method: "POST", headers: { ...tronHeaders(env), "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const tx = await post("/wallet/gettransactionbyid", { value: hash, visible: true });
  if (!tx || tx.__404 || !tx.raw_data) return { etat: "introuvable", message: "Transaction introuvable" };
  const c = tx.raw_data.contract?.[0];
  if (c?.type !== "TransferContract") return { etat: "ok", destinataire_ok: false, message: "Ce n'est pas un virement de TRX" };
  if (tx.ret?.[0]?.contractRet && tx.ret[0].contractRet !== "SUCCESS") return { etat: "erreur", message: "Transaction échouée sur la blockchain" };
  const info = await post("/walletsolidity/gettransactioninfobyid", { value: hash });
  const confirmee = !!info?.blockNumber;
  return {
    etat: confirmee ? "ok" : "attente",
    destinataire_ok: memeAdresse("tron", c.parameter?.value?.to_address, moyen.adresse),
    unites: BigInt(c.parameter?.value?.amount ?? 0),
    confirmations: confirmee ? Math.max(1, moyen.confirmations) : 0,
    horodatage: Number(info?.blockTimeStamp || tx.raw_data.timestamp) || Date.now(),
    message: confirmee ? "Transaction confirmée" : "Transaction en cours de confirmation",
  };
}

// ---------------------------------------------------------------------
// EVM (Ethereum, BNB Chain, Polygon, Base, Arbitrum…) : JSON-RPC public
// ---------------------------------------------------------------------
async function rpc(env, url, method, params) {
  const data = await appelJson(env, url, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (data.__404) throw new Error("Nœud RPC introuvable (adresse du nœud ?)");
  if (data.error) throw new Error(`RPC : ${data.error.message || "erreur"}`);
  return data.result;
}

async function verifierEvm(env, moyen, hash) {
  const url = moyen.noeud_url;
  const recu = await rpc(env, url, "eth_getTransactionReceipt", [hash]);
  if (!recu) {
    const tx = await rpc(env, url, "eth_getTransactionByHash", [hash]);
    return tx
      ? { etat: "attente", confirmations: 0, message: "Transaction en attente d'inclusion dans un bloc" }
      : { etat: "introuvable", message: "Transaction introuvable sur ce réseau" };
  }
  if (recu.status !== "0x1") return { etat: "erreur", message: "Transaction échouée sur la blockchain" };

  let unites = 0n;
  let destinataireOk = false;
  if (moyen.contrat) {
    const contrat = moyen.contrat.toLowerCase();
    const cible = "0x" + moyen.adresse.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    for (const log of recu.logs || []) {
      if (String(log.address).toLowerCase() !== contrat) continue;
      if (String(log.topics?.[0]).toLowerCase() !== TRANSFER_TOPIC) continue;
      if (String(log.topics?.[2]).toLowerCase() !== cible) continue;
      unites += BigInt(log.data === "0x" ? 0 : log.data);
      destinataireOk = true;
    }
  } else {
    const tx = await rpc(env, url, "eth_getTransactionByHash", [hash]);
    destinataireOk = memeAdresse("evm", tx?.to, moyen.adresse);
    unites = BigInt(tx?.value || "0x0");
  }

  const [hauteur, bloc] = await Promise.all([
    rpc(env, url, "eth_blockNumber", []),
    rpc(env, url, "eth_getBlockByNumber", [recu.blockNumber, false]),
  ]);
  const confirmations = Number(BigInt(hauteur) - BigInt(recu.blockNumber) + 1n);
  const ok = confirmations >= moyen.confirmations;
  return {
    etat: ok ? "ok" : "attente",
    destinataire_ok: destinataireOk,
    unites,
    confirmations,
    horodatage: bloc?.timestamp ? Number(BigInt(bloc.timestamp)) * 1000 : Date.now(),
    message: ok ? "Transaction confirmée" : `Confirmations : ${confirmations}/${moyen.confirmations}`,
  };
}

// ---------------------------------------------------------------------
// Bitcoin / Litecoin (API compatible mempool.space)
// ---------------------------------------------------------------------
async function verifierBitcoin(env, moyen, hash) {
  const base = moyen.noeud_url.replace(/\/+$/, "");
  const tx = await appelJson(env, `${base}/tx/${hash}`);
  if (tx.__404) return { etat: "introuvable", message: "Transaction introuvable sur ce réseau" };
  let unites = 0n;
  let destinataireOk = false;
  for (const sortie of tx.vout || []) {
    if (memeAdresse("bitcoin", sortie.scriptpubkey_address, moyen.adresse)) {
      unites += BigInt(sortie.value);
      destinataireOk = true;
    }
  }
  let confirmations = 0;
  if (tx.status?.confirmed) {
    const res = await appel(env, `${base}/blocks/tip/height`);
    const hauteur = Number(await res.text());
    confirmations = Number.isFinite(hauteur) ? hauteur - tx.status.block_height + 1 : 1;
  }
  const ok = tx.status?.confirmed && confirmations >= moyen.confirmations;
  return {
    etat: ok ? "ok" : "attente",
    destinataire_ok: destinataireOk,
    unites,
    confirmations,
    horodatage: tx.status?.block_time ? tx.status.block_time * 1000 : Date.now(),
    message: ok ? "Transaction confirmée" : `Confirmations : ${confirmations}/${moyen.confirmations}`,
  };
}

// ---------------------------------------------------------------------
// Point d'entrée
// ---------------------------------------------------------------------
/**
 * moyen : { reseau, adresse, contrat, decimales, noeud_url, confirmations }
 * depuisMs : n'examine pas les virements plus anciens (TRC20)
 */
export async function verifierTransaction(env, moyen, hash, depuisMs = 0) {
  try {
    if (moyen.reseau === "tron") return await verifierTron(env, moyen, hash, depuisMs);
    if (moyen.reseau === "evm") return await verifierEvm(env, moyen, hash);
    if (moyen.reseau === "bitcoin") return await verifierBitcoin(env, moyen, hash);
    return { etat: "manuel", message: "Vérification par l'administrateur" };
  } catch (err) {
    const msg = err?.name === "AbortError" ? "Le service de la blockchain ne répond pas" : (err?.message || String(err));
    return erreur(msg.slice(0, 200));
  }
}

/** Lien vers l'explorateur (affichage) */
export function lienExplorateur(modele, hash) {
  return modele && hash ? modele.replace("{hash}", encodeURIComponent(hash)) : null;
}
