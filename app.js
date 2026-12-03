"use strict";

/* ---------- stockage ---------- */
const KEY = "suivi-calories-v1";
const isPlat = (e) => !!e && e.type === "plat";
// miniature : uniquement une data URL d'image (jamais une URL distante, jamais du HTML)
const okPhoto = (p) => (typeof p === "string" && /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(p) ? p : null);
// recette : un nom, des ingrédients {n, g, k100}, des étapes ; la photo n'est gardée que si elle vient de Wikimedia
function okRecipe(r) {
  if (!r || typeof r !== "object" || typeof r.name !== "string" || !Array.isArray(r.ing) || !Array.isArray(r.steps)) return false;
  r.ing = r.ing.filter((it) => it && typeof it.n === "string" && Number(it.g) > 0 && Number.isFinite(Number(it.k100)));
  r.steps = r.steps.filter((x) => typeof x === "string");
  if (r.pic !== undefined && r.pic !== "" && !okPic(r.pic)) delete r.pic;
  if (!(Number(r.kcal) > 0)) r.kcal = Math.round(kcalOf({ type: "plat", items: r.ing })) || 800;
  if (typeof r.id !== "string") r.id = "r" + Math.random().toString(36).slice(2, 9);
  return r.ing.length > 0;
}
const PIC_RE = /^https:\/\/(upload|thumb)\.wikimedia\.org\/[^\s"<>\\]+$/;
const okPic = (u) => typeof u === "string" && u.length < 600 && PIC_RE.test(u);
function sanitize(d) {
  const out = { profile: null, days: {}, custom: [], ...d };
  if (!out.days || typeof out.days !== "object" || Array.isArray(out.days)) out.days = {};
  if (!Array.isArray(out.custom)) out.custom = [];
  // recettes : la dernière liste proposée + les recettes gardées
  const rc = out.rc && typeof out.rc === "object" ? out.rc : {};
  const okList = (l) => (Array.isArray(l) ? l.filter(okRecipe) : []);
  out.rc = { saved: okList(rc.saved), last: rc.last && typeof rc.last === "object" && okList(rc.last.plats).length ? { ...rc.last, plats: okList(rc.last.plats) } : null };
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
  return sanitize({});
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
  const maintF = bmr * p.act; // dépense de maintien selon la formule
  // recalage sur la vraie dépense mesurée (pesées + repas), appliqué à partir du jour où il a été accepté
  const calibOff = p.calib && k >= p.calib.from ? p.calib.off : 0;
  const maint = maintF + calibOff;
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
  return { w, bmr, maintF, calibOff, maint, deficit, stepsK, sportK, act, baseLimit, limit, eaten, burned };
}

/* ================= CORPS : tendance du poids, vraie dépense, mesures ================= */
const KG_KCAL = 7700;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const dayNum = (k) => Math.round(parseIso(k).getTime() / 86400000); // n° de jour (Math.round absorbe le changement d'heure)
const weighIns = () => Object.keys(S.days).filter((k) => S.days[k].weight).sort().map((k) => ({ k, w: S.days[k].weight }));
// tendance lissée : gomme l'eau, le sel, la digestion — c'est elle qu'il faut regarder, pas la pesée du jour.
// Lissage de Holt (niveau + pente) : contrairement à une simple moyenne, il n'a pas de retard quand on maigrit
// régulièrement. Tient compte des jours sans pesée.
function weightTrend() {
  if (carryCache._trend) return carryCache._trend;
  const A = 0.25, B = 0.08, t = {};
  let lvl = null, slope = 0, px = 0;
  for (const { k, w } of weighIns()) {
    const x = dayNum(k);
    if (lvl == null) lvl = w;
    else {
      const dt = Math.max(1, x - px), pred = lvl + slope * dt, nl = pred + A * (w - pred);
      slope += B * ((nl - lvl) / dt - slope);
      lvl = nl;
    }
    px = x; t[k] = lvl;
  }
  return (carryCache._trend = t);
}
function trendAt(k) {
  const t = weightTrend();
  let best = null, bk = "";
  for (const d in t) if (d <= k && d > bk) { bk = d; best = t[d]; }
  return best;
}
// droite des moindres carrés : pente (par jour) + son incertitude
function linReg(pts) {
  const n = pts.length;
  if (n < 3) return null;
  const mx = mean(pts.map((p) => p.x)), my = mean(pts.map((p) => p.y));
  let sxx = 0, sxy = 0;
  for (const p of pts) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); }
  if (!sxx) return null;
  const slope = sxy / sxx, b = my - slope * mx;
  const sse = pts.reduce((s, p) => s + (p.y - (b + slope * p.x)) ** 2, 0);
  return { slope, se: Math.sqrt(sse / (n - 2) / sxx), n };
}
// rythme réel : kg par semaine sur les 3 dernières semaines de pesées
function weightRate(endK) {
  const from = addDays(endK, -20);
  const pts = weighIns().filter((p) => p.k >= from && p.k <= endK).map((p) => ({ x: dayNum(p.k), y: p.w }));
  if (pts.length < 5 || pts[pts.length - 1].x - pts[0].x < 7) return null;
  const r = linReg(pts);
  return r && { perWeek: r.slope * 7, n: pts.length };
}

/* ---- recalage : ce que ton corps brûle VRAIMENT ----
   Sur les 4 dernières semaines : dépense réelle = moyenne mangée − (pente du poids × 7 700 kcal/kg).
   La pesée d'un matin reflète les repas jusqu'à la veille : repas comptés du 1er matin pesé à la veille du dernier.
   Corrige d'un coup les erreurs de la formule, des estimations de repas et des pas. */
const CAL = { win: 28, minSpan: 14, minW: 8, minLog: 10, minCover: 0.7, maxErr: 300, maxOff: 500 };
function realBurn() {
  if (!S.profile) return null;
  const ws = weighIns().filter((p) => p.k >= addDays(today(), -(CAL.win - 1)) && p.k <= today());
  const out = { ok: false, nW: ws.length, span: 0, nL: 0, cover: 0 };
  if (ws.length < 2) return out;
  const a = ws[0].k, b = ws[ws.length - 1].k;
  const days = [];
  for (let k = a; k < b; k = addDays(k, 1)) days.push(k);
  const logged = days.filter((k) => S.days[k] && S.days[k].foods.length);
  Object.assign(out, { span: days.length, nL: logged.length, cover: days.length ? logged.length / days.length : 0, from: a, to: b });
  if (ws.length < CAL.minW || days.length < CAL.minSpan || logged.length < CAL.minLog || out.cover < CAL.minCover) return out;
  const reg = linReg(ws.map((p) => ({ x: dayNum(p.k), y: p.w })));
  if (!reg) return out;
  const rc = logged.map(rawCalc);
  const avgIn = mean(rc.map((r) => r.eaten));
  const pred = mean(rc.map((r) => r.maintF + r.act)); // dépense prévue par la formule (sans recalage)
  const tdee = avgIn - reg.slope * KG_KCAL;
  const rawOff = tdee - pred;
  return Object.assign(out, {
    ok: true, avgIn, pred, tdee, rawOff, perWeek: reg.slope * 7,
    err: 1.96 * reg.se * KG_KCAL, // ≈ intervalle à 95 %
    off: Math.round(Math.max(-CAL.maxOff, Math.min(CAL.maxOff, rawOff))),
  });
}
const curCalibOff = () => (S.profile && S.profile.calib ? S.profile.calib.off : 0);
function calibSuggestion() {
  const r = realBurn();
  if (!r || !r.ok || r.err > CAL.maxErr || Math.abs(r.off - curCalibOff()) < 100) return null;
  return r;
}
// limite d'aujourd'hui si on appliquait ce recalage
function limitWithCalib(off) {
  const old = S.profile.calib;
  S.profile.calib = { off, from: today() }; carryCache = {};
  const l = calc(today()).limit;
  S.profile.calib = old; carryCache = {};
  if (!old) delete S.profile.calib;
  return l;
}
function applyCalib(r) {
  S.profile.calib = { off: r.off, from: today(), tdee: Math.round(r.tdee), days: r.span };
  save();
  toast("Limite ajustée sur ta vraie dépense");
}
const ui = () => (S.ui && typeof S.ui === "object" ? S.ui : (S.ui = {}));

