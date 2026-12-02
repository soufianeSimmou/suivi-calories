"use strict";

/* ---------- stockage ---------- */
const KEY = "suivi-calories-v1";
const isPlat = (e) => !!e && e.type === "plat";
// miniature : uniquement une data URL d'image (jamais une URL distante, jamais du HTML)
const okPhoto = (p) => (typeof p === "string" && /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(p) ? p : null);
function sanitize(d) {
  const out = { profile: null, days: {}, custom: [], ...d };
  if (!out.days || typeof out.days !== "object" || Array.isArray(out.days)) out.days = {};
  if (!Array.isArray(out.custom)) out.custom = [];
  for (const k of Object.keys(out.days)) {
    const v = out.days[k];
    if (!v || typeof v !== "object") { delete out.days[k]; continue; }
    v.foods = (Array.isArray(v.foods) ? v.foods : []).filter((e) => e && typeof e === "object");
    for (const e of v.foods) {
      if (!isPlat(e)) continue;
      e.items = (Array.isArray(e.items) ? e.items : []).filter((it) => it && typeof it === "object");
      e.photo = okPhoto(e.photo);
      if (typeof e.n !== "string" || !e.n.trim()) e.n = "Plat";
    }
  }
  return out;
}
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && typeof d === "object") return sanitize(d);
  } catch (e) {}
  return { profile: null, days: {}, custom: [] };
}
let S = load();
let carryCache = {}; // report des dépassements, recalculé après chaque modification
function save() {
  carryCache = {};
  try { localStorage.setItem(KEY, JSON.stringify(S)); return true; }
  catch (e) { toast("Mémoire pleine : exporte tes données (Profil)"); return false; }
}

/* ---------- utilitaires ---------- */
const $ = (id) => document.getElementById(id);
const num = (v) => {
  const x = parseFloat(String(v ?? "").replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? x : null;
};
const fmt = (n) => Math.round(n).toLocaleString("fr-FR");
const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString("fr-FR");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s) => s.toLowerCase().replace(/œ/g, "oe").normalize("NFD").replace(/[̀-ͯ]/g, "");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseIso(k); d.setDate(d.getDate() + n); return iso(d); };
const today = () => iso(new Date());
function toast(msg, action) {
  const t = $("toast");
  t.innerHTML = "";
  const sp = document.createElement("span"); sp.textContent = msg; t.appendChild(sp);
  t.classList.toggle("act", !!action);
  if (action) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = action.label;
    b.onclick = () => { t.classList.remove("on", "act"); clearTimeout(toast.t); action.fn(); };
    t.appendChild(b);
  }
  t.classList.add("on");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on", "act"), action ? 5000 : 1800);
}

/* ---------- kcal : UN seul calcul pour tout ---------- */
// Aliment simple {g, k100} ou plat {type:"plat", items:[{g, k100}]} -> kcal
function kcalOf(e) {
  if (!e) return 0;
  if (isPlat(e)) return (Array.isArray(e.items) ? e.items : []).reduce((s, it) => s + kcalOf(it), 0);
  const g = Number(e.g), k = Number(e.k100);
  return Number.isFinite(g) && Number.isFinite(k) ? (g * k) / 100 : 0;
}
const kcalSum = (list) => list.reduce((s, e) => s + kcalOf(e), 0);
const thumbHtml = (photo, cls = "") => {
  const p = okPhoto(photo);
  return p ? `<img class="${cls}" src="${p}" alt="">` : `<span class="${cls} ph" aria-hidden="true">🍽️</span>`;
};

let cur = today();
let curMonth = cur.slice(0, 7);

function day(k, create) {
  if (S.days[k]) return S.days[k];
  const d = { foods: [], steps: null, sportH: null, sportType: "muscu", weight: null };
  if (create) S.days[k] = d;
  return d;
}

