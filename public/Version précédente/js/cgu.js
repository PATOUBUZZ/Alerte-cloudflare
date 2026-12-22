/* cgu.js — Affiche les conditions (texte modifiable dans Admin > Abonnement > Réglages) */
import { get } from "./api.js";
import { esc } from "./ui.js";
import { mountThemeButton } from "./theme.js";

mountThemeButton(document.getElementById("theme-btn"));

/** "## Titre" → titre ; lignes vides → paragraphes. Tout le texte est échappé. */
export function texteVersHtml(texte) {
  return String(texte).split(/\n{2,}|\n(?=## )/).map((bloc) => {
    const b = bloc.trim();
    if (!b) return "";
    if (b.startsWith("## ")) {
      const [titre, ...reste] = b.split("\n");
      return `<h2>${esc(titre.slice(3))}</h2>${reste.length ? `<p>${esc(reste.join("\n")).replace(/\n/g, "<br>")}</p>` : ""}`;
    }
    return `<p>${esc(b).replace(/\n/g, "<br>")}</p>`;
  }).join("");
}

try {
  const c = await get("/abonnement/cgu");
  document.querySelectorAll("[data-nom]").forEach((n) => { n.textContent = c.nom_vendeur; });
  document.getElementById("cgu").innerHTML = texteVersHtml(c.texte);
  document.getElementById("cgu-meta").textContent =
    `${c.nom_vendeur} · version ${c.version} du ${new Date(c.maj).toLocaleDateString("fr-FR")}${c.contact ? ` · contact : ${c.contact}` : ""}`;
} catch (err) {
  document.getElementById("cgu").innerHTML = `<p>${esc(err.message)}</p>`;
}