// enregistre la pesée d'un jour ; la plus récente devient le poids du profil
function setWeight(k, w) {
  const d = day(k, true);
  d.weight = w && w > 20 && w < 400 ? Math.round(w * 10) / 10 : null;
  if (d.weight && S.profile) {
    const later = Object.entries(S.days).some(([x, v]) => x > k && v.weight);
    if (!later) S.profile.weight = d.weight;
  }
}

/* ---------- navigation ---------- */
function go(v) {
  document.querySelectorAll(".view").forEach((s) => s.classList.toggle("on", s.id === "v-" + v));
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  window.scrollTo(0, 0);
  if (v === "jour") renderDay();
  if (v === "mois") renderMonth();
  if (v === "recettes") renderRecettes();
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
  renderMorning(); renderCalibBanner();
  renderBudget(); renderMeal(); renderActivity(); renderBody();
}
$("prevDay").onclick = () => { cur = addDays(cur, -1); renderDay(); };
$("nextDay").onclick = () => { if (cur < today()) { cur = addDays(cur, 1); renderDay(); } };

function onActivity() {
  const d = day(cur, true);
  d.steps = num($("steps").value);
  d.sportH = num($("sportH").value);
  d.sportType = $("sportType").value;
  setWeight(cur, num($("dayWeight").value));
  save(); renderBudget(); renderMorning();
}
["steps", "sportH", "dayWeight"].forEach((id) => $(id).addEventListener("input", onActivity));
$("sportType").addEventListener("change", onActivity);

/* ---- en haut de « Jour » : pesée du matin + rappel des mesures du dimanche ---- */
function renderMorning() {
  const el = $("morningCard");
  const isToday = !!S.profile && cur === today();
  const d = day(cur), u = ui();
  const needW = isToday && !d.weight && u.weighSkip !== cur;
  const sunday = isToday && parseIso(cur).getDay() === 0 && d.waist == null && d.fat == null && u.bodySkip !== cur;
  const key = needW || sunday ? `${cur}|${needW}|${sunday}` : "";
  if (el._key === key) return; // ne pas effacer ce qui est en train d'être tapé
  el._key = key;
  el.style.display = key ? "" : "none";
  el.innerHTML = !key ? "" : (needW ? `
    <div class="mh"><span class="mi" aria-hidden="true">⚖️</span><div><b>Pesée du matin</b>
      <div class="small muted">Après les toilettes, avant de boire ou de manger, sans habits, même balance au même endroit.</div></div></div>
    <div class="re" style="margin-top:10px"><input id="mwIn" inputmode="decimal" placeholder="Poids (kg)" autocomplete="off" aria-label="Poids ce matin en kg"><button type="button" id="mwOk">Noter</button></div>
    <button type="button" class="ghost lnk" id="mwSkip">Pas aujourd'hui</button>` : "") +
    (sunday ? `<div class="mh${needW ? " sep" : ""}"><span class="mi" aria-hidden="true">📏</span><div><b>Dimanche : mesures du corps</b>
      <div class="small muted">Tour de taille au nombril + masse grasse de la balance Basic-Fit.</div></div></div>
    <div class="row" style="margin-top:10px"><button type="button" class="primary" id="bdGo">Remplir</button><button type="button" id="bdSkip">Pas cette semaine</button></div>` : "");
}
function saveMorningWeight() {
  const w = num($("mwIn").value);
  if (!w || w < 20 || w > 400) { toast("Poids invalide"); return; }
  setWeight(cur, w); save();
  const t = trendAt(cur);
  renderDay();
  toast(`Pesée notée : ${fmt1(w)} kg` + (t != null && weighIns().length > 2 ? ` · tendance ${fmt1(t)} kg` : ""));
}
$("morningCard").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  if (b.id === "mwOk") saveMorningWeight();
  else if (b.id === "mwSkip") { ui().weighSkip = cur; save(); renderMorning(); }
  else if (b.id === "bdSkip") { ui().bodySkip = cur; save(); renderMorning(); }
  else if (b.id === "bdGo") { $("bodyCard").scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(() => $("bWaist").focus({ preventScroll: true }), 350); }
});
$("morningCard").addEventListener("keydown", (ev) => { if (ev.key === "Enter" && ev.target.id === "mwIn") { ev.preventDefault(); saveMorningWeight(); } });

/* ---- bannière : la vraie dépense est mesurée, proposer d'ajuster la limite ---- */
function renderCalibBanner() {
  const el = $("calibCard");
  const r = S.profile && cur === today() && !(ui().calibSnooze >= today()) ? calibSuggestion() : null;
  el.style.display = r ? "" : "none";
  if (!r) { el.innerHTML = ""; return; }
  const l0 = calc(today()).limit, l1 = limitWithCalib(r.off);
  el.innerHTML = `<div class="mh"><span class="mi" aria-hidden="true">📊</span><div><b>Ta vraie dépense est mesurée</b>
      <div class="small muted">Sur ${r.span} jours (${r.nW} pesées, ${r.nL} repas notés), ton corps brûle ≈ <b>${fmt(r.tdee)} kcal/jour</b> (± ${fmt(r.err)}). La formule disait ${fmt(r.pred)}.</div></div></div>
    <div class="small" style="margin:10px 0">Ta limite passerait de <b>${fmt(l0)}</b> à <b>${fmt(l1)} kcal</b>, en gardant le même objectif de perte.</div>
    <div class="row"><button type="button" class="primary" id="clApply">Ajuster ma limite</button><button type="button" id="clLater">Plus tard</button></div>`;
}
$("calibCard").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  if (b.id === "clApply") { const r = calibSuggestion(); if (r) applyCalib(r); renderDay(); }
  else if (b.id === "clLater") { ui().calibSnooze = addDays(today(), 6); save(); renderCalibBanner(); }
});