/* ---------- aliments ---------- */
function allFoods() {
  const custom = S.custom.map((f) => ({ n: f.n, k: f.k, p: f.p || 0, pl: f.pl || "1 portion", custom: true }));
  const names = new Set(custom.map((f) => norm(f.n)));
  const base = FOODS.filter((f) => !names.has(norm(f[0]))).map((f) => ({ n: f[0], k: f[1], p: f[2] || 0, pl: f[3] || "" }));
  return custom.concat(base);
}
function searchFoods(q, limit = 30) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return allFoods()
    .map((f) => {
      const n = norm(f.n);
      if (!words.every((w) => n.includes(w))) return null;
      const score = (n.startsWith(words[0]) ? 0 : 1) + (f.custom ? -0.5 : 0);
      return { f, score };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score || a.f.n.localeCompare(b.f.n))
    .slice(0, limit)
    .map((x) => x.f);
}
function recentFoods(max = 8) {
  const seen = new Set(), out = [];
  const keys = Object.keys(S.days).sort().reverse();
  for (const k of keys) {
    for (const e of [...S.days[k].foods].reverse()) {
      if (isPlat(e)) continue; // les plats sont dans « Mes plats »
      const key = norm(e.n);
      if (seen.has(key)) continue;
      seen.add(key);
      const f = allFoods().find((x) => norm(x.n) === key) || { n: e.n, k: e.k100, p: 0, pl: "" };
      out.push(f);
      if (out.length >= max) return out;
    }
  }
  return out;
}
// plats déjà mangés (le plus récent d'abord, un par nom) -> re-ajout en 1 tap, sans nouvelle analyse
function myPlats(max = 12) {
  const seen = new Set(), out = [];
  for (const k of Object.keys(S.days).sort().reverse()) {
    const foods = S.days[k].foods;
    for (let i = foods.length - 1; i >= 0; i--) {
      const e = foods[i];
      if (!isPlat(e) || !e.items.length) continue;
      const key = norm(e.n);
      if (seen.has(key)) continue;
      seen.add(key); out.push(e);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/* ---------- calculs ---------- */
const MET = { muscu: 5, cardio: 7, intense: 9 };
const SPORT_NAME = { muscu: "musculation", cardio: "cardio", intense: "HIIT" };

function weightAt(k) {
  let w = null, best = "";
  for (const [d, v] of Object.entries(S.days)) if (v.weight && d <= k && d > best) { best = d; w = v.weight; }
  return w || S.profile.weight;
}

/* ---- report des dépassements : un jour au-dessus de la limite est rattrapé sur les jours suivants du mois ----
   Ex. limite 1 700, mangé 2 500 le 2 d'un mois de 30 jours : 800 kcal ÷ 28 jours = −29 kcal/jour du 3 au 30.
   Jamais sous le plancher santé (1 500 kcal homme / 1 200 femme). Un jour sans rien de noté ne compte pas. */
const carryOn = () => !!S.profile && S.profile.carry !== false;
const floorKcal = () => (S.profile.sex === "h" ? 1500 : 1200);
const cutLimit = (limit0, adj) => Math.max(Math.min(limit0, floorKcal()), limit0 - adj);
const dim = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
function monthCarry(ym) {
  if (carryCache[ym]) return carryCache[ym];
  const n = dim(ym), adj = {}, events = [];
  let perDay = 0;
  for (let i = 1; i <= n; i++) {
    const k = `${ym}-${String(i).padStart(2, "0")}`;
    adj[k] = perDay;
    const d = S.days[k];
    if (!d || !d.foods.length) continue;
    const r = rawCalc(k);
    const ex = r.eaten - cutLimit(r.limit, perDay);
    if (ex <= 0) continue;
    events.push({ k, ex, days: n - i });
    if (i < n) perDay += ex / (n - i); // le dernier jour du mois ne peut plus être réparti
  }
  return (carryCache[ym] = { adj, events });
}
function calc(k) {
  const r = rawCalc(k);
  if (!r) return null;
  const want = carryOn() ? monthCarry(k.slice(0, 7)).adj[k] || 0 : 0; // rattrapage demandé ce jour-là
  const limit = cutLimit(r.limit, want);
  const cut = r.limit - limit; // rattrapage appliqué (limité par le plancher)
  const goal = Math.min(S.profile.goal || r.baseLimit - cut, limit);
  return { ...r, limit, goal, cut, want };
}
function rawCalc(k) {
  const p = S.profile;
  if (!p) return null;
  const d = day(k);
  const w = weightAt(k);
  const bmr = 10 * w + 6.25 * p.height - 5 * p.age + (p.sex === "h" ? 5 : -161);
  const maint = bmr * p.act;
  const [y, m] = k.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const deficit = ((p.loss || 0) * 7700) / daysInMonth;
  const stepsK = Math.max(0, (d.steps || 0) - 3000) * w * 0.0005;
  const sportK = (MET[d.sportType || "muscu"] - 1) * w * (d.sportH || 0);
  const act = stepsK + sportK;
  const baseLimit = maint - deficit;
  const limit = baseLimit + (p.eatBack ? act : 0);
  const eaten = kcalSum(d.foods);
  const burned = maint + act; // dépense totale estimée de la journée
  return { w, bmr, maint, deficit, stepsK, sportK, act, baseLimit, limit, eaten, burned };
}

/* ---------- navigation ---------- */
function go(v) {
  document.querySelectorAll(".view").forEach((s) => s.classList.toggle("on", s.id === "v-" + v));
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  window.scrollTo(0, 0);
  if (v === "jour") renderDay();
  if (v === "mois") renderMonth();
  if (v === "aliments") renderDb();
  if (v === "profil") renderProfile();
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => go(b.dataset.v)));

/* ================= JOUR ================= */
function dayLabel(k) {
  const t = today();
  const long = parseIso(k).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  if (k === t) return `Aujourd'hui<small>${long}</small>`;
  if (k === addDays(t, -1)) return `Hier<small>${long}</small>`;
  return `${long.charAt(0).toUpperCase() + long.slice(1)}<small>${parseIso(k).getFullYear()}</small>`;
}

function renderBudget() {
  const c = calc(cur);
  $("noProfile").style.display = c ? "none" : "block";
  $("budgetCard").style.display = c ? "block" : "none";
  if (!c) return;
  const target = c.goal;
  const remaining = target - c.eaten;
  const ratio = Math.min(1, c.eaten / Math.max(1, target));
  const circ = 2 * Math.PI * 52;
  let cls = "ok", color = "var(--accent)", msg;
  if (c.eaten === 0) msg = `Rien de noté pour l'instant. Tu peux manger jusqu'à ${fmt(target)} kcal.`;
  else if (c.eaten <= target) msg = `✓ Dans l'objectif. Il te reste ${fmt(remaining)} kcal.`;
  else if (c.eaten <= c.limit) { cls = "warn"; color = "var(--warn)"; msg = `⚠ Objectif dépassé de ${fmt(c.eaten - target)} kcal, mais encore sous la limite (${fmt(c.limit - c.eaten)} kcal de marge).`; }
  else {
    cls = "bad"; color = "var(--bad)"; msg = `✕ Limite dépassée de ${fmt(c.eaten - c.limit)} kcal.`;
    const rest = dim(cur.slice(0, 7)) - +cur.slice(8);
    if (carryOn() && rest > 0) msg += ` Ce sera rattrapé : −${fmt((c.eaten - c.limit) / rest)} kcal par jour sur les ${rest} jour${rest > 1 ? "s" : ""} restant${rest > 1 ? "s" : ""} du mois.`;
  }

  const arc = $("ringArc");
  arc.setAttribute("stroke", color);
  arc.setAttribute("stroke-dasharray", `${(ratio * circ).toFixed(1)} ${circ.toFixed(1)}`);
  $("ringMain").textContent = remaining >= 0 ? fmt(remaining) : "+" + fmt(-remaining);
  $("ringSub").textContent = remaining >= 0 ? "kcal restantes" : "kcal en trop";
  $("kEaten").textContent = fmt(c.eaten) + " kcal";
  $("kGoal").textContent = fmt(c.goal) + " kcal";
  $("kLimit").textContent = fmt(c.limit) + " kcal";
  $("kAct").textContent = fmt(c.act) + " kcal";
  const st = $("status"); st.className = "status " + cls; st.textContent = msg;

  // rattrapage des dépassements des jours précédents du mois
  $("kCarryRow").style.display = c.want >= 1 ? "" : "none";
  $("kCarry").textContent = "−" + fmt(c.cut) + " kcal";
  let cd = "";
  if (c.want >= 1) {
    const ev = monthCarry(cur.slice(0, 7)).events.filter((e) => e.k < cur);
    const tot = ev.reduce((s, e) => s + e.ex, 0);
    const days = ev.map((e) => parseIso(e.k).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })).join(", ");
    cd = `Rattrapage : ${fmt(tot)} kcal dépassés ce mois-ci (${days}), répartis sur les jours suivants.`;
    if (c.want - c.cut >= 1) cd += ` Ta limite ne descend pas sous ${fmt(floorKcal())} kcal : ${fmt(c.want - c.cut)} kcal/jour ne peuvent pas être rattrapés.`;
  }
  $("carryDetail").textContent = cd;
  $("carryDetail").style.display = cd ? "" : "none";

  const parts = [];
  if (c.stepsK) parts.push(`pas : ${fmt(c.stepsK)} kcal`);
  if (c.sportK) parts.push(`sport : ${fmt(c.sportK)} kcal`);
  $("actDetail").textContent = parts.length
    ? `Calories brûlées en plus : ${parts.join(" · ")}` + (S.profile.eatBack ? " (ajoutées à ta limite)" : " (non ajoutées à ta limite)")
    : "";
}

