/* =====================================================================
   config.js — Paramètres PUBLICS du frontend (visibles par tous, c'est normal).
   Les secrets (base Neon, clé de chiffrement, VAPID privée…) sont dans
   les variables Cloudflare et dans engine/.env, jamais ici.
   ===================================================================== */

export const CONFIG = {
  // Google Cloud Console > Identifiants > ID client OAuth (type "Application Web")
  GOOGLE_CLIENT_ID: "67641581687-5hf0hvgheel1eajvra83goddpfmj7qkc.apps.googleusercontent.com",

  // npx web-push generate-vapid-keys  →  "Public Key"
  VAPID_PUBLIC_KEY: "BKxzR3JliBbIWvnYVEk31jwisz9N4dsY02HWeqKSxIMIHLK5ciapbqiwAf0iASSqetNCk4OTJY4MGTwf2fb_LCU",

  // Nom du bot créé avec @BotFather (sans @)
  TELEGRAM_BOT_USERNAME: "MonAlerteBot",

  APP_NAME: "Market Alerts",

  // ---------------------------------------------------------------------
  // PLATEFORME D'ABONNEMENT AUX SIGNAUX (paiement en crypto)
  //   false : le site fonctionne comme avant (tu donnes l'accès à la main).
  //   true  : page d'accueil avec les offres, onglet « Abonnement »,
  //           paiement crypto, essai gratuit, parrainage, page Performances,
  //           et onglet « Abonnement » dans l'administration.
  // Les ventes démarrent vraiment quand tu ouvres aussi l'interrupteur
  // Admin > Abonnement > Réglages > « Ventes ouvertes » (côté serveur :
  // c'est lui qui autorise les paiements, sans redéployer le site).
  // ---------------------------------------------------------------------
  MODE_ABONNEMENT: false,
};