/* ---- mesures du corps (chaque dimanche : mètre ruban + balance Basic-Fit) ---- */
const BODY = [["bWaist", "waist", 40, 200], ["bFat", "fat", 3, 70], ["bMuscle", "muscle", 15, 150]];
function renderBody() {
  const d = day(cur);
  for (const [id, f] of BODY) if (document.activeElement !== $(id)) $(id).value = d[f] == null ? "" : String(d[f]).replace(".", ",");
}
function onBody() {
  const d = day(cur, true);
  for (const [id, f, lo, hi] of BODY) { const v = num($(id).value); d[f] = v != null && v >= lo && v <= hi ? v : null; }
  save(); renderMorning();
}
BODY.forEach(([id]) => $(id).addEventListener("input", onBody));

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
  if (RV.predict) return showPredPrep();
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
$("predBtn").onclick = () => sheetPredict();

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
    const predict = !!rv.predict;
    if (rv.src === "photo") res = await AI.analyzePhoto(rv.files, { hint: hint || "", signal: ctrl.signal, predict });
    else res = await AI.analyzeText(hint ? `${rv.text}\n(Précision : ${hint})` : rv.text, { signal: ctrl.signal, predict });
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
    rv.portion = null; // prédiction : recalculée sur le nouveau résultat
    showResult();
  } catch (e) {
    if (SH.ctrl !== ctrl || RV !== rv) return;
    SH.ctrl = null;
    if (e && e.name === "AbortError") { if (had) showResult(); else closeSheet(); return; }
    showError(e, had);
  }
}
const showResult = () => (RV.predict ? showPred() : showReview());
function cancelAnalysis() {
  const c = SH.ctrl; SH.ctrl = null;
  if (c) c.abort();
  if (RV && RV.items) showResult(); else if (RV && RV.files) showPrep(); else closeSheet();
}
function showLoading() {
  const top = RV.src === "photo"
    ? `<div class="hero scan"><img src="${RV.objUrl}" alt="Ton plat">${demoTag()}</div>`
    : `<div class="quote">« ${esc(RV.text)} »</div>`;
  $("shTitle").textContent = RV.predict ? "Prédiction" : RV.src === "photo" ? "Photo du plat" : "Décrire le plat";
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
        ${RV.predict ? `<button id="pdEdit">Modifier ma demande</button>` : `
        ${RV.src === "photo" ? `<button id="erText">Décrire le plat à la place</button>` : ""}
        <button id="erManual">Saisir aliment par aliment</button>`}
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

/* ================= PRÉDICTION : combien de grammes se servir sans dépasser X kcal ================= */
// L'IA chiffre le plat ENTIER (photo) ou la description ; densité = kcal totales ÷ grammes totaux.
// Portion max = budget ÷ densité, arrondie à 5 g en dessous (pour ne jamais dépasser le budget).
const floor5 = (g) => Math.floor(g / 5) * 5;
const leftToday = () => { const c = calc(cur); return c ? Math.floor((c.goal - c.eaten) / 10) * 10 : 0; };
// « je veux pas dépasser 1000 cal » tapé dans la description => budget rempli tout seul
const BUDGET_RE = /(?:d[ée]pass\w*|max\w*|plus de|moins de|budget|limite)\D{0,12}(\d[\d .]*)\s*(?:k?cal|calories?)\b/i;
function sheetPredict() {
  if (!aiReady()) return sheetNoKey();
  const left = leftToday();
  RV = { mode: "new", predict: true, prep: true, src: "text", files: [], urls: [], objUrl: null, text: "", hint: "", budget: left >= 50 ? left : null };
  openSheet("Prédiction");
  showPredPrep();
}
function showPredPrep() {
  stopTimer();
  RV.prep = true;
  $("shTitle").textContent = "Prédiction";
  const n = RV.files.length;
  const shots = RV.urls.map((u, i) => `<div class="sh"><img src="${u}" alt="Photo ${i + 1}"><button type="button" data-rmshot="${i}" aria-label="Retirer cette photo">✕</button></div>`).join("");
  const add = n < 3 ? `<label class="add${n ? "" : " solo"}" for="addInput" role="button"><b>+</b>${n ? "Emballage, étiquette…" : "Photo du plat (facultatif)"}</label>` : "";
  const left = leftToday();
  const chips = (left >= 50 ? [[left, `Il me reste ${fmt(left)}`]] : []).concat([500, 800, 1000].filter((v) => v !== left).map((v) => [v, fmt(v)]));
  setSheet(`<p class="small muted" style="margin:0 0 10px">Avant de te servir : montre ou décris le plat, je te dis combien de grammes tu peux en prendre sans dépasser ton budget.</p>
      <div class="shots">${shots}${add}</div>
      <div class="lbl">Le plat</div>
      <textarea id="pdText" rows="2" maxlength="300" placeholder="ex : lasagnes bolognaise maison (tu peux dicter avec le micro du clavier)">${esc(RV.text)}</textarea>
      <div class="lbl">Je ne veux pas dépasser</div>
      <div class="unit"><input id="pdBudget" inputmode="numeric" placeholder="ex : 1000" autocomplete="off" value="${RV.budget > 0 ? RV.budget : ""}" aria-label="Budget en kcal"><span>kcal</span></div>
      <div class="chips">${chips.map(([v, t]) => `<button type="button" data-bud="${v}">${t}</button>`).join("")}</div>`,
    `<button class="primary" id="pdGo">Calculer</button>`, true);
  updPredGo();
}
function updPredGo() {
  const b = $("pdGo"); if (!b) return;
  b.disabled = !((RV.files.length || RV.text.trim().length >= 3) && RV.budget > 0);
}
function predGo() {
  if (!RV || !RV.predict) return;
  const t = RV.text.trim();
  if ((!RV.files.length && t.length < 3) || !(RV.budget > 0)) return;
  RV.prep = false; RV.items = null; // nouvelle demande : on oublie l'ancien résultat
  RV.src = RV.files.length ? "photo" : "text";
  RV.objUrl = RV.urls[0] || null;
  if (RV.src === "photo") {
    const f = RV.files[0];
    RV.thumbP = Promise.resolve().then(() => AI.makeThumb(f, 160)).catch(() => null);
    analyse(t); // le texte accompagne la photo comme précision
  } else { RV.text = t; analyse(""); }
}
function predInfo() {
  const totG = RV.items.reduce((s, it) => s + it.g, 0), totK = kcalSum(RV.items);
  return { totG, totK, dens: totG > 0 ? (totK / totG) * 100 : 0 };
}
const FRAC = [[1 / 4, "¼"], [1 / 3, "⅓"], [1 / 2, "la moitié"], [2 / 3, "⅔"], [3 / 4, "¾"]];
function fracTxt(r) {
  const f = FRAC.find(([v]) => Math.abs(r - v) <= 0.035), pct = `${Math.round(r * 100)} %`;
  return f ? `${f[1]} (${pct})` : pct;
}
function showPred() {
  stopTimer();
  RV.prep = false;
  $("shTitle").textContent = "Prédiction";
  const nameIn = `<textarea id="rvName" class="tname" rows="1" placeholder="Nom du plat" maxlength="60" autocomplete="off" aria-label="Nom du plat">${esc(RV.name || "")}</textarea>`;
  const head = RV.src === "photo"
    ? `<div class="hero"><img src="${RV.objUrl}" alt="Ton plat">${demoTag()}</div>`
    : `<div class="quote">« ${esc(RV.text)} »</div>`;
  setSheet(`${head}${nameIn}
      <div class="lbl">Tu peux te servir au maximum</div>
      <div class="tot"><b id="pdG">–</b><span class="u">g</span>${RV.conf ? `<span class="conf ${RV.conf}">${CONF_TXT[RV.conf]}</span>` : ""}</div>
      <p class="note" id="pdSub"></p>
      ${RV.note ? `<p class="note">${esc(RV.note)}</p>` : ""}
      <div class="pd-ref" id="pdRef"></div>
      <div class="field pd-ins"><label for="pdK">Mon budget</label>
        <div class="unit"><input id="pdK" inputmode="numeric" autocomplete="off" value="${RV.budget > 0 ? RV.budget : ""}"><span>kcal</span></div></div>
      <details class="ings"><summary><span>Détail de ta portion <span class="muted">(${RV.items.length})</span></span><span class="chev" aria-hidden="true">›</span></summary>
        <div class="ing-list" id="pdList"></div></details>
      <p class="prep-help" style="margin-top:12px">⚖️ Pose ton assiette sur une balance de cuisine, fais la tare, puis sers-toi jusqu'à <b id="pdG2">–</b>.</p>
      <div class="lbl">Pas tout à fait ça ?</div>
      <div class="re"><input id="rvHint" placeholder="Précise : végétariennes, sans fromage…" value="${esc(RV.hint || "")}" maxlength="200" autocomplete="off"><button type="button" id="rvRe">Ré-analyser</button></div>`,
    `<div class="row"><button type="button" id="pdClose">Fermer</button><button type="button" class="primary" id="pdAdd">Ajouter au repas</button></div>`, true);
  updPred();
  fitName();
}
function updPred() {
  if (!$("pdG")) return;
  const P = predInfo(), b = RV.budget > 0 ? RV.budget : 0, none = P.dens < 1;
  const g = !none && b ? floor5((b * 100) / P.dens) : 0, k = (g * P.dens) / 100;
  RV.portion = g;
  $("pdG").textContent = none ? "∞" : g ? fmt(g) : "–";
  $("pdG2").textContent = g ? `${fmt(g)} g` : "–";
  $("pdSub").textContent = none ? "Ce plat n'a quasiment pas de calories : sers-toi comme tu veux."
    : g ? `= ${fmt(k)} kcal · ${fmt(P.dens)} kcal pour 100 g`
    : `Indique ton budget ci-dessous · ${fmt(P.dens)} kcal pour 100 g`;
  const what = RV.src === "photo" ? "Le plat entier" : "Ce que tu as décrit";
  let ref = "";
  if (g && P.totG > 0) {
    ref = P.totK <= b
      ? `✓ Tout tient dans ton budget : ${what.toLowerCase()} ≈ ${fmt(P.totG)} g = ${fmt(P.totK)} kcal, il te restera ${fmt(b - P.totK)} kcal.`
      : `${what} ≈ ${fmt(P.totG)} g = ${fmt(P.totK)} kcal : ta part en est ≈ ${fracTxt(g / P.totG)}.`;
    if (RV.conf === "basse") ref += `<br><b>Estimation incertaine :</b> garde une marge, vise plutôt ≈ ${fmt(floor5(g * 0.85))} g.`;
  }
  $("pdRef").innerHTML = ref;
  $("pdRef").style.display = ref ? "" : "none";
  const s = P.totG > 0 ? g / P.totG : 0;
  $("pdList").innerHTML = RV.items.map((it) => {
    const gi = it.g * s;
    return `<div class="ing-r"><div class="in">${esc(it.n)}<small>${fmt(it.k100)} kcal/100 g</small>${it.src ? `<small>${srcHtml(it)}</small>` : ""}</div>
      <b class="ik">${fmt(gi)}<small>g</small></b><b class="ik">${fmt((gi * it.k100) / 100)}<small>kcal</small></b></div>`;
  }).join("");
  $("pdAdd").disabled = !g;
  $("pdAdd").textContent = g ? `Ajouter ${fmt(g)} g` : "Ajouter au repas";
}
// ajoute la portion prédite au repas du jour (ingrédients mis à l'échelle)
async function predAdd() {
  const rv = RV, P = predInfo(), g = rv.portion;
  if (!(g > 0) || !(P.totG > 0)) return;
  const s = g / P.totG;
  const items = rv.items.map((it) => srcOf({ n: it.n, g: Math.round(it.g * s * 10) / 10, k100: it.k100 }, it)).filter((it) => it.g > 0);
  if (!items.length) return;
  $("pdAdd").disabled = true;
  const photo = rv.src === "photo" ? okPhoto(await rv.thumbP) : null;
  if (RV !== rv) return;
  closeSheet();
  addPlat({ type: "plat", n: (rv.name || "").trim() || "Plat", photo, items, at: Date.now() });
}

/* ================= RECETTES : des idées de plats pour mes calories (IA Groq + photos Wikimedia) ================= */
// L'IA propose les plats et leurs ingrédients crus ; l'app recalcule les kcal à partir des ingrédients et ajuste
// toutes les quantités dans la même proportion pour tomber sur le budget demandé.
// Photos : Wikimedia Commons (gratuit, sans clé) — une photo d'exemple du plat, trouvée avec les mots-clés de l'IA.
const RC = { ctrl: null, cur: null, fit: 0, tags: new Set(), err: null, timer: null, kcalTouched: false };
const RC_TAGS = ["Rapide", "Riche en protéines", "Végétarien", "Sans four", "Petit budget", "Poisson"];
const RC_LOAD = [[0, "Je cherche des idées de plats…"], [3, "J'écris les recettes…"], [7, "Je calcule les calories…"], [14, "Encore un instant…"], [30, "C'est plus long que d'habitude…"]];
const rcRound = (g) => (g >= 30 ? Math.round(g / 5) * 5 : g >= 5 ? Math.round(g) : Math.round(g * 2) / 2);
const protOf = (ing) => ing.reduce((s, it) => s + (Number(it.g) * (Number(it.p100) || 0)) / 100, 0);
// ingrédients mis à l'échelle pour viser `target` kcal (facteur borné : ni une miette, ni un festin)
function rcScale(r, target) {
  const raw = kcalSum(r.ing);
  const f = raw > 0 && target > 0 ? Math.min(3, Math.max(0.3, target / raw)) : 1;
  return r.ing.map((it) => ({ n: it.n, g: rcRound(Number(it.g) * f), k100: Number(it.k100), p100: Number(it.p100) || 0 }));
}
const rcFind = (id) => (S.rc.last ? S.rc.last.plats : []).concat(S.rc.saved).find((r) => r.id === id);
const isSaved = (r) => S.rc.saved.some((x) => x.id === r.id);

/* -- photos (Wikimedia Commons) -- */
const PIC_KEY = "suivi-calories-photos"; // mots-clés -> photo trouvée (à part : jamais exporté)
let picMem = null;
function pics() {
  if (!picMem) { try { picMem = JSON.parse(localStorage.getItem(PIC_KEY)) || {}; } catch (e) { picMem = {}; } }
  return picMem;
}
function savePics() {
  const k = Object.keys(picMem);
  if (k.length > 300) k.slice(0, k.length - 300).forEach((x) => delete picMem[x]);
  try { localStorage.setItem(PIC_KEY, JSON.stringify(picMem)); } catch (e) {}
}
// -> adresse de la photo, "" si rien trouvé, null si pas de réseau (on réessaiera plus tard)
async function wikiPic(q) {
  const u = "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=8"
    + "&prop=imageinfo&iiprop=url|mime&iiurlwidth=640&gsrsearch=" + encodeURIComponent("filetype:bitmap " + q);
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(u, { signal: ctl.signal });
    if (!r.ok) return null;
    const j = await r.json();
    const pages = Object.values((j && j.query && j.query.pages) || {}).sort((a, b) => a.index - b.index);
    // la photo dont le titre reprend le plus de mots-clés (à égalité : l'ordre de la recherche)
    const words = norm(q).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    let best = "", bestScore = 0;
    for (const p of pages) {
      const ii = p.imageinfo && p.imageinfo[0], title = norm(String(p.title || ""));
      if (!ii || !/^image\/(jpeg|png|webp)$/.test(ii.mime) || /logo|map|icon|diagram|drawing|label|menu|packag|sign|recipe card/.test(title)) continue;
      const url = String(ii.thumburl || "").split("?")[0];
      const score = words.filter((w) => title.includes(w)).length;
      if (okPic(url) && score > bestScore) { best = url; bestScore = score; }
    }
    return best;
  } catch (e) { return null; } finally { clearTimeout(t); }
}
async function findPic(r) {
  const w = String(r.img || "").split(" ").filter(Boolean);
  const qs = [r.img, w.length > 2 ? w.slice(0, 2).join(" ") : "", r.name].filter((q, i, a) => q && a.indexOf(q) === i);
  const mem = pics();
  for (const q of qs) {
    const key = norm(q);
    let url = mem[key];
    if (url === undefined) {
      url = await wikiPic(q);
      if (url === null) return undefined;
      mem[key] = url; savePics();
    }
    if (url) return url;
  }
  return "";
}
const picInner = (r) => `<span class="ph${r.pic === undefined ? " wait" : ""}" aria-hidden="true">${esc(r.emoji || "🍽️")}</span>${okPic(r.pic) ? `<img src="${esc(r.pic)}" alt="">` : ""}`;
function showPic(r) {
  document.querySelectorAll(`[data-pid="${r.id}"]`).forEach((el) => {
    const ph = el.querySelector(".ph"); if (ph) ph.classList.remove("wait");
    if (okPic(r.pic) && !el.querySelector("img")) el.insertAdjacentHTML("beforeend", `<img src="${esc(r.pic)}" alt="">`);
  });
}
const picBusy = new Set();
function loadPics(list) {
  for (const r of list) {
    if (r.pic !== undefined || picBusy.has(r.id)) continue;
    picBusy.add(r.id);
    findPic(r).then((url) => {
      picBusy.delete(r.id);
      if (url === undefined) return showPic({ ...r, pic: "" }); // hors ligne : l'emoji, on réessaiera
      // la même recette peut être à la fois dans la liste et dans « gardées »
      (S.rc.last ? S.rc.last.plats : []).concat(S.rc.saved).filter((x) => x.id === r.id).forEach((x) => (x.pic = url));
      r.pic = url; save(); showPic(r);
    });
  }
}
// photo qui ne charge pas : on laisse l'emoji
document.addEventListener("error", (ev) => { const t = ev.target; if (t && t.tagName === "IMG" && t.closest("[data-pid]")) t.remove(); }, true);