const openPlats = new Set(); // `at` des plats dépliés dans « Repas du jour »
function platRow(e, i) {
  const open = openPlats.has(e.at);
  const time = e.at ? new Date(e.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "";
  const nb = e.items.length;
  return `
    <div class="it pitem${open ? " open" : ""}">
      <div class="prow" data-tog="${i}" role="button" aria-expanded="${open}">
        ${thumbHtml(e.photo, "thumb")}
        <div class="n"><div class="pn">${esc(e.n)}</div><div class="small muted">${nb} ingrédient${nb > 1 ? "s" : ""}${time ? " · " + time : ""}</div></div>
        <div class="v">${fmt(kcalOf(e))} kcal</div>
        <span class="chev" aria-hidden="true">›</span>
      </div>
      <div class="pdetail">
        ${e.items.map((it) => `<div class="ing"><span>${esc(it.n)}</span><span>${fmt1(it.g)} g · ${fmt(kcalOf(it))} kcal</span></div>`).join("")}
        <div class="acts"><button type="button" data-pedit="${i}">Modifier</button><button type="button" class="danger" data-pdel="${i}">Supprimer</button></div>
      </div>
    </div>`;
}
function renderMeal() {
  renderPlats();
  const d = day(cur);
  const el = $("mealList");
  // carte cachée quand le jour est vide : le bouton photo remonte juste sous l'anneau
  $("mealCard").style.display = d.foods.length ? "" : "none";
  if (!d.foods.length) { el.innerHTML = ""; return; }
  const total = kcalSum(d.foods);
  el.innerHTML = d.foods.map((e, i) => isPlat(e) ? platRow(e, i) : `
    <div class="it">
      <div class="n daylink" data-edit="${i}"><div>${esc(e.n)}</div><div class="small muted">${fmt1(e.g)} g · ${fmt(e.k100)} kcal/100 g</div></div>
      <div class="v">${fmt(kcalOf(e))} kcal</div>
      <button data-del="${i}" aria-label="Supprimer">✕</button>
    </div>`).join("") +
    `<div class="it"><div class="n"><b>Total</b></div><div class="v">${fmt(total)} kcal</div><button style="visibility:hidden">✕</button></div>`;
}
function removeEntry(foods, e, label) {
  const i = foods.indexOf(e); if (i < 0) return;
  foods.splice(i, 1); save(); renderMeal(); renderBudget();
  toast(`${label} supprimé`, { label: "Annuler", fn: () => { foods.splice(Math.min(i, foods.length), 0, e); save(); renderMeal(); renderBudget(); } });
}
$("mealList").addEventListener("click", (ev) => {
  const d = day(cur, true);
  let b;
  if ((b = ev.target.closest("[data-pdel]"))) { const e = d.foods[+b.dataset.pdel]; if (e) removeEntry(d.foods, e, e.n); return; }
  if ((b = ev.target.closest("[data-pedit]"))) { const e = d.foods[+b.dataset.pedit]; if (e) editPlat(d.foods, e); return; }
  if ((b = ev.target.closest("[data-tog]"))) {
    const e = d.foods[+b.dataset.tog]; if (!e) return;
    const open = !openPlats.has(e.at);
    if (open) openPlats.add(e.at); else openPlats.delete(e.at);
    b.parentElement.classList.toggle("open", open);
    b.setAttribute("aria-expanded", open);
    return;
  }
  const del = ev.target.closest("[data-del]");
  if (del) { d.foods.splice(+del.dataset.del, 1); save(); renderMeal(); renderBudget(); return; }
  const ed = ev.target.closest("[data-edit]");
  if (ed) {
    const e = d.foods[+ed.dataset.edit];
    const v = num(prompt(`Nouvelle quantité pour « ${e.n} » (g)`, String(e.g).replace(".", ",")));
    if (v && v > 0) { e.g = v; save(); renderMeal(); renderBudget(); }
  }
});

/* ---- Mes plats (re-ajout en 1 tap) ---- */
function renderPlats() {
  const list = myPlats();
  $("platsWrap").style.display = list.length ? "block" : "none";
  $("platsRow")._list = list;
  $("platsRow").innerHTML = list.map((e, i) => `
    <button type="button" class="plat" data-qp="${i}" aria-label="Ajouter ${esc(e.n)}">
      <span class="pi">${thumbHtml(e.photo)}<span class="add" aria-hidden="true">+</span></span>
      <span class="nm">${esc(e.n)}</span><span class="kc">${fmt(kcalOf(e))} kcal</span>
    </button>`).join("");
}
$("platsRow").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-qp]"); if (!b) return;
  const src = $("platsRow")._list[+b.dataset.qp]; if (!src) return;
  addPlat({ type: "plat", n: src.n, photo: src.photo || null, items: src.items.map((it) => ({ n: it.n, g: it.g, k100: it.k100 })), at: Date.now() });
});
function addPlat(e) {
  const foods = day(cur, true).foods;
  foods.push(e);
  let msg = `${e.n} ajouté · ${fmt(kcalOf(e))} kcal`;
  if (!save()) {
    // mémoire pleine : on garde le plat sans sa miniature
    if (e.photo) { e.photo = null; if (save()) msg = `${e.n} ajouté (sans photo : mémoire pleine)`; else { foods.pop(); return; } }
    else { foods.pop(); return; }
  }
  renderMeal(); renderBudget();
  window.scrollTo({ top: 0, behavior: "smooth" }); // l'anneau + la ligne du plat, ensemble à l'écran
  toast(msg, { label: "Annuler", fn: () => { const i = foods.indexOf(e); if (i >= 0) { foods.splice(i, 1); save(); renderMeal(); renderBudget(); } } });
}

function renderActivity() {
  const d = day(cur);
  const setVal = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v == null ? "" : String(v).replace(".", ","); };
  setVal("steps", d.steps);
  setVal("sportH", d.sportH);
  setVal("dayWeight", d.weight);
  $("sportType").value = d.sportType || "muscu";
}

function renderDay() {
  $("dayLabel").innerHTML = dayLabel(cur);
  $("nextDay").disabled = cur >= today();
  updPhotoSub();
  renderBudget(); renderMeal(); renderActivity();
}
$("prevDay").onclick = () => { cur = addDays(cur, -1); renderDay(); };
$("nextDay").onclick = () => { if (cur < today()) { cur = addDays(cur, 1); renderDay(); } };

function onActivity() {
  const d = day(cur, true);
  d.steps = num($("steps").value);
  d.sportH = num($("sportH").value);
  d.sportType = $("sportType").value;
  const w = num($("dayWeight").value);
  d.weight = w && w > 20 && w < 400 ? w : null;
  // le poids le plus récent devient le poids du profil
  if (d.weight && S.profile) {
    const later = Object.entries(S.days).some(([k, v]) => k > cur && v.weight);
    if (!later) S.profile.weight = d.weight;
  }
  save(); renderBudget();
}
["steps", "sportH", "dayWeight"].forEach((id) => $(id).addEventListener("input", onActivity));
$("sportType").addEventListener("change", onActivity);

/* ---- ajout manuel (aliment par aliment, replié par défaut) ---- */
function openManual(focus) {
  $("manual").classList.add("on");
  $("manualToggle").setAttribute("aria-expanded", "true");
  if (focus) { $("foodSearch").focus(); $("addCard").scrollIntoView({ block: "start", behavior: "smooth" }); }
}
$("manualToggle").onclick = () => {
  const on = !$("manual").classList.contains("on");
  $("manual").classList.toggle("on", on);
  $("manualToggle").setAttribute("aria-expanded", on);
  if (on) $("foodSearch").focus();
};
let selected = null;
function showSugg(list, title) {
  const box = $("sugg");
  if (!list.length) { box.style.display = "none"; return; }
  box.innerHTML = (title ? `<div class="small muted" style="pointer-events:none">${title}</div>` : "") +
    list.map((f, i) => `<div data-i="${i}">${esc(f.n)}<span>${fmt(f.k)} kcal/100 g</span></div>`).join("");
  box._list = list;
  box.style.display = "block";
}
function selectFood(f) {
  selected = f;
  $("foodSearch").value = f.n;
  $("sugg").style.display = "none";
  $("customKcalWrap").style.display = "none";
  const chips = [];
  if (f.p) chips.push(`<button data-g="${f.p}">${esc(f.pl)} (${fmt(f.p)} g)</button>`);
  chips.push(`<button data-g="100">100 g</button>`, `<button data-g="200">200 g</button>`);
  $("portionChips").innerHTML = chips.join("");
  if (!num($("grams").value) && f.p) $("grams").value = f.p;
  $("grams").focus();
  updatePreview();
}
$("portionChips").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-g]"); if (!b) return;
  $("grams").value = b.dataset.g; updatePreview();
});
$("sugg").addEventListener("pointerdown", (ev) => {
  const it = ev.target.closest("[data-i]"); if (!it) return;
  ev.preventDefault();
  selectFood($("sugg")._list[+it.dataset.i]);
});
$("foodSearch").addEventListener("input", () => {
  selected = null;
  $("portionChips").innerHTML = "";
  const q = $("foodSearch").value.trim();
  const res = searchFoods(q);
  showSugg(res);
  const exact = res.find((f) => norm(f.n) === norm(q));
  if (exact) selected = exact;
  $("customKcalWrap").style.display = q.length >= 2 && !exact ? "block" : "none";
  updatePreview();
});
$("foodSearch").addEventListener("focus", () => {
  if (!$("foodSearch").value.trim()) showSugg(recentFoods(), "Récents");
});
$("foodSearch").addEventListener("blur", () => setTimeout(() => ($("sugg").style.display = "none"), 150));
["grams", "customKcal"].forEach((id) => $(id).addEventListener("input", updatePreview));

