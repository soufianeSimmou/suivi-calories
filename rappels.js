"use strict";
/* ================= RAPPELS : notifications à l'heure des repas, pesée du matin, bilan du soir =================
   Le téléphone calcule ses 7 prochains jours de rappels (heures et kcal de mealPlan) et les confie au serveur, qui les
   envoie à l'heure : une app web iPhone ne peut pas se réveiller seule. La liste est renvoyée à chaque ouverture et à
   chaque modification : un repas déjà noté, une pesée déjà faite ou un objectif atteint n'est plus rappelé.
   Le choix est gardé à part (jamais exporté) : il ne vaut que pour ce téléphone. */
const RP_KEY = "suivi-calories-rappels";
const RP_URL = "https://hey-claude-relais-production.up.railway.app/notif/calories";
const RP_CLE = "BL-QM0YVhMF9sP7U6uFkMUfTxJ5tzpCZJZVIUX6v4HAxzhrDR9bRxt5jgjwnj5lNutBAH42VY8zqd-QTWjAzI6w";
const RP_TYPES = { repas: "rpRepas", pesee: "rpPesee", soir: "rpSoir" };
const rpOk = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const rpLire = () => { try { const r = JSON.parse(localStorage.getItem(RP_KEY)); return r && typeof r === "object" ? r : {}; } catch (e) { return {}; } };
const rpEcrire = (r) => { try { localStorage.setItem(RP_KEY, JSON.stringify(r)); } catch (e) {} };
const rpActif = (r = rpLire()) => Object.keys(RP_TYPES).some((t) => r[t]);
let rpSub = null, rpDernier = "", rpMinuteur = 0;

function rpPlan(r = rpLire()) {
  if (!S.profile) return [];
  const out = [], t0 = today(), u = ui(), min = Date.now() + 30000;
  for (let i = 0; i < 7; i++) {
    const k = addDays(t0, i), p = mealPlan(k), d = day(k);
    const add = (m, titre, texte, type) => {
      const dt = parseIso(k); dt.setHours(0, Math.round(m), 0, 0);
      if (dt.getTime() > min) out.push({ at: dt.getTime(), titre, texte, type });
    };
    if (r.pesee && !d.weight && u.weighSkip !== k) add(p.W + 10, "Pesée du matin", "Avant de manger ou de boire, note ton poids.", "pesee");
    if (r.repas && p.remaining > 0) for (const s of p.slots) {
      if (s.st !== "now" && s.st !== "next") continue;
      add(s.t, s.kcal > 0 ? `${s.name} : environ ${fmt(s.kcal)} kcal` : s.name, "C'est l'heure. Prends ton plat en photo pour noter tes calories.", "repas");
    }
    if (r.soir && u.actDone !== k && u.actSkip !== k) {
      add(Math.min(21 * 60, p.B - 60), "Bilan de ta journée", i === 0 && p.c.eaten && p.remaining >= 50 ? `Il te reste ${fmt(p.remaining)} kcal. Note tes pas et ton sport.` : "Note tes pas et ton sport pour finir la journée.", "soir");
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// text/plain : pas de requête préalable du navigateur, l'envoi passe même quand l'app se ferme
const rpPost = (u, o) => fetch(RP_URL + u, { method: "POST", keepalive: true, headers: { "content-type": "text/plain" }, body: JSON.stringify(o) })
  .then((x) => x.json()).catch(() => ({ ok: false, erreur: "réseau" }));
function rpEnvoyer(force, plus) {
  clearTimeout(rpMinuteur); rpMinuteur = 0;
  if (!rpSub || !rpActif()) return Promise.resolve({ ok: false });
  const plan = rpPlan().map(({ at, titre, texte }) => ({ at, titre, texte })), cle = JSON.stringify(plan);
  if (!force && cle === rpDernier) return Promise.resolve({ ok: true });
  rpDernier = cle;
  return rpPost("", { sub: rpSub, plan, ...plus }).then((x) => { if (!x.ok) rpDernier = ""; return x; });
}
// appelé par save() : regroupe les modifications rapprochées
function rpBientot() {
  if (!rpSub) return;
  clearTimeout(rpMinuteur); rpMinuteur = setTimeout(() => { rpEnvoyer(); renderRappels(); }, 1200);
}

async function rpAbonner() {
  const reg = await navigator.serviceWorker.ready;
  let s = await reg.pushManager.getSubscription();
  if (!s) {
    const b = atob(RP_CLE.replace(/-/g, "+").replace(/_/g, "/"));
    s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(b, (c) => c.charCodeAt(0)) });
  }
  rpSub = s.toJSON();
  return s;
}
async function rpBasculer(type, on) {
  const r = rpLire(), avant = rpActif(r);
  if (on && Notification.permission !== "granted") {
    const p = await Notification.requestPermission(); // iOS : doit partir de l'appui lui-même
    if (p !== "granted") { renderRappels(); return; }
  }
  r[type] = on; rpEcrire(r); renderRappels();
  if (!rpActif(r)) {
    const s = rpSub; rpSub = null; rpDernier = "";
    if (s) rpPost("/stop", { endpoint: s.endpoint });
    try { const x = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); if (x) await x.unsubscribe(); } catch (e) {}
    return;
  }
  let x;
  try { await rpAbonner(); x = await rpEnvoyer(true, avant ? {} : { essai: true }); } catch (e) { x = { ok: false }; }
  if (!x.ok) { r[type] = !on; rpEcrire(r); renderRappels(); toast("Rappels non enregistrés : vérifie ta connexion"); }
  else if (!avant) toast("Un essai arrive dans 5 secondes");
}