/* -- écran Recettes -- */
function renderRecettes() {
  const left = leftToday(), c = calc(cur);
  if (!RC.kcalTouched) $("rcKcal").value = left >= 150 ? left : c && c.goal >= 150 ? Math.round(c.goal / 10) * 10 : "";
  const v = num($("rcKcal").value);
  const chips = (left >= 150 ? [[left, `Il me reste ${fmt(left)}`]] : []).concat([600, 800, 1000, 1200].filter((x) => x !== left).map((x) => [x, fmt(x)]));
  $("rcBud").innerHTML = chips.map(([x, t]) => `<button type="button" data-rbud="${x}" class="${x === v ? "on" : ""}">${t}</button>`).join("");
  $("rcTags").innerHTML = RC_TAGS.map((t) => `<button type="button" data-tag="${esc(t)}" class="${RC.tags.has(t) ? "on" : ""}" aria-pressed="${RC.tags.has(t)}">${esc(t)}</button>`).join("");
  renderRcOut();
  renderRcSaved();
}
function rcCard(r) {
  const ing = rcScale(r, r.kcal);
  return `<button type="button" class="rcard" data-rc="${r.id}">
      <span class="rimg pics" data-pid="${r.id}">${picInner(r)}<span class="rk">${fmt(kcalSum(ing))} kcal</span></span>
      <span class="rbody"><b>${esc(r.name)}</b>${r.desc ? `<span class="rd">${esc(r.desc)}</span>` : ""}
        <span class="rmeta">${r.min ? `⏱ ${r.min} min · ` : ""}${fmt(protOf(ing))} g de protéines · ${ing.length} ingrédients</span></span>
    </button>`;
}
function renderRcOut() {
  const out = $("rcOut");
  clearInterval(RC.timer); RC.timer = null;
  if (RC.ctrl) {
    out.innerHTML = `<div class="card"><div class="load-t" id="rcLdT" aria-live="polite">${RC_LOAD[0][1]}</div>
        <div class="load-s"><span id="rcLdS">0 s</span> · en général 5 à 10 secondes</div><div class="prog"><i></i></div>
        <button type="button" id="rcCancel" style="width:100%;margin-top:14px">Annuler</button></div>
      <div class="rclist">${'<div class="rcard sk"><span class="rimg"></span><span class="rbody"><i></i><i></i><i style="width:60%"></i></span></div>'.repeat(2)}</div>`;
    const t0 = Date.now();
    RC.timer = setInterval(() => {
      const el = $("rcLdS"); if (!el) { clearInterval(RC.timer); return; }
      const sec = Math.floor((Date.now() - t0) / 1000);
      el.textContent = `${sec} s`;
      $("rcLdT").textContent = RC_LOAD.filter(([x]) => sec >= x).pop()[1];
    }, 500);
    return;
  }
  if (RC.err) {
    const e = RC.err, keyIssue = e.code ? SETTINGS_ERR.includes(e.code) : /clé|modèle/i.test(e.message || "");
    out.innerHTML = `<div class="card"><div class="status bad" style="margin-top:0">${esc(e.message || "Impossible de trouver des plats. Réessaie.")}</div>
      <button type="button" class="primary" id="${keyIssue ? "rcKey" : "rcRetry"}" style="margin-top:12px">${keyIssue ? "Vérifier mes réglages Groq" : "Réessayer"}</button></div>`;
    return;
  }
  if (!aiReady() && !S.rc.last) {
    out.innerHTML = `<div class="card nokey"><div class="big">👨‍🍳</div><p><b>Active les idées de recettes</b></p>
      <p class="muted small">L'IA (Groq) te propose des plats qui tiennent dans tes calories, avec la recette. Ajoute d'abord ta clé Groq dans le Profil : c'est gratuit et ça ne se fait qu'une fois.</p>
      <button type="button" class="primary" id="rcKey" style="margin-top:8px">Ajouter ma clé Groq</button></div>`;
    return;
  }
  const L = S.rc.last;
  if (!L) { out.innerHTML = ""; return; }
  out.innerHTML = `<h2 class="rc-h">${L.plats.length} idée${L.plats.length > 1 ? "s" : ""} pour ${fmt(L.kcal)} kcal${aiDemo() ? " · démo" : ""}</h2>
    ${L.wish ? `<p class="small muted rc-wish">« ${esc(L.wish)} »</p>` : ""}
    <div class="rclist">${L.plats.map(rcCard).join("")}</div>
    <button type="button" id="rcMore" class="rc-more">↻ Autres idées</button>
    <p class="credit">Photos d'exemple : Wikimedia Commons</p>`;
  loadPics(L.plats);
}
function renderRcSaved() {
  const list = S.rc.saved;
  $("rcSavedCard").style.display = list.length ? "" : "none";
  $("rcSaved").innerHTML = list.map((r) => `
    <button type="button" class="plat" data-rc="${r.id}" aria-label="${esc(r.name)}">
      <span class="pi pics" data-pid="${r.id}">${picInner(r)}</span>
      <span class="nm">${esc(r.name)}</span><span class="kc">${fmt(kcalSum(rcScale(r, r.kcal)))} kcal</span>
    </button>`).join("");
  loadPics(list);
}
async function rcAsk(more) {
  if (!aiReady()) { RC.err = null; renderRcOut(); return; }
  const kcal = Math.round(num($("rcKcal").value) || 0);
  if (!(kcal >= 150 && kcal <= 5000)) { toast("Indique tes calories (entre 150 et 5 000)"); $("rcKcal").focus(); return; }
  const wish = [...RC.tags, $("rcWish").value.trim()].filter(Boolean).join(", ");
  const L = S.rc.last;
  const avoid = more && L ? (L.seen || []).concat(L.plats.map((r) => r.name)).slice(-16) : [];
  if (RC.ctrl) RC.ctrl.abort();
  const ctrl = new AbortController();
  RC.ctrl = ctrl; RC.err = null;
  renderRcOut();
  $("rcOut").scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const res = await AI.suggestRecipes({ kcal, count: 4, wish, avoid, signal: ctrl.signal });
    if (RC.ctrl !== ctrl) return;
    const at = Date.now().toString(36);
    S.rc.last = { kcal, wish, seen: avoid, plats: res.plats.map((p, i) => ({ ...p, id: at + i, kcal })) };
    save();
  } catch (e) {
    if (RC.ctrl !== ctrl) return;
    if (!(e && e.name === "AbortError")) RC.err = e || new Error("Impossible de trouver des plats.");
  }
  RC.ctrl = null;
  renderRcOut();
}