function pending() {
  const g = num($("grams").value);
  const name = $("foodSearch").value.trim();
  if (!g || g <= 0 || !name) return null;
  if (selected) return { n: selected.n, g, k100: selected.k, isNew: false };
  const k = num($("customKcal").value);
  if (k == null || k < 0 || k > 950) return null;
  return { n: name.charAt(0).toUpperCase() + name.slice(1), g, k100: k, isNew: true };
}
function updatePreview() {
  const p = pending();
  $("preview").textContent = p ? `${fmt(kcalOf(p))} kcal` : "– kcal";
  $("addFood").disabled = !p;
}
$("addFood").onclick = () => {
  const p = pending(); if (!p) return;
  if (p.isNew && !S.custom.some((f) => norm(f.n) === norm(p.n))) S.custom.push({ n: p.n, k: p.k100, p: 0 });
  day(cur, true).foods.push({ n: p.n, g: p.g, k100: p.k100 });
  save();
  $("foodSearch").value = ""; $("grams").value = ""; $("customKcal").value = "";
  $("customKcalWrap").style.display = "none"; $("portionChips").innerHTML = "";
  selected = null; updatePreview();
  // la liste est au-dessus du formulaire : on compense pour que le formulaire ne bouge pas sous le doigt
  const y0 = $("addCard").getBoundingClientRect().top;
  renderMeal(); renderBudget();
  window.scrollBy(0, $("addCard").getBoundingClientRect().top - y0);
  toast(`${p.n} ajouté`);
};

/* ================= PLAT EN PHOTO (IA) ================= */
const aiOk = () => typeof window.AI === "object" && window.AI !== null;
const aiReady = () => { try { return aiOk() && AI.hasKey(); } catch (e) { return false; } };
const aiDemo = () => { try { return aiOk() && AI.isDemo(); } catch (e) { return false; } };
function updPhotoSub() {
  $("photoSub").textContent = !aiOk() ? "Module IA indisponible"
    : !aiReady() ? "À activer : ta clé Groq (Profil)"
    : aiDemo() ? "Mode démo : résultat d'exemple"
    : "L'IA estime les calories";
}

const SH = { ctrl: null, timer: null, locked: false }; // locked = ne se ferme pas d'un tap à côté
let RV = null; // plat en cours : { mode, src, files, urls, objUrl, thumbP, text, name, items, factor, conf, note, hint, entry, foods }
const PORTIONS = [[0.5, "½"], [0.75, "¾"], [1, "Tout"], [1.25, "1¼"], [1.5, "1½"]];
const CONF_TXT = { haute: "Confiance haute", moyenne: "Confiance moyenne", basse: "Confiance basse" };
const LOAD_MSG = [[0, "Je regarde ton assiette…"], [3, "J'identifie les aliments…"], [7, "J'estime les quantités…"], [12, "Je calcule les calories…"], [20, "Encore un instant…"], [35, "C'est plus long que d'habitude…"]];

function openSheet(title) {
  $("toast").classList.remove("on", "act");
  $("shTitle").textContent = title;
  $("sheet").classList.add("on"); $("sheetBg").classList.add("on");
  document.documentElement.classList.add("noscroll");
}
function closeSheet() {
  stopTimer();
  if (SH.ctrl) { const c = SH.ctrl; SH.ctrl = null; c.abort(); }
  if (RV && RV.urls) { const us = RV.urls; setTimeout(() => us.forEach((u) => URL.revokeObjectURL(u)), 500); }
  RV = null; SH.locked = false;
  $("sheet").classList.remove("on"); $("sheetBg").classList.remove("on");
  document.documentElement.classList.remove("noscroll");
}
function setSheet(body, foot, locked) {
  $("shBody").innerHTML = body;
  $("shFoot").innerHTML = foot || "";
  $("shFoot").style.display = foot ? "" : "none";
  $("shBody").scrollTop = 0;
  SH.locked = !!locked;
}
function stopTimer() { clearInterval(SH.timer); SH.timer = null; }
const demoTag = () => (aiDemo() ? `<span class="tag">Démo</span>` : "");

/* -- entrées -- */
function onPhotoPicked(ev) {
  const f = ev.target.files && ev.target.files[0];
  ev.target.value = "";
  if (!f) return;
  if (!aiReady()) return sheetNoKey();
  if (f.type && !f.type.startsWith("image/")) return toast("Ce fichier n'est pas une image");
  // photo en plus (emballage, étiquette…) pour le repas en préparation
  if (ev.target.id === "addInput") {
    if (!RV || !RV.prep || RV.files.length >= 3) return;
    RV.files.push(f); RV.urls.push(URL.createObjectURL(f));
    return showPrep();
  }
  const url = URL.createObjectURL(f);
  RV = { mode: "new", src: "photo", prep: true, files: [f], urls: [url], objUrl: url, hint: "" };
  RV.thumbP = Promise.resolve().then(() => AI.makeThumb(f, 160)).catch(() => null);
  openSheet("Photo du plat");
  showPrep();
}
$("camInput").addEventListener("change", onPhotoPicked);
$("libInput").addEventListener("change", onPhotoPicked);
$("addInput").addEventListener("change", onPhotoPicked);

// avant l'analyse : on peut ajouter jusqu'à 2 photos (emballage, étiquette) et un texte pris en compte avec la photo
function showPrep() {
  stopTimer();
  RV.prep = true;
  $("shTitle").textContent = "Photo du plat";
  const shots = RV.urls.map((u, i) => `<div class="sh"><img src="${u}" alt="${i ? "Photo " + (i + 1) : "Ton plat"}">${i
    ? `<button type="button" data-rmshot="${i}" aria-label="Retirer cette photo">✕</button>` : demoTag()}</div>`).join("");
  const add = RV.files.length < 3 ? `<label class="add" for="addInput" role="button"><b>+</b>Emballage, étiquette…</label>` : "";
  setSheet(`<div class="shots">${shots}${add}</div>
      <div class="lbl">Ajoute une précision (facultatif)</div>
      <textarea id="prHint" rows="2" maxlength="300" placeholder="ex : lasagnes Picard 300 g, j'en ai mangé la moitié, 1 c. à soupe d'huile">${esc(RV.hint || "")}</textarea>
      <p class="prep-help">L'IA lit aussi le texte des emballages (marque, poids, tableau nutritionnel, code-barres) et cherche les vraies calories du produit sur Open Food Facts.</p>`,
    `<button class="primary" id="prGo">Analyser</button>`, true);
}
["photoBtn", "libBtn"].forEach((id) => $(id).addEventListener("click", (ev) => {
  if (!aiReady()) { ev.preventDefault(); sheetNoKey(); }
}));
$("descBtn").onclick = () => sheetDescribe();

function sheetNoKey() {
  RV = null;
  openSheet("Analyse photo");
  const ok = aiOk();
  setSheet(`<div class="nokey"><div class="big">📷</div>
      <p><b>${ok ? "Active l'analyse de tes plats" : "Module IA indisponible"}</b></p>
      <p class="muted small">${ok
        ? "Prends ton plat en photo et l'IA (Groq) estime les calories. Ajoute d'abord ta clé API Groq dans le Profil : c'est gratuit à créer et ça ne se fait qu'une fois."
        : "Le fichier ai.js n'a pas pu se charger. Vérifie ta connexion puis relance l'app."}</p></div>`,
    `${ok ? `<button class="primary" id="nkGo">Ajouter ma clé Groq</button>` : ""}<button id="nkManual" style="margin-top:8px">Saisir à la main</button>`);
}
function sheetDescribe() {
  if (!aiReady()) return sheetNoKey();
  RV = { mode: "new", src: "text", text: "" };
  openSheet("Décrire le plat");
  setSheet(`<p class="small muted" style="margin:0 0 10px">Écris ce qu'il y a dans ton assiette, avec les quantités si tu les connais. L'IA fait le reste.</p>
      <textarea id="dsText" rows="4" maxlength="600" placeholder="ex : 200 g de riz, 1 blanc de poulet, des haricots verts, 1 c. à soupe d'huile"></textarea>`,
    `<button class="primary" id="dsGo" disabled>Analyser</button>`);
  $("dsText").focus();
}
function goAiSettings() {
  go("profil");
  const card = $("aiCard");
  card.scrollIntoView({ block: "start" });
  card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
  $("aiKey").focus({ preventScroll: true });
}