/* ---- Profil ---- */
function renderRappels() {
  const r = rpLire(), bloque = rpOk() && Notification.permission === "denied", ok = rpOk() && !bloque && !!S.profile;
  for (const [t, id] of Object.entries(RP_TYPES)) { $(id).checked = ok && !!r[t]; $(id).disabled = !ok; }
  const el = $("rpInfo");
  el.className = "status" + (ok ? "" : " warn");
  if (!S.profile) el.textContent = "Remplis d'abord ton profil : tes heures de repas en dépendent.";
  else if (!rpOk()) el.innerHTML = "Pour recevoir des rappels, ouvre l'app depuis ton écran d'accueil. Dans Safari : bouton Partager, puis <b>Sur l'écran d'accueil</b>.";
  else if (bloque) el.innerHTML = "Les notifications sont coupées. Sur l'iPhone : <b>Réglages, Notifications, Calories</b>, puis Autoriser les notifications.";
  else {
    const n = rpActif(r) ? rpPlan(r)[0] : null;
    if (!n) { el.textContent = ""; return; }
    const dt = new Date(n.at), k = iso(dt), h = hm(dt.getHours() * 60 + dt.getMinutes());
    const quand = k === today() ? `aujourd'hui à ${h}` : k === addDays(today(), 1) ? `demain à ${h}` : `${dt.toLocaleDateString("fr-FR", { weekday: "long" })} à ${h}`;
    el.innerHTML = `<span class="muted">Prochain rappel ${quand}</span><br><b>${esc(n.titre)}</b>`;
  }
}
for (const [t, id] of Object.entries(RP_TYPES)) $(id).addEventListener("change", (ev) => rpBasculer(t, ev.target.checked));

/* ---- à l'ouverture : on renvoie la liste (le serveur a pu redémarrer) ; à la fermeture : ce qui attendait part tout de suite ---- */
async function rpReprendre() {
  if (!rpOk() || !rpActif() || Notification.permission !== "granted") return;
  try { await rpAbonner(); rpEnvoyer(true); } catch (e) {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") rpReprendre();
  else if (rpMinuteur) rpEnvoyer();
});
renderRappels();
rpReprendre();