/* -- fiche recette (feuille) -- */
function rcOpen(r) {
  RV = null;
  RC.cur = r;
  RC.fit = r.kcal;
  openSheet("Recette");
  rcShow();
}
function rcShow() {
  const r = RC.cur, left = leftToday();
  const chips = [[r.kcal, `${fmt(r.kcal)} (prévu)`]].concat(left >= 150 && left !== r.kcal ? [[left, `Il me reste ${fmt(left)}`]] : []);
  setSheet(`<div class="hero rhero pics" data-pid="${r.id}">${picInner(r)}</div>
      <div class="rtitle">${esc(r.name)}</div>
      ${r.desc ? `<p class="note">${esc(r.desc)}</p>` : ""}
      <div class="tot" style="margin-top:12px"><b id="rcK">–</b><span class="u">kcal</span>${r.min ? `<span class="conf rtime">⏱ ${r.min} min</span>` : ""}</div>
      <p class="note" id="rcP"></p>
      <div class="field pd-ins"><label for="rcFit">Ajuster les quantités pour</label>
        <div class="unit"><input id="rcFit" inputmode="numeric" autocomplete="off" value="${r.kcal}" aria-label="Calories voulues"><span>kcal</span></div>
        <div class="chips">${chips.map(([v, t]) => `<button type="button" data-rfit="${v}">${t}</button>`).join("")}</div></div>
      <div class="lbl">Ingrédients pour 1 personne <span class="h2sub">· pesés crus</span></div>
      <div class="rc-ings" id="rcIngs"></div>
      <div class="lbl">Préparation</div>
      <ol class="rsteps">${r.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      ${okPic(r.pic) ? `<p class="prep-help">Photo d'exemple (Wikimedia Commons) : ton assiette peut être un peu différente.</p>` : ""}`,
    `<div class="row"><button type="button" id="rcSave">${isSaved(r) ? "★ Gardée" : "☆ Garder"}</button><button type="button" class="primary" id="rcAdd">J'ai mangé ça</button></div>`);
  loadPics([r]);
  rcUpd();
}
function rcUpd() {
  if (!$("rcIngs")) return;
  const ing = rcScale(RC.cur, RC.fit > 0 ? RC.fit : RC.cur.kcal), k = kcalSum(ing);
  $("rcIngs").innerHTML = ing.map((it) => `<div class="ing-r"><div class="in">${esc(it.n)}<small>${fmt(it.k100)} kcal/100 g</small></div>
      <b class="ik">${fmt1(it.g)}<small>g</small></b><b class="ik">${fmt(kcalOf(it))}<small>kcal</small></b></div>`).join("");
  $("rcK").textContent = fmt(k);
  const c = calc(cur), left = c ? c.goal - c.eaten : null;
  let t = `${fmt(protOf(ing))} g de protéines`;
  if (left != null) t += left <= 0 ? " · ton objectif du jour est déjà atteint" : k <= left ? ` · il te restera ${fmt(left - k)} kcal aujourd'hui` : ` · ${fmt(k - left)} kcal de plus que ce qu'il te reste aujourd'hui`;
  $("rcP").textContent = t;
  document.querySelectorAll("[data-rfit]").forEach((b) => b.classList.toggle("on", +b.dataset.rfit === RC.fit));
}
// la photo de la recette devient la miniature du plat (si elle se télécharge vite)
async function picThumb(url) {
  if (!okPic(url) || !aiOk()) return null;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    return r.ok ? okPhoto(await AI.makeThumb(await r.blob(), 160)) : null;
  } catch (e) { return null; } finally { clearTimeout(t); }
}
async function rcAdd() {
  const r = RC.cur; if (!r) return;
  const items = rcScale(r, RC.fit > 0 ? RC.fit : r.kcal).map((it) => ({ n: it.n, g: it.g, k100: it.k100 })).filter((it) => it.g > 0);
  if (!items.length) return;
  $("rcAdd").disabled = true;
  const photo = await picThumb(r.pic);
  if (RC.cur !== r) return;
  closeSheet();
  go("jour");
  addPlat({ type: "plat", n: r.name, photo, items, at: Date.now() });
}
function rcToggleSave() {
  const r = RC.cur; if (!r) return;
  const i = S.rc.saved.findIndex((x) => x.id === r.id);
  if (i >= 0) S.rc.saved.splice(i, 1);
  else { S.rc.saved.unshift(JSON.parse(JSON.stringify(r))); S.rc.saved.length = Math.min(S.rc.saved.length, 30); }
  save();
  $("rcSave").textContent = i >= 0 ? "☆ Garder" : "★ Gardée";
  toast(i >= 0 ? "Recette retirée de tes recettes gardées" : "Recette gardée");
  renderRcSaved();
}