/* -- analyse -- */
async function analyse(hint) {
  if (!RV) return;
  if (SH.ctrl) SH.ctrl.abort();
  const ctrl = new AbortController();
  SH.ctrl = ctrl;
  const rv = RV;
  rv.lastHint = hint || "";
  const had = !!rv.items;
  showLoading();
  try {
    let res;
    if (rv.src === "photo") res = await AI.analyzePhoto(rv.files, { hint: hint || "", signal: ctrl.signal });
    else res = await AI.analyzeText(hint ? `${rv.text}\n(Précision : ${hint})` : rv.text, { signal: ctrl.signal });
    if (SH.ctrl !== ctrl || RV !== rv) return; // annulé / remplacé entre-temps
    SH.ctrl = null;
    rv.name = String((res && res.name) || "Plat").slice(0, 60);
    rv.items = ((res && res.items) || [])
      .filter((it) => it && Number(it.g) > 0 && Number.isFinite(Number(it.k100)))
      .map((it) => srcOf({ n: String(it.n || "Aliment"), g: Number(it.g), k100: Number(it.k100) }, it));
    rv.factor = 1;
    rv.conf = res && CONF_TXT[res.confidence] ? res.confidence : null;
    rv.note = (res && res.note) || "";
    rv.hint = hint || "";
    showReview();
  } catch (e) {
    if (SH.ctrl !== ctrl || RV !== rv) return;
    SH.ctrl = null;
    if (e && e.name === "AbortError") { if (had) showReview(); else closeSheet(); return; }
    showError(e, had);
  }
}
function cancelAnalysis() {
  const c = SH.ctrl; SH.ctrl = null;
  if (c) c.abort();
  if (RV && RV.items) showReview(); else if (RV && RV.files) showPrep(); else closeSheet();
}
function showLoading() {
  const top = RV.src === "photo"
    ? `<div class="hero scan"><img src="${RV.objUrl}" alt="Ton plat">${demoTag()}</div>`
    : `<div class="quote">« ${esc(RV.text)} »</div>`;
  $("shTitle").textContent = RV.src === "photo" ? "Photo du plat" : "Décrire le plat";
  setSheet(`${top}
      <div class="load-t" id="ldT" aria-live="polite">${LOAD_MSG[0][1]}</div>
      <div class="load-s"><span id="ldS">0 s</span> · en général 5 à 15 secondes</div>
      <div class="prog"><i></i></div>`,
    `<button id="shCancel">Annuler</button>`, true);
  const t0 = Date.now();
  stopTimer();
  SH.timer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    const el = $("ldS"); if (!el) return stopTimer();
    el.textContent = `${s} s`;
    const m = LOAD_MSG.filter(([t]) => s >= t).pop()[1];
    if ($("ldT").textContent !== m) $("ldT").textContent = m;
  }, 500);
}
// erreurs qui se règlent dans le Profil (codes fournis par ai.js ; repli sur le texte si absent)
const SETTINGS_ERR = ["no_key", "invalid_key", "forbidden", "model_not_found", "no_vision"];
function showError(e, had) {
  stopTimer();
  const msg = (e && e.message) || "Analyse impossible. Réessaie.";
  const keyIssue = e && e.code ? SETTINGS_ERR.includes(e.code) : /clé|modèle/i.test(msg);
  setSheet(`${RV.src === "photo" ? `<div class="hero dim"><img src="${RV.objUrl}" alt=""></div>` : ""}
      <div class="status bad" style="margin-top:0">${esc(msg)}</div>
      <div class="btncol">
        ${keyIssue ? `<button class="primary" id="erKey">Vérifier mes réglages Groq</button>` : `<button class="primary" id="erRetry">Réessayer</button>`}
        ${had ? `<button id="erBack">Revenir au résultat précédent</button>` : ""}
        ${RV.src === "photo" ? `<button id="erText">Décrire le plat à la place</button>` : ""}
        <button id="erManual">Saisir aliment par aliment</button>
      </div>`, "");
}

/* -- vérification -- */
const gTxt = (g) => String(Math.round(g * 10) / 10).replace(".", ",");
// origine des kcal/100 g : "etiquette" (lue sur l'emballage) ou "off" (Open Food Facts) + produit trouvé
const SRC_TXT = { etiquette: "Étiquette", off: "Open Food Facts" };
function srcOf(dst, it) {
  if (it && SRC_TXT[it.src]) dst.src = it.src;
  if (it && it.src === "off" && it.ref) dst.ref = String(it.ref).slice(0, 60);
  return dst;
}
const srcHtml = (it) => (SRC_TXT[it.src] ? `<span class="src ${it.src}">${SRC_TXT[it.src]}</span>${it.ref ? ` ${esc(it.ref)}` : ""}` : "");
function rvFinalItems() {
  return RV.items.map((it) => srcOf({ n: it.n, g: Math.round(it.g * RV.factor * 10) / 10, k100: it.k100 }, it)).filter((it) => it.g > 0);
}
function showReview() {
  stopTimer();
  const edit = RV.mode === "edit";
  $("shTitle").textContent = edit ? "Modifier le plat" : "Vérifie ton plat";
  // textarea qui grandit : les noms de plats de l'IA sont souvent longs
  const nameIn = `<textarea id="rvName" class="tname" rows="1" placeholder="Nom du plat" maxlength="60" autocomplete="off" aria-label="Nom du plat">${esc(RV.name || "")}</textarea>`;
  const head = RV.src === "photo"
    ? `<div class="hero"><img src="${RV.objUrl}" alt="Ton plat">${demoTag()}</div>${nameIn}`
    : `<div class="mini">${thumbHtml(RV.photo)}<div style="flex:1;min-width:0">${nameIn}</div></div>`;
  setSheet(`${head}
      <div class="tot"><b id="rvK">0</b><span class="u">kcal</span>${RV.conf ? `<span class="conf ${RV.conf}">${CONF_TXT[RV.conf]}</span>` : ""}</div>
      ${RV.note ? `<p class="note">${esc(RV.note)}</p>` : ""}
      <div class="lbl">Tu en as mangé</div>
      <div class="seg" id="rvSeg" role="group" aria-label="Portion mangée">${PORTIONS.map(([f, t]) => `<button type="button" data-f="${f}">${t}</button>`).join("")}</div>
      <details class="ings" id="rvIngs"><summary><span>Ingrédients <span class="muted" id="rvN"></span></span><span class="chev" aria-hidden="true">›</span></summary>
        <div class="ing-list" id="rvList"></div>
        <div class="search ing-add"><input id="rvAdd" placeholder="+ Ajouter un aliment (ex : pain)" autocomplete="off" autocorrect="off"><div class="sugg inline" id="rvSugg"></div></div>
      </details>
      ${RV.src !== "plat" ? `<div class="lbl">Pas tout à fait ça ?</div>
      <div class="re"><input id="rvHint" placeholder="Précise : sans sauce, 2 œufs…" value="${esc(RV.hint || "")}" maxlength="200" autocomplete="off"><button type="button" id="rvRe">Ré-analyser</button></div>` : ""}
      ${edit ? `<button type="button" class="ghost danger" id="rvDel" style="width:100%;margin-top:16px">Supprimer ce plat</button>` : ""}`,
    `<button class="primary" id="rvOk">${edit ? "Enregistrer" : "Ajouter au repas"}</button>`, true);
  renderRvItems();
  fitName();
}
function fitName() {
  const t = $("rvName"); if (!t) return;
  t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px";
}
function renderRvItems() {
  const f = RV.factor;
  $("rvN").textContent = `(${RV.items.length})`;
  $("rvList").innerHTML = RV.items.map((it, i) => `
    <div class="ing-r">
      <div class="in">${esc(it.n)}<small>${fmt(it.k100)} kcal/100 g</small>${it.src ? `<small>${srcHtml(it)}</small>` : ""}</div>
      <input inputmode="decimal" data-gi="${i}" value="${gTxt(it.g * f)}" aria-label="Grammes : ${esc(it.n)}"><span class="gu">g</span>
      <b class="ik"><span data-ki="${i}"></span><small>kcal</small></b>
      <button type="button" data-rm="${i}" aria-label="Retirer ${esc(it.n)}">✕</button>
    </div>`).join("") || `<div class="empty">Aucun ingrédient : ajoute-en un ci-dessous.</div>`;
  $("rvSeg").querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.f === f));
  updRvTotal();
}
function updRvTotal() {
  const f = RV.factor;
  RV.items.forEach((it, i) => {
    const el = $("rvList").querySelector(`[data-ki="${i}"]`);
    if (el) el.textContent = fmt(kcalOf({ g: it.g * f, k100: it.k100 }));
  });
  const fin = rvFinalItems();
  $("rvK").textContent = fmt(kcalSum(fin));
  $("rvOk").disabled = !fin.length;
}
function rvSuggest() {
  const q = $("rvAdd").value.trim();
  const list = q ? searchFoods(q, 8) : [];
  const box = $("rvSugg");
  box._list = list;
  box.innerHTML = list.map((f, i) => `<div data-sg="${i}" role="button">${esc(f.n)}<span>${fmt(f.k)} kcal/100 g</span></div>`).join("");
}
async function rvSubmit() {
  const items = rvFinalItems(); if (!items.length) return;
  const rv = RV;
  const name = (rv.name || "").trim() || "Plat";
  if (rv.mode === "edit") {
    rv.entry.n = name; rv.entry.items = items;
    save(); closeSheet(); renderMeal(); renderBudget();
    toast("Plat modifié");
    return;
  }
  $("rvOk").disabled = true;
  const photo = rv.src === "photo" ? okPhoto(await rv.thumbP) : null;
  if (RV !== rv) return;
  closeSheet();
  addPlat({ type: "plat", n: name, photo, items, at: Date.now() });
}
function editPlat(foods, e) {
  RV = { mode: "edit", src: "plat", entry: e, foods, photo: e.photo, name: e.n, items: e.items.map((it) => srcOf({ n: it.n, g: Number(it.g) || 0, k100: Number(it.k100) || 0 }, it)), factor: 1, conf: null, note: "" };
  openSheet("Modifier le plat");
  showReview();
  $("rvIngs").open = true;
}

