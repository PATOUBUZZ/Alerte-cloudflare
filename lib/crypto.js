/* =====================================================================
   lib/crypto.js — Chiffrement des clés Twelve Data (AES-256-GCM).

   Remplace Supabase Vault. Format stocké en base :
       base64( iv (12 octets) || texte chiffré || tag (16 octets) )
   Données associées (AAD) : l'id de l'utilisateur.

   Le moteur Python déchiffre avec le MÊME secret (KEY_ENCRYPTION_SECRET)
   via cryptography.AESGCM : voir engine/core/crypto.py.
   ===================================================================== */

const enc = new TextEncoder();

function b64ToBytes(b64) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function bytesToB64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

async function importKey(secretB64) {
  const raw = b64ToBytes(secretB64 || "");
  if (raw.length !== 32) throw new Error("KEY_ENCRYPTION_SECRET doit faire 32 octets (base64)");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptApiKey(plaintext, userId, secretB64) {
  const key = await importKey(secretB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(userId) }, key, enc.encode(plaintext)));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv);
  out.set(cipher, iv.length);
  return bytesToB64(out);
}

/** Utilisé seulement par les tests (l'API n'a jamais besoin de relire la clé). */
export async function decryptApiKey(b64, userId, secretB64) {
  const key = await importKey(secretB64);
  const data = b64ToBytes(b64);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, 12), additionalData: enc.encode(userId) }, key, data.slice(12));
  return new TextDecoder().decode(plain);
}

/** Jeton aléatoire en hexadécimal (codes Telegram, etc.). */
export function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Comparaison à temps constant (évite de deviner un jeton caractère par caractère). */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