$("v-recettes").addEventListener("click", (ev) => {
  const card = ev.target.closest("[data-rc]");
  if (card) { const r = rcFind(card.dataset.rc); if (r) rcOpen(r); return; }
  const b = ev.target.closest("button"); if (!b) return;
  if (b.dataset.rbud) { $("rcKcal").value = b.dataset.rbud; RC.kcalTouched = true; renderRecettes(); return; }
  if (b.dataset.tag) {
    const t = b.dataset.tag;
    if (RC.tags.has(t)) RC.tags.delete(t); else RC.tags.add(t);
    b.classList.toggle("on", RC.tags.has(t)); b.setAttribute("aria-pressed", RC.tags.has(t));
    return;
  }
  switch (b.id) {
    case "rcGo": case "rcRetry": rcAsk(false); break;
    case "rcMore": rcAsk(true); break;
    case "rcCancel": { const c = RC.ctrl; RC.ctrl = null; if (c) c.abort(); renderRcOut(); break; }
    case "rcKey": goAiSettings(); break;
  }
});
$("rcKcal").addEventListener("input", () => {
  RC.kcalTouched = true;
  const v = num($("rcKcal").value);
  $("rcBud").querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.rbud === v));
});
["rcKcal", "rcWish"].forEach((id) => $(id).addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ev.target.blur(); rcAsk(false); } }));
$("sheet").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b || !RC.cur || !$("rcIngs")) return;
  if (b.dataset.rfit) { RC.fit = +b.dataset.rfit; $("rcFit").value = RC.fit; rcUpd(); return; }
  if (b.id === "rcAdd") rcAdd();
  else if (b.id === "rcSave") rcToggleSave();
});
$("sheet").addEventListener("input", (ev) => {
  if (ev.target.id !== "rcFit" || !RC.cur) return;
  const v = num(ev.target.value);
  RC.fit = v >= 50 && v <= 6000 ? Math.round(v) : 0;
  rcUpd();
});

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
  if (b.dataset.bud) { RV.budget = +b.dataset.bud; $("pdBudget").value = RV.budget; updPredGo(); return; }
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
    case "erBack": showResult(); break;
    case "pdGo": predGo(); break;
    case "pdAdd": predAdd(); break;
    case "pdClose": closeSheet(); break;
    case "pdEdit": showPrep(); break;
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
  else if (t.id === "pdText") {
    RV.text = t.value;
    const m = BUDGET_RE.exec(t.value), v = m ? num(m[1].replace(/[\s.]/g, "")) : null;
    if (v >= 50 && v <= 10000) { RV.budget = Math.round(v); $("pdBudget").value = RV.budget; }
    updPredGo();
  }
  else if (t.id === "pdBudget") { RV.budget = num(t.value); updPredGo(); }
  else if (t.id === "pdK") { RV.budget = num(t.value); updPred(); }
  else if (t.dataset.gi != null) {
    const v = num(t.value), it = RV.items[+t.dataset.gi];
    if (it) { it.g = v != null && v >= 0 ? v / RV.factor : 0; updRvTotal(); }
  }
});
$("sheet").addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter") return;
  if (ev.target.id === "rvHint") { ev.preventDefault(); analyse(ev.target.value.trim()); }
  else if (ev.target.id === "pdBudget") { ev.preventDefault(); predGo(); }
  else if (ev.target.id === "rvName" || ev.target.id === "pdK" || ev.target.id === "rcFit" || ev.target.dataset.gi != null) { ev.preventDefault(); ev.target.blur(); }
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
  renderWeight(data);
  renderBodyMonth();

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
window.addEventListener("resize", () => { if ($("v-mois").classList.contains("on")) { const d = monthData(curMonth); renderChart(d); renderWeight(d); } });