/* -- événements de la feuille -- */
$("sheetBg").addEventListener("click", () => { if (!SH.locked) closeSheet(); });
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && $("sheet").classList.contains("on")) { if (SH.ctrl) cancelAnalysis(); else closeSheet(); } });
$("sheet").addEventListener("click", (ev) => {
  const sg = ev.target.closest("[data-sg]");
  if (sg) {
    const f = $("rvSugg")._list[+sg.dataset.sg]; if (!f) return;
    RV.items.push({ n: f.n, g: (f.p || 100) / RV.factor, k100: f.k });
    $("rvAdd").value = ""; rvSuggest(); renderRvItems();
    return;
  }
  const b = ev.target.closest("button"); if (!b) return;
  if (b.dataset.f) { RV.factor = +b.dataset.f; renderRvItems(); return; }
  if (b.dataset.rm) { RV.items.splice(+b.dataset.rm, 1); renderRvItems(); return; }
  if (b.dataset.rmshot) {
    const i = +b.dataset.rmshot;
    URL.revokeObjectURL(RV.urls[i]); RV.urls.splice(i, 1); RV.files.splice(i, 1);
    showPrep(); return;
  }
  switch (b.id) {
    case "shClose": closeSheet(); break;
    case "prGo": RV.hint = $("prHint").value.trim(); RV.prep = false; analyse(RV.hint); break;
    case "shCancel": cancelAnalysis(); break;
    case "rvOk": rvSubmit(); break;
    case "rvRe": analyse($("rvHint").value.trim()); break;
    case "rvDel": { const { foods, entry } = RV; closeSheet(); removeEntry(foods, entry, entry.n); break; }
    case "erRetry": analyse(RV.lastHint); break;
    case "erBack": showReview(); break;
    case "erText": closeSheet(); sheetDescribe(); break;
    case "erKey": case "nkGo": closeSheet(); goAiSettings(); break;
    case "erManual": case "nkManual": closeSheet(); go("jour"); openManual(true); break;
    case "dsGo": { const t = $("dsText").value.trim(); if (t.length < 3) return; RV.text = t; analyse(""); break; }
  }
});
$("sheet").addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.id === "rvName") {
    if (/\n/.test(t.value)) t.value = t.value.replace(/\s*\n\s*/g, " ");
    RV.name = t.value; fitName();
  }
  else if (t.id === "rvAdd") rvSuggest();
  else if (t.id === "prHint") RV.hint = t.value;
  else if (t.id === "dsText") $("dsGo").disabled = t.value.trim().length < 3;
  else if (t.dataset.gi != null) {
    const v = num(t.value), it = RV.items[+t.dataset.gi];
    if (it) { it.g = v != null && v >= 0 ? v / RV.factor : 0; updRvTotal(); }
  }
});
$("sheet").addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter") return;
  if (ev.target.id === "rvHint") { ev.preventDefault(); analyse(ev.target.value.trim()); }
  else if (ev.target.id === "rvName" || ev.target.dataset.gi != null) { ev.preventDefault(); ev.target.blur(); }
});

/* ================= MOIS ================= */
function monthData(ym) {
  const [y, m] = ym.split("-").map(Number);
  const n = new Date(y, m, 0).getDate();
  const out = [];
  for (let i = 1; i <= n; i++) {
    const k = `${ym}-${String(i).padStart(2, "0")}`;
    const d = S.days[k];
    const c = S.profile ? calc(k) : null;
    out.push({ k, i, d, c, tracked: !!(c && d && d.foods.length) });
  }
  return out;
}

function renderMonth() {
  const [y, m] = curMonth.split("-").map(Number);
  const label = new Date(y, m - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  $("monthLabel").innerHTML = label.charAt(0).toUpperCase() + label.slice(1);
  $("nextMonth").disabled = curMonth >= today().slice(0, 7);

  const data = monthData(curMonth);
  const tracked = data.filter((x) => x.tracked);
  const p = S.profile;

  $("mDays").textContent = tracked.length;
  $("mAvg").textContent = tracked.length ? fmt(tracked.reduce((s, x) => s + x.c.eaten, 0) / tracked.length) : "–";
  const withSteps = data.filter((x) => x.d && x.d.steps);
  $("mSteps").textContent = withSteps.length ? fmt(withSteps.reduce((s, x) => s + x.d.steps, 0) / withSteps.length) : "–";
  const sportTot = data.reduce((s, x) => s + ((x.d && x.d.sportH) || 0), 0);
  $("mSport").textContent = sportTot ? fmt1(sportTot) + " h" : "–";

  const goalKg = p ? p.loss || 0 : 0;
  const estKg = tracked.reduce((s, x) => s + (x.c.burned - x.c.eaten), 0) / 7700;
  $("mGoal").textContent = goalKg ? `${fmt1(goalKg)} kg` : "–";
  $("mEst").textContent = tracked.length ? `${estKg >= 0 ? "−" : "+"}${fmt1(Math.abs(estKg))} kg` : "–";
  $("mBar").style.width = goalKg ? Math.max(0, Math.min(100, (estKg / goalKg) * 100)) + "%" : "0";
  // dépassements du mois répartis sur les jours suivants
  const evs = p && carryOn() ? monthCarry(curMonth).events : [];
  const exTot = evs.reduce((s, e) => s + e.ex, 0);
  $("mCarryRow").style.display = exTot >= 1 ? "" : "none";
  if (exTot >= 1) {
    const ref = curMonth === today().slice(0, 7) ? today() : `${curMonth}-${String(dim(curMonth)).padStart(2, "0")}`;
    const cNow = calc(ref);
    $("mCarry").textContent = `${fmt(exTot)} kcal` + (cNow && cNow.cut >= 1 ? ` (−${fmt(cNow.cut)}/jour)` : "");
  }
  const ws = data.filter((x) => x.d && x.d.weight);
  if (ws.length >= 2) {
    const diff = ws[ws.length - 1].d.weight - ws[0].d.weight;
    $("mWeight").textContent = `${fmt1(ws[0].d.weight)} → ${fmt1(ws[ws.length - 1].d.weight)} kg (${diff <= 0 ? "−" : "+"}${fmt1(Math.abs(diff))})`;
  } else if (ws.length === 1) $("mWeight").textContent = `${fmt1(ws[0].d.weight)} kg`;
  else $("mWeight").textContent = "pas encore de pesée";

  renderChart(data);

  const rows = data.filter((x) => x.d && (x.tracked || x.d.steps || x.d.sportH || x.d.weight)).reverse();
  // journal photo : la miniature du plat du jour devant chaque ligne (si le mois contient des photos)
  const photoOf = (x) => (x.d.foods.find((e) => isPlat(e) && okPhoto(e.photo)) || {}).photo;
  const withPhotos = rows.some(photoOf);
  $("monthList").innerHTML = rows.length ? rows.map((x) => {
    const over = x.c && x.tracked && x.c.eaten > x.c.limit;
    const bits = [];
    const plats = x.d.foods.filter(isPlat).map((e) => e.n);
    if (plats.length) bits.push(esc(plats.join(", ")));
    if (x.d.steps) bits.push(`${fmt(x.d.steps)} pas`);
    if (x.d.sportH) bits.push(`${fmt1(x.d.sportH)} h ${SPORT_NAME[x.d.sportType || "muscu"]}`);
    if (x.d.weight) bits.push(`${fmt1(x.d.weight)} kg`);
    const dl = parseIso(x.k).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" });
    const ph = photoOf(x);
    return `<div class="it daylink" data-day="${x.k}">
      ${withPhotos ? (ph ? `<img class="mthumb" src="${ph}" alt="">` : `<span class="mthumb"></span>`) : ""}
      <div class="n"><div>${dl}</div><div class="small muted">${bits.join(" · ") || "—"}</div></div>
      <div class="v" style="color:${over ? "var(--bad)" : "inherit"}">${x.tracked ? fmt(x.c.eaten) : "–"}${x.c ? ` <span class="small muted">/ ${fmt(x.c.limit)}</span>` : ""}</div>
    </div>`;
  }).join("") : `<div class="empty">Aucune donnée ce mois-ci.</div>`;
}
$("monthList").addEventListener("click", (ev) => {
  const it = ev.target.closest("[data-day]"); if (!it) return;
  cur = it.dataset.day; go("jour");
});
$("prevMonth").onclick = () => { const [y, m] = curMonth.split("-").map(Number); curMonth = iso(new Date(y, m - 2, 1)).slice(0, 7); renderMonth(); };
$("nextMonth").onclick = () => { const [y, m] = curMonth.split("-").map(Number); const n = iso(new Date(y, m, 1)).slice(0, 7); if (n <= today().slice(0, 7)) { curMonth = n; renderMonth(); } };

function renderChart(data) {
  const svg = $("chartSvg");
  const W = svg.clientWidth || 340, H = 170, padL = 34, padB = 18, padT = 8;
  const plotW = W - padL, plotH = H - padB - padT;
  const maxV = Math.max(1000, ...data.map((x) => (x.tracked ? x.c.eaten : 0)), ...data.map((x) => (x.c ? x.c.limit : 0))) * 1.08;
  const yy = (v) => padT + plotH - (v / maxV) * plotH;
  const slot = plotW / data.length;
  const bw = Math.max(3, slot - 2); // 2px d'écart entre barres
  let s = "";
  const step = maxV > 3500 ? 1000 : 500;
  for (let v = step; v < maxV; v += step) {
    s += `<line x1="${padL}" x2="${W}" y1="${yy(v)}" y2="${yy(v)}" stroke="var(--line)" stroke-width="1"/>`;
    s += `<text x="${padL - 5}" y="${yy(v) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${v >= 1000 ? v / 1000 + "k" : v}</text>`;
  }
  data.forEach((x, idx) => {
    const x0 = padL + idx * slot + 1;
    if (x.tracked) {
      const h = Math.max(2, (x.c.eaten / maxV) * plotH);
      const over = x.c.eaten > x.c.limit;
      const r = Math.min(4, bw / 2);
      const top = padT + plotH - h, bot = padT + plotH;
      s += `<path d="M${x0},${bot} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bw - r} Q${x0 + bw},${top} ${x0 + bw},${top + r} V${bot} Z" fill="${over ? "var(--bad)" : "var(--accent)"}"/>`;
    }
    if (x.tracked) s += `<line x1="${x0 - 1}" x2="${x0 + bw + 1}" y1="${yy(x.c.limit)}" y2="${yy(x.c.limit)}" stroke="var(--muted)" stroke-width="2"/>`;
    if (x.i === 1 || x.i % 5 === 0) s += `<text x="${x0 + bw / 2}" y="${H - 4}" text-anchor="middle" font-size="10" fill="var(--muted)">${x.i}</text>`;
    s += `<rect class="hit" data-idx="${idx}" x="${padL + idx * slot}" y="0" width="${slot}" height="${H - padB}" fill="transparent"/>`;
  });
  s += `<line x1="${padL}" x2="${W}" y1="${padT + plotH}" y2="${padT + plotH}" stroke="var(--line)"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = s;
  svg._data = data; svg._slot = slot; svg._padL = padL;
}
function chartTip(ev) {
  const svg = $("chartSvg"), tip = $("tip");
  const r = ev.target.closest && ev.target.closest(".hit");
  if (!r) { tip.style.display = "none"; return; }
  const x = svg._data[+r.dataset.idx];
  const dl = parseIso(x.k).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  tip.innerHTML = `<b>${dl}</b><br>${x.tracked ? fmt(x.c.eaten) + " kcal mangées" : "rien noté"}${x.c ? "<br>limite " + fmt(x.c.limit) : ""}`;
  tip.style.left = Math.min(svg.clientWidth - 60, Math.max(60, svg._padL + (+r.dataset.idx + 0.5) * svg._slot)) + "px";
  tip.style.top = "40px";
  tip.style.display = "block";
}
$("chartSvg").addEventListener("pointermove", chartTip);
$("chartSvg").addEventListener("pointerdown", chartTip);
$("chartSvg").addEventListener("pointerleave", () => ($("tip").style.display = "none"));
window.addEventListener("resize", () => { if ($("v-mois").classList.contains("on")) renderChart(monthData(curMonth)); });

/* ================= ALIMENTS ================= */
function renderDb() {
  const q = $("dbSearch").value.trim();
  const list = q ? searchFoods(q, 400) : allFoods();
  $("dbList").innerHTML = list.map((f) => `
    <div class="it">
      <div class="n"><div>${esc(f.n)}${f.custom ? ' <span class="small" style="color:var(--blue)">• perso</span>' : ""}</div>
        <div class="small muted">${f.p ? `${esc(f.pl)} = ${fmt(f.p)} g` : "&nbsp;"}</div></div>
      <div class="v">${fmt(f.k)} <span class="small muted">kcal/100 g</span></div>
      ${f.custom ? `<button data-delc="${esc(f.n)}" aria-label="Supprimer">✕</button>` : ""}
    </div>`).join("") || `<div class="empty">Aucun résultat.</div>`;
}
$("dbSearch").addEventListener("input", renderDb);
$("dbList").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-delc]"); if (!b) return;
  if (!confirm(`Supprimer « ${b.dataset.delc} » de tes aliments ?`)) return;
  S.custom = S.custom.filter((f) => f.n !== b.dataset.delc); save(); renderDb();
});
$("cfAdd").onclick = () => {
  const n = $("cfName").value.trim(), k = num($("cfKcal").value), p = num($("cfPortion").value);
  if (!n || k == null || k < 0 || k > 950) { toast("Nom et kcal/100 g obligatoires"); return; }
  S.custom = S.custom.filter((f) => norm(f.n) !== norm(n));
  S.custom.push({ n, k, p: p && p > 0 ? p : 0, pl: "1 portion" });
  save();
  $("cfName").value = $("cfKcal").value = $("cfPortion").value = "";
  renderDb(); toast("Aliment enregistré");
};

/* ================= PROFIL ================= */
function renderProfile() {
  const p = S.profile || { sex: "h", act: 1.2, eatBack: true };
  const set = (id, v) => ($(id).value = v == null ? "" : String(v).replace(".", ","));
  set("pAge", p.age); $("pSex").value = p.sex; set("pWeight", p.weight); set("pHeight", p.height);
  $("pAct").value = String(p.act); set("pLoss", p.loss); set("pGoal", p.goal); $("pEatBack").checked = !!p.eatBack;
  $("pCarry").checked = p.carry !== false; // activé par défaut
  renderCalc(); renderAi(); renderStore();
}
function renderStore() {
  let size = 0, photos = 0;
  try { size = (localStorage.getItem(KEY) || "").length; } catch (e) {}
  for (const d of Object.values(S.days)) photos += d.foods.filter((e) => isPlat(e) && e.photo).length;
  const ko = size / 1024;
  $("storeInfo").textContent = `Espace utilisé : ${ko >= 1024 ? fmt1(ko / 1024) + " Mo" : fmt(Math.max(1, ko)) + " Ko"} sur ≈ 5 Mo` +
    (photos ? ` (${photos} photo${photos > 1 ? "s" : ""} de plats)` : "") + ".";
}
function renderCalc() {
  const card = $("calcCard");
  if (!S.profile) { card.style.display = "none"; return; }
  card.style.display = "block";
  const c = calc(today());
  $("cBmr").textContent = fmt(c.bmr) + " kcal";
  $("cMaint").textContent = fmt(c.maint) + " kcal";
  $("cDef").textContent = fmt(c.deficit) + " kcal";
  $("cLimit").textContent = fmt(c.baseLimit) + " kcal";
  const warns = [];
  const floor = S.profile.sex === "h" ? 1500 : 1200;
  if (c.baseLimit < floor) warns.push(`Ta limite est sous ${fmt(floor)} kcal/jour : c'est très bas, risque de fatigue et de perte de muscle. Envisage un objectif mensuel plus doux.`);
  const maxSafe = c.w * 0.01 * 4.3; // ~1 % du poids par semaine
  if ((S.profile.loss || 0) > maxSafe) warns.push(`Perdre ${fmt1(S.profile.loss)} kg en un mois est plus rapide que ce qui est conseillé (≈ ${fmt1(maxSafe)} kg/mois max pour toi).`);
  if (S.profile.goal && S.profile.goal > c.baseLimit) warns.push(`Ton objectif perso (${fmt(S.profile.goal)} kcal) est au-dessus de la limite calculée : c'est la limite qui sera utilisée.`);
  const w = $("cWarn");
  w.style.display = warns.length ? "block" : "none";
  w.className = "status warn";
  w.innerHTML = warns.map(esc).join("<br><br>");
}
$("saveProfile").onclick = () => {
  const age = num($("pAge").value), weight = num($("pWeight").value), height = num($("pHeight").value);
  if (!age || age < 12 || age > 100) return toast("Âge invalide");
  if (!weight || weight < 30 || weight > 350) return toast("Poids invalide");
  if (!height || height < 120 || height > 230) return toast("Taille invalide (en cm)");
  const loss = num($("pLoss").value), goal = num($("pGoal").value);
  const old = S.profile;
  S.profile = {
    age, sex: $("pSex").value, weight, height, act: +$("pAct").value,
    loss: loss && loss > 0 ? loss : 0, goal: goal && goal > 0 ? goal : null, eatBack: $("pEatBack").checked,
    carry: $("pCarry").checked,
  };
  // nouveau poids saisi => pesée du jour
  if (!old || old.weight !== weight) day(today(), true).weight = weight;
  save(); renderCalc(); toast("Profil enregistré");
};

/* ---- IA photo (Groq) : réglages, stockés à part par ai.js (jamais exportés) ---- */
function aiStatus(msg, cls) {
  const el = $("aiStatus");
  el.style.display = msg ? "block" : "none";
  el.className = "status " + (cls || "ok");
  el.textContent = msg || "";
}
function renderAi() {
  const dis = !aiOk();
  ["aiKey", "aiSave", "aiTest", "aiShow"].forEach((id) => ($(id).disabled = dis));
  if (dis) { aiStatus("Le module IA (ai.js) n'a pas pu se charger. Vérifie ta connexion puis relance l'app.", "warn"); return; }
  const s = AI.getSettings() || {};
  if (document.activeElement !== $("aiKey")) $("aiKey").value = s.key || "";
}
// le modèle est fixé dans ai.js (pas de réglage) : on n'enregistre que la clé
function saveAi() {
  AI.setSettings({ key: $("aiKey").value.trim() });
  updPhotoSub();
}
$("aiShow").onclick = () => {
  const show = $("aiKey").type === "password";
  $("aiKey").type = show ? "text" : "password";
  $("aiShow").textContent = show ? "Masquer" : "Afficher";
};
$("aiSave").onclick = () => {
  saveAi();
  if (!AI.hasKey()) aiStatus("Clé effacée : l'analyse photo est désactivée.", "warn");
  else if (AI.isDemo()) aiStatus("Mode démo activé : les analyses renvoient un plat d'exemple, sans réseau.", "ok");
  else aiStatus("Clé enregistrée. Appuie sur « Tester » pour vérifier qu'elle marche.", "ok");
};
$("aiTest").onclick = async () => {
  saveAi();
  if (!AI.hasKey()) return aiStatus("Colle d'abord ta clé Groq (elle commence par gsk_).", "warn");
  const b = $("aiTest");
  b.disabled = true; b.textContent = "Test…";
  aiStatus("Test en cours…", "ok");
  let r;
  try { r = await AI.testKey(); } catch (e) { r = { ok: false, error: (e && e.message) || "Test impossible." }; }
  b.disabled = false; b.textContent = "Tester";
  if (r && r.ok) aiStatus(`✓ Ça marche${AI.isDemo() ? " (mode démo)" : ""}.`, "ok");
  else aiStatus(`✕ ${(r && r.error) || "La clé ne fonctionne pas."}`, "bad");
};

/* ---- sauvegarde ---- */
$("exportBtn").onclick = async () => {
  const name = `suivi-calories-${today()}.json`;
  const file = new File([JSON.stringify(S, null, 1)], name, { type: "application/json" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e.name === "AbortError") return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$("importBtn").onclick = () => $("importFile").click();
$("importFile").onchange = async (ev) => {
  const f = ev.target.files[0]; if (!f) return;
  ev.target.value = "";
  try {
    const d = JSON.parse(await f.text());
    if (!d || !d.days || typeof d.days !== "object") throw new Error();
    if (!confirm("Remplacer toutes les données actuelles par ce fichier ?")) return;
    S = sanitize(d); openPlats.clear(); save();
    toast("Données importées"); renderProfile();
  } catch (e) { toast("Fichier invalide"); }
};

/* ---------- démarrage ---------- */
// si l'app était sur "aujourd'hui" et qu'on la rouvre le lendemain, passer au nouveau jour
let lastToday = today();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  const t = today();
  if (t !== lastToday) {
    if (cur === lastToday) cur = t;
    lastToday = t;
    if ($("v-jour").classList.contains("on")) renderDay();
  }
});
renderDay();
if (!S.profile) go("profil");

if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