/* ---- poids du mois : pesées (points) + tendance lissée (ligne) ---- */
function renderWeight(data) {
  const ym = curMonth;
  const end = ym === today().slice(0, 7) ? today() : `${ym}-${String(dim(ym)).padStart(2, "0")}`;
  const tEnd = trendAt(end), rate = weightRate(end), rb = realBurn();
  $("wTrend").textContent = tEnd != null ? `${fmt1(tEnd)} kg` : "–";
  $("wRate").textContent = rate ? `${rate.perWeek <= 0 ? "−" : "+"}${fmt1(Math.abs(rate.perWeek))} kg/sem` : "pas assez de pesées";
  $("wBurnRow").style.display = ym === today().slice(0, 7) && rb && rb.ok ? "" : "none";
  if (rb && rb.ok) $("wBurn").textContent = `≈ ${fmt(rb.tdee)} kcal/j`;

  const tr = weightTrend();
  const pts = data.map((x, idx) => ({ idx, k: x.k, w: x.d && x.d.weight ? x.d.weight : null, t: tr[x.k] != null ? tr[x.k] : null }));
  const has = pts.filter((p) => p.w != null);
  const svg = $("wSvg");
  $("wEmpty").style.display = has.length ? "none" : "";
  svg.style.display = $("wLegend").style.display = has.length ? "" : "none";
  svg._pts = has.length ? pts : null;
  if (!has.length) return;

  const W = svg.clientWidth || 340, H = 170, padL = 34, padR = 34, padB = 18, padT = 10;
  const plotW = W - padL - padR, plotH = H - padB - padT;
  const vals = has.flatMap((p) => [p.w, p.t]).filter((v) => v != null);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const mid = (lo + hi) / 2, half = Math.max(1, (hi - lo) / 2 + 0.3); // au moins 2 kg d'amplitude
  lo = mid - half; hi = mid + half;
  const yy = (v) => padT + plotH - ((v - lo) / (hi - lo)) * plotH;
  const slot = plotW / data.length, xx = (i) => padL + (i + 0.5) * slot;
  let s = "";
  const step = hi - lo > 6 ? 2 : hi - lo > 3 ? 1 : 0.5;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    s += `<line x1="${padL}" x2="${W - padR}" y1="${yy(v)}" y2="${yy(v)}" stroke="var(--line)" stroke-width="1"/>`;
    s += `<text x="${padL - 5}" y="${yy(v) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${fmt1(v)}</text>`;
  }
  data.forEach((x, i) => { if (x.i === 1 || x.i % 5 === 0) s += `<text x="${xx(i)}" y="${H - 4}" text-anchor="middle" font-size="10" fill="var(--muted)">${x.i}</text>`; });
  s += `<line id="wCross" x1="0" x2="0" y1="${padT}" y2="${padT + plotH}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 3" style="display:none"/>`;
  // tendance : ligne 2 px ; pesées : points 8 px entourés de la couleur de la carte
  const tp = pts.filter((p) => p.t != null);
  if (tp.length > 1) s += `<path d="${tp.map((p, i) => `${i ? "L" : "M"}${xx(p.idx).toFixed(1)},${yy(p.t).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  for (const p of has) s += `<circle cx="${xx(p.idx)}" cy="${yy(p.w)}" r="4" fill="var(--muted)" stroke="var(--card)" stroke-width="2"/>`;
  const last = tp[tp.length - 1];
  if (last) s += `<text class="wlbl" x="${xx(last.idx) + 7}" y="${yy(last.t) + 4}">${fmt1(last.t)}</text>`;
  s += `<rect class="whit" x="${padL}" y="0" width="${plotW}" height="${H - padB}" fill="transparent"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = s;
  Object.assign(svg, { _slot: slot, _padL: padL, _xx: xx });
}
function weightTip(ev) {
  const svg = $("wSvg"), tip = $("wTip"), cross = $("wCross");
  if (!svg._pts || !cross) return;
  const r = svg.getBoundingClientRect();
  const x = ((ev.clientX - r.left) / r.width) * (svg.viewBox.baseVal.width || r.width);
  const i = Math.max(0, Math.min(svg._pts.length - 1, Math.floor((x - svg._padL) / svg._slot)));
  // point le plus proche qui a une pesée ou une tendance
  let p = null;
  for (let d = 0; d < svg._pts.length && !p; d++) p = [svg._pts[i - d], svg._pts[i + d]].find((q) => q && (q.w != null || q.t != null)) || null;
  if (!p) return;
  cross.setAttribute("x1", svg._xx(p.idx)); cross.setAttribute("x2", svg._xx(p.idx)); cross.style.display = "";
  const dl = parseIso(p.k).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  tip.innerHTML = `<b>${dl}</b>${p.w != null ? `<br>pesée ${fmt1(p.w)} kg` : ""}${p.t != null ? `<br>tendance ${fmt1(p.t)} kg` : ""}`;
  tip.style.left = Math.min(r.width - 60, Math.max(60, (svg._xx(p.idx) / (svg.viewBox.baseVal.width || r.width)) * r.width)) + "px";
  tip.style.top = "40px";
  tip.style.display = "block";
}
$("wSvg").addEventListener("pointermove", weightTip);
$("wSvg").addEventListener("pointerdown", weightTip);
$("wSvg").addEventListener("pointerleave", () => { $("wTip").style.display = "none"; const c = $("wCross"); if (c) c.style.display = "none"; });

/* ---- corps : dernières mesures du dimanche (taille, masse grasse, muscle) ---- */
function renderBodyMonth() {
  const ms = Object.keys(S.days).sort().filter((k) => { const d = S.days[k]; return d.waist != null || d.fat != null || d.muscle != null; });
  $("bCard").style.display = ms.length ? "" : "none";
  if (!ms.length) return;
  const first = (f) => ms.find((k) => S.days[k][f] != null), lastK = (f) => [...ms].reverse().find((k) => S.days[k][f] != null);
  const wAt = (k) => S.days[k].weight || trendAt(k) || (S.profile && S.profile.weight);
  const fatKg = (k) => (S.days[k].fat * wAt(k)) / 100;
  const short = (k) => parseIso(k).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  const delta = (a, b, unit, dec) => {
    const v = b - a;
    return `${v <= 0 ? "−" : "+"}${dec ? fmt1(Math.abs(v)) : fmt(Math.abs(v))} ${unit}`;
  };
  const tiles = [];
  const tile = (f, label, unit, val, dec = true) => {
    const a = first(f), b = lastK(f);
    if (!b) return;
    const ch = a !== b ? `<em>${delta(val(a), val(b), unit, dec)} depuis le ${short(a)}</em>` : `<em>le ${short(b)}</em>`;
    tiles.push(`<div class="tile"><b>${fmt1(val(b))} ${unit}</b><span>${label}</span>${ch}</div>`);
  };
  tile("waist", "tour de taille", "cm", (k) => S.days[k].waist);
  tile("fat", "masse grasse", "%", (k) => S.days[k].fat);
  if (first("fat")) tile("fat", "de graisse (kg)", "kg", fatKg);
  tile("muscle", "masse musculaire", "kg", (k) => S.days[k].muscle);
  $("bTiles").innerHTML = tiles.join("");
  $("bList").innerHTML = ms.slice(-8).reverse().map((k) => {
    const d = S.days[k], bits = [];
    if (d.waist != null) bits.push(`${fmt1(d.waist)} cm`);
    if (d.fat != null) bits.push(`${fmt1(d.fat)} % gras`);
    if (d.muscle != null) bits.push(`${fmt1(d.muscle)} kg muscle`);
    return `<div class="it"><div class="n"><div>${parseIso(k).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })}</div></div><div class="v small">${bits.join(" · ")}</div></div>`;
  }).join("");
}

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
  renderCalc(); renderBurn(); renderAi(); renderStore();
}
/* ---- Profil : ma vraie dépense (recalage sur les pesées + repas notés) ---- */
function renderBurn() {
  const el = $("burnBody");
  if (!S.profile) { $("burnCard").style.display = "none"; return; }
  $("burnCard").style.display = "";
  const r = realBurn(), c = S.profile.calib;
  const intro = `<p class="small muted" style="margin:0 0 10px">L'app compare ce que tu manges à l'évolution réelle de ton poids pour mesurer ce que ton corps brûle vraiment, puis ajuste ta limite. Plus tu te pèses chaque matin et notes tous tes repas, plus c'est juste.</p>`;
  let body = "";
  if (!r.ok) {
    const line = (lab, v, n) => `<div class="kv"><span class="muted">${lab}</span><b style="color:${v >= n ? "var(--accent)" : "inherit"}">${Math.min(v, n)} / ${n}</b></div>`;
    body = `${line("Pesées (4 dernières semaines)", r.nW, CAL.minW)}${line("Jours suivis entre la 1re et la dernière pesée", r.span, CAL.minSpan)}${line("Repas notés sur ces jours", r.nL, CAL.minLog)}
      <p class="small muted">${r.span >= CAL.minSpan && r.cover < CAL.minCover ? `Trop de jours sans repas noté (${Math.round(r.cover * 100)} %, il en faut ${CAL.minCover * 100} %). ` : ""}La mesure devient vraiment fiable après environ 3 semaines de pesées quotidiennes.</p>`;
  } else {
    const shaky = r.err > CAL.maxErr;
    body = `<div class="kv"><span class="muted">Dépense mesurée</span><b>≈ ${fmt(r.tdee)} kcal/j</b></div>
      <div class="kv"><span class="muted">Précision</span><b>± ${fmt(r.err)} kcal</b></div>
      <div class="kv"><span class="muted">Selon la formule</span><b>${fmt(r.pred)} kcal/j</b></div>
      <div class="kv"><span class="muted">Mangé en moyenne</span><b>${fmt(r.avgIn)} kcal/j</b></div>
      <div class="kv"><span class="muted">Poids (pente sur ${r.span} j)</span><b>${r.perWeek <= 0 ? "−" : "+"}${fmt1(Math.abs(r.perWeek))} kg/sem</b></div>
      <p class="small muted">Basé sur ${r.nW} pesées et ${r.nL} repas notés du ${parseIso(r.from).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} au ${parseIso(r.to).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}.</p>
      ${Math.abs(r.rawOff) > CAL.maxOff ? `<div class="status warn">Écart très grand avec la formule (${r.rawOff > 0 ? "+" : "−"}${fmt(Math.abs(r.rawOff))} kcal) : vérifie que tu notes bien tout (boissons, huile, grignotages). Le recalage est limité à ± ${CAL.maxOff} kcal.</div>` : ""}
      ${shaky ? `<div class="status warn">Encore trop incertain pour ajuster ta limite : continue de te peser chaque matin.</div>` : ""}
      ${!shaky && Math.abs(r.off - curCalibOff()) >= 30 ? `<button class="primary" id="bnApply" style="margin-top:10px">Ajuster ma limite (${r.off - curCalibOff() > 0 ? "+" : "−"}${fmt(Math.abs(r.off - curCalibOff()))} kcal/j)</button>` : ""}`;
  }
  const calTxt = c ? `<div class="status ok" style="margin-top:10px">Limite recalée de ${c.off > 0 ? "+" : "−"}${fmt(Math.abs(c.off))} kcal/j depuis le ${parseIso(c.from).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}.</div>
      <button class="ghost" id="bnReset" style="width:100%">Revenir à la formule</button>` : "";
  el.innerHTML = intro + body + calTxt;
}
$("burnBody").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  if (b.id === "bnApply") { const r = realBurn(); if (r && r.ok) applyCalib(r); renderProfile(); }
  else if (b.id === "bnReset") { if (!confirm("Revenir à la limite calculée par la formule ?")) return; delete S.profile.calib; save(); renderProfile(); toast("Recalage retiré"); }
});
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
  if (old && old.calib) S.profile.calib = old.calib; // garder le recalage sur la vraie dépense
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
