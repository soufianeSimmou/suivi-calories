"use strict";

/* ---------- stockage ---------- */
// version affichée en bas du Profil : la même que VERSION dans sw.js
const APP_VERSION = "v22";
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
  const out = { profile: null, days: {}, custom: [], alias: {}, ...d };
  if (!out.days || typeof out.days !== "object" || Array.isArray(out.days)) out.days = {};
  if (!Array.isArray(out.custom)) out.custom = [];
  // recettes : la dernière liste proposée + les recettes gardées
  const rc = out.rc && typeof out.rc === "object" ? out.rc : {};
  const okList = (l) => (Array.isArray(l) ? l.filter(okRecipe) : []);
  out.rc = { saved: okList(rc.saved), last: rc.last && typeof rc.last === "object" && okList(rc.last.plats).length ? { ...rc.last, plats: okList(rc.last.plats) } : null };
  // horaires des repas : nombre de repas par jour choisi
  const sc = out.sched && typeof out.sched === "object" ? out.sched : {};
  out.sched = { n: Number.isInteger(sc.n) && sc.n >= 1 && sc.n <= 6 ? sc.n : 3 };
  const okHm = (x) => typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
  for (const k of Object.keys(out.days)) {
    const v = out.days[k];
    if (!v || typeof v !== "object") { delete out.days[k]; continue; }
    // nuit précédente : heure d'endormissement + heure de réveil
    if (v.sleep && !(typeof v.sleep === "object" && okHm(v.sleep.bed) && okHm(v.sleep.wake))) delete v.sleep;
    v.foods = (Array.isArray(v.foods) ? v.foods : []).filter((e) => e && typeof e === "object");
    for (const e of v.foods) {
      if (e.nu && !okNu(e.nu)) delete e.nu;
      if (!isPlat(e)) continue;
      e.items = (Array.isArray(e.items) ? e.items : []).filter((it) => it && typeof it === "object");
      for (const it of e.items) if (it.nu && !okNu(it.nu)) delete it.nu;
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
  if (typeof rpBientot === "function") rpBientot(); // rappels.js : la suite des rappels a pu changer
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
// base = tes aliments (perso, produits scannés) + foods.js. f : { n, k (kcal/100 g), p (portion g), pl, more [[g, nom]], tags, brand, src, ean }
let foodsCache = null, foodsKey = "";
function allFoods() {
  const key = JSON.stringify(S.custom);
  if (foodsCache && key === foodsKey) return foodsCache;
  const custom = S.custom.map((f) => ({ n: f.n, k: f.k, p: f.p || 0, pl: f.pl || "1 portion", more: f.more || [], tags: f.brand || "", brand: f.brand || "", src: f.src || "", ean: f.ean || "", nu: okNu(f.nu), custom: true }));
  const names = new Set(custom.map((f) => norm(f.n)));
  const base = FOODS.filter((f) => !names.has(norm(f[0]))).map((f) => ({ n: f[0], k: f[1], p: f[2] || 0, pl: f[3] || "", more: f[4] || [], tags: f[5] || "", nu: NUTRI[f[0]] || null }));
  foodsKey = key;
  return (foodsCache = custom.concat(base));
}
// mots d'un nom, sans accents ni pluriel (« frites » = « frite », « mcdonald's » = « mcdonald s »)
const toks = (s) => norm(String(s || "")).split(/[^a-z0-9&]+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/[sx]$/, "") : w));
function searchFoods(q, limit = 30) {
  const ws = toks(q);
  if (!ws.length) return [];
  return allFoods()
    .map((f) => {
      const nt = toks(f.n), tt = toks(f.tags);
      let score = 0;
      for (const w of ws) {
        if (nt.some((x) => x.startsWith(w))) continue;
        if (nt.some((x) => x.includes(w))) { score += 1; continue; }
        if (tt.some((x) => x.startsWith(w))) { score += 1.5; continue; }
        return null;
      }
      if (!nt.length || !nt[0].startsWith(ws[0])) score += 1;
      return { f, score: score - (f.custom ? 0.5 : 0) + nt.length * 0.03 };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score || a.f.n.localeCompare(b.f.n))
    .slice(0, limit)
    .map((x) => x.f);
}

/* ---- produits de marque : Open Food Facts (en ligne, avec cache) ---- */
// produit OFF -> aliment de l'app (portion = celle de l'étiquette, sinon le paquet s'il est individuel)
function offFood(x) {
  const n = (x.brand && !norm(x.n).includes(norm(x.brand)) ? `${x.n} · ${x.brand}` : x.n).slice(0, 60);
  // pas de portion indiquée : le paquet seulement s'il est individuel (barre, canette, pot de yaourt)
  let p = x.serving || (x.pack && x.pack <= 250 ? x.pack : 0), pl = x.serving ? "1 portion" : "le paquet", more = [];
  if (!x.serving) {
    // portions de l'aliment équivalent de la base (Nutella -> 1 c. à soupe = 15 g)
    const m = baseMatch(x.n), f = m && allFoods().find((y) => y.n === m.n);
    if (f && f.p && !(p && p <= 250)) { p = f.p; pl = f.pl; more = (f.more || []).slice(0, 2); }
  }
  if (x.pack && x.pack !== p && x.pack <= 1500) more.push([x.pack, "le paquet entier"]);
  return { n, k: x.k, p, pl, more, brand: x.brand || "", ean: x.ean || "", src: "off", nu: okNu(x.nu) };
}
const offCache = new Map();
let offTimer = 0, offCtl = null;
// renvoie les produits trouvés (tableau), "loading" (réponse à venir : onMore() sera appelé) ou null (pas de recherche)
function offSuggest(q, onMore) {
  clearTimeout(offTimer);
  if (offCtl) { offCtl.abort(); offCtl = null; }
  const key = norm(q).trim();
  if (offCache.has(key)) return offCache.get(key);
  if (!aiOk() || typeof AI.offSearch !== "function" || key.replace(/[^a-z0-9]/g, "").length < 3 || navigator.onLine === false) return null;
  offTimer = setTimeout(async () => {
    const ctl = (offCtl = new AbortController());
    let r = [];
    try { r = await AI.offSearch(q, ctl.signal); } catch (e) { if (ctl.signal.aborted) return; }
    if (offCtl !== ctl) return;
    offCtl = null;
    offCache.set(key, r.map(offFood));
    if (offCache.size > 60) offCache.delete(offCache.keys().next().value);
    onMore(key);
  }, 450);
  return "loading";
}
// recherche combinée : base locale d'abord, puis produits de marque
function findFoods(q, n, onMore) {
  const local = searchFoods(q, n);
  const off = offSuggest(q, onMore);
  const seen = new Set(local.map((f) => norm(f.n)));
  return { local, off: Array.isArray(off) ? off.filter((f) => !seen.has(norm(f.n))).slice(0, 8) : [], loading: off === "loading" };
}
// lignes de suggestions (attr = data-attribut de la ligne) ; renvoie le html et la liste complète (index = data-attr)
function suggHtml(r, attr, title) {
  const row = (f, i) => `<div data-${attr}="${i}" role="button"><p class="sn">${esc(f.n)}${f.p ? `<small>${esc(f.pl)} = ${fmt(f.p)} g</small>` : f.src === "off" ? `<small>Produit de marque</small>` : ""}</p><span>${fmt(f.k)} kcal/100 g</span></div>`;
  let h = title && r.local.length ? `<div class="sh">${title}</div>` : "";
  h += r.local.map(row).join("");
  if (r.off.length) h += `<div class="sh">Produits de marque · Open Food Facts</div>` + r.off.map((f, j) => row(f, r.local.length + j)).join("");
  else if (r.loading) h += `<div class="sh ld">Recherche des produits de marque…</div>`;
  return { h, all: r.local.concat(r.off) };
}
// produit de marque choisi : gardé dans « tes aliments » (retrouvé ensuite hors ligne, en tête de recherche)
function keepFood(f) {
  if (!f || f.src !== "off" || S.custom.some((x) => norm(x.n) === norm(f.n))) return;
  S.custom.push(withNu({ n: f.n, k: f.k, p: f.p || 0, pl: f.pl || "1 portion", more: f.more || [], brand: f.brand || "", ean: f.ean || "", src: "off" }, f.nu));
}

/* ---- l'IA a nommé un aliment : on prend la valeur de la base quand c'est le même ---- */
const BASE_STOP = new Set(["avec", "aux", "les", "des", "pour", "sans", "de", "du", "la", "le", "et", "au", "en", "a", "un", "une"]);
const keyToks = (s) => toks(String(s).replace(/\([^)]*\)/g, " ")).filter((w) => !BASE_STOP.has(w));
function baseMatch(n) {
  const k = norm(n).trim();
  const al = S.alias && S.alias[k];
  if (al && Number.isFinite(al.k)) return { n: al.n, k: al.k, nu: okNu(al.nu), how: "memo" };
  const nt = toks(n), main = keyToks(n);
  if (!main.length) return null;
  let best = null;
  for (const f of allFoods()) {
    if (norm(f.n) === k) return { n: f.n, k: f.k, how: "base" };
    const fm = f._km || (f._km = keyToks(f.n)), ft = f._ft || (f._ft = toks(f.n));
    // mêmes mots principaux des deux côtés (« Pizza reine » = « Pizza reine (jambon, champignons) »)
    if (fm.length && fm.every((w) => nt.includes(w)) && main.every((w) => ft.includes(w)) && (!best || fm.length > best.l)) best = { n: f.n, k: f.k, l: fm.length };
  }
  return best ? { n: best.n, k: best.k, how: "base" } : null;
}
function alignBase(items, memoOnly) {
  for (const it of items) {
    if (it.src === "etiquette" || it.src === "off") continue;
    const m = baseMatch(it.n);
    if (!m || ((it.src === "web" || memoOnly) && m.how !== "memo")) continue;
    it.k100 = m.k; it.src = m.how;
    delete it.nu; withNu(it, m.nu); // nutriments : ceux de l'aliment de la base (retrouvés par son nom)
    if (m.how === "memo") it.n = m.n.slice(0, 60);
    else if (norm(m.n) !== norm(it.n)) it.ref = m.n.slice(0, 60);
  }
  return items;
}
function recentFoods(max = 8) {
  const seen = new Set(), out = [];
  const keys = Object.keys(S.days).sort().reverse();
  for (const k of keys) {
    for (const e of [...S.days[k].foods].reverse()) {
      if (isPlat(e) || e.kc) continue; // les plats sont dans « Mes plats » ; les kcal directes n'ont pas de densité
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

/* ---- report des écarts sur les jours suivants du mois, dans les DEUX sens ----
   Trop mangé : ce qui dépasse la limite est retiré des jours suivants.
     Ex. limite 1 700, mangé 2 500 le 2 d'un mois de 30 jours : 800 kcal ÷ 28 jours = −29 kcal/jour du 3 au 30.
   Pas assez mangé : ce qui manque pour atteindre l'objectif est rendu aux jours suivants (journée terminée seulement,
     au plus UNDER_MAX kcal par jour : au-delà, c'est sûrement un repas oublié de noter).
   Jamais sous le plancher santé (1 500 kcal homme / 1 200 femme), jamais plus de RAISE_MAX kcal ajoutées sur un jour.
   Un jour sans rien de noté ne compte pas. */
const UNDER_MAX = 700, RAISE_MAX = 500;
const carryOn = () => !!S.profile && S.profile.carry !== false;
const floorKcal = () => (S.profile.sex === "h" ? 1500 : 1200);
// adj > 0 : limite baissée (rattrapage) ; adj < 0 : limite remontée (calories rendues)
const cutLimit = (limit0, adj) => (adj >= 0 ? Math.max(Math.min(limit0, floorKcal()), limit0 - adj) : limit0 + Math.min(-adj, RAISE_MAX));
const dim = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
// limite + objectif d'un jour une fois le report appliqué
function withCarry(r, want) {
  const limit = cutLimit(r.limit, want);
  const cut = r.limit - limit; // report appliqué : > 0 baissé, < 0 remonté
  const base = S.profile.goal || r.baseLimit;
  const goal = Math.min(cut > 0 ? (S.profile.goal || r.baseLimit - cut) : base - cut, limit);
  return { limit, goal, cut };
}
function monthCarry(ym) {
  const t = today(), ck = ym + "|" + t; // un jour qui se termine change le report : clé liée à la date du jour
  if (carryCache[ck]) return carryCache[ck];
  const n = dim(ym), adj = {}, events = [];
  let perDay = 0;
  for (let i = 1; i <= n; i++) {
    const k = `${ym}-${String(i).padStart(2, "0")}`;
    adj[k] = perDay;
    const d = S.days[k];
    if (!d || !d.foods.length) continue;
    const r = rawCalc(k), w = withCarry(r, perDay);
    let ex = r.eaten - w.limit; // > 0 : trop mangé
    if (ex <= 0) {
      if (k >= t) continue; // journée en cours : on peut encore manger
      ex = -Math.min(UNDER_MAX, Math.max(0, w.goal - r.eaten)); // < 0 : pas assez mangé
      if (ex > -1) continue;
    }
    events.push({ k, ex, days: n - i });
    if (i < n) perDay += ex / (n - i); // le dernier jour du mois ne peut plus être réparti
  }
  return (carryCache[ck] = { adj, events });
}
function calc(k) {
  const r = rawCalc(k);
  if (!r) return null;
  const want = carryOn() ? monthCarry(k.slice(0, 7)).adj[k] || 0 : 0; // report demandé ce jour-là
  return { ...r, ...withCarry(r, want), want };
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
  for (const p of weighIns()) {
    const k = p.k, w = dryWeight(p);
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
  const pts = weighIns().filter((p) => p.k >= from && p.k <= endK).map((p) => ({ x: dayNum(p.k), y: dryWeight(p) }));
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
  const reg = linReg(ws.map((p) => ({ x: dayNum(p.k), y: dryWeight(p) })));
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
  if (k === t) return `<small>${long}</small>Aujourd'hui`;
  if (k === addDays(t, -1)) return `<small>${long}</small>Hier`;
  const sh = parseIso(k).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  return `<small>${parseIso(k).getFullYear()}</small>${sh.charAt(0).toUpperCase() + sh.slice(1)}`;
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
  let cls = "ok", color = "url(#rgOk)", msg;
  const restM = dim(cur.slice(0, 7)) - +cur.slice(8);
  if (c.eaten === 0) msg = `Rien de noté pour l'instant. Tu peux manger jusqu'à ${fmt(target)} kcal.`;
  else if (c.eaten <= target && cur < today() && carryOn() && remaining >= 1 && restM > 0) {
    const giv = Math.min(UNDER_MAX, remaining);
    msg = `Pas assez mangé : ${fmt(remaining)} kcal sous l'objectif. ${fmt(giv)} kcal sont rendues sur les ${restM} jour${restM > 1 ? "s" : ""} suivant${restM > 1 ? "s" : ""} du mois (+${fmt(giv / restM)} kcal/jour).`;
  }
  else if (c.eaten <= target) msg = `✓ Dans l'objectif. Il te reste ${fmt(remaining)} kcal.`;
  else if (c.eaten <= c.limit) { cls = "warn"; color = "url(#rgWarn)"; msg = `⚠ Objectif dépassé de ${fmt(c.eaten - target)} kcal, mais encore sous la limite (${fmt(c.limit - c.eaten)} kcal de marge).`; }
  else {
    cls = "bad"; color = "url(#rgBad)"; msg = `✕ Limite dépassée de ${fmt(c.eaten - c.limit)} kcal.`;
    const rest = restM;
    if (carryOn() && rest > 0) msg += ` Ce sera rattrapé : −${fmt((c.eaten - c.limit) / rest)} kcal par jour sur les ${rest} jour${rest > 1 ? "s" : ""} restant${rest > 1 ? "s" : ""} du mois.`;
  }

  const arc = $("ringArc");
  arc.setAttribute("stroke", color);
  arc.style.filter = `drop-shadow(0 0 6px ${cls === "ok" ? "rgba(48,209,88,.3)" : cls === "warn" ? "rgba(255,159,10,.35)" : "rgba(255,45,85,.35)"})`;
  arc.setAttribute("stroke-dasharray", `${(ratio * circ).toFixed(1)} ${circ.toFixed(1)}`);
  $("ringMain").textContent = remaining >= 0 ? fmt(remaining) : "+" + fmt(-remaining);
  $("ringSub").textContent = remaining >= 0 ? "kcal restantes" : "kcal en trop";
  $("kEaten").textContent = fmt(c.eaten);
  $("kGoal").textContent = fmt(c.goal);
  $("kLimit").textContent = fmt(c.limit) + " kcal";
  $("kAct").textContent = (c.act >= 1 ? "+" : "") + fmt(c.act);
  const st = $("status"); st.className = "status " + cls; st.textContent = msg;

  // report des écarts des jours précédents du mois (trop mangé : −, pas assez : +)
  const showCarry = Math.abs(c.want) >= 1;
  $("kCarryRow").style.display = showCarry ? "" : "none";
  $("kCarry").textContent = (c.cut > 0 ? "−" : "+") + fmt(Math.abs(c.cut)) + " kcal";
  $("kCarry").style.color = c.cut > 0 ? "var(--warn)" : "var(--accent)";
  let cd = "";
  if (showCarry) {
    const ev = monthCarry(cur.slice(0, 7)).events.filter((e) => e.k < cur);
    const dl = (l) => (l.length > 3 ? `${l.length} jours` : l.map((e) => parseIso(e.k).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })).join(", "));
    const ov = ev.filter((e) => e.ex > 0), un = ev.filter((e) => e.ex < 0);
    const bits = [];
    if (ov.length) bits.push(`${fmt(ov.reduce((s, e) => s + e.ex, 0))} kcal en trop (${dl(ov)})`);
    if (un.length) bits.push(`${fmt(-un.reduce((s, e) => s + e.ex, 0))} kcal pas mangées (${dl(un)})`);
    cd = `Report du mois : ${bits.join(" et ")}, réparti${bits.length > 1 ? "s" : ""} sur les jours suivants → ${c.cut > 0 ? "−" : "+"}${fmt(Math.abs(c.cut))} kcal aujourd'hui.`;
    if (c.want > 0 && c.want - c.cut >= 1) cd += ` Ta limite ne descend pas sous ${fmt(floorKcal())} kcal : ${fmt(c.want - c.cut)} kcal/jour ne peuvent pas être rattrapés.`;
    if (c.want < 0 && -c.want > RAISE_MAX) cd += ` On ne rajoute jamais plus de ${RAISE_MAX} kcal sur une journée.`;
  }
  $("carryDetail").textContent = cd;
  $("carryDetail").style.display = cd ? "" : "none";

  const parts = [];
  if (c.stepsK) parts.push(`pas : ${fmt(c.stepsK)} kcal`);
  if (c.sportK) parts.push(`sport : ${fmt(c.sportK)} kcal`);
  $("actDetail").textContent = parts.length
    ? `Calories brûlées en plus : ${parts.join(" · ")}` + (S.profile.eatBack ? " (ajoutées à ta limite)" : " (non ajoutées à ta limite)")
    : "";
  renderNut(); renderWhy(); // nutriments du jour, poids expliqué (graisse / eau)
  renderPlan(); // heures des repas : les kcal de chaque repas suivent ce qui est mangé
  renderFlow(); // écran en étapes : ce qui compte maintenant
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
        <div class="ing-nu">${nutLine(nutOf(e).v)}</div>
        <div class="acts"><button type="button" data-pedit="${i}">Modifier</button><button type="button" class="danger" data-pdel="${i}">Supprimer</button></div>
      </div>
    </div>`;
}
function renderMeal() {
  renderPlats();
  const d = day(cur);
  const el = $("mealList");
  const mf = typeof mealFilter !== "undefined" && mealFilter;
  const rows = d.foods.map((e, i) => [e, i]).filter(([e]) => { if (!mf) return true; const m = e.at ? minOf(e) : null; return m != null && m >= mf.lo && m < mf.hi; });
  $("mealCard").querySelector("h2").textContent = mf ? "Dans ce repas" : "Repas du jour";
  // carte cachée quand le jour est vide : le bouton photo remonte juste sous l'anneau
  $("mealCard").style.display = rows.length ? "" : "none";
  if (!rows.length) { el.innerHTML = ""; return; }
  const total = kcalSum(rows.map(([e]) => e));
  const AV = ["var(--teal)", "var(--purple)", "var(--warn)", "var(--blue)", "var(--pink)", "var(--indigo)"];
  el.innerHTML = rows.map(([e, i]) => isPlat(e) ? platRow(e, i) : `
    <div class="it">
      <span class="av" style="--c:${AV[(e.n || "?").charCodeAt(0) % AV.length]}" aria-hidden="true">${esc((e.n || "?").trim().charAt(0).toUpperCase())}</span>
      <div class="n daylink" data-edit="${i}"><div>${esc(e.n)}</div><div class="small muted">${e.kc ? "Saisie directe" : `${fmt1(e.g)} g · ${fmt(e.k100)} kcal/100 g`}</div></div>
      <div class="v">${fmt(kcalOf(e))} kcal</div>
      <button data-del="${i}" aria-label="Supprimer">✕</button>
    </div>`).join("") +
    `<div class="it total"><div class="n"><b>Total</b></div><div class="v">${fmt(total)} <small class="muted">kcal</small></div></div>`;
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
    if (e.kc) {
      const k = num(prompt(`Nouvelles calories pour « ${e.n} » (kcal)`, String(Math.round(kcalOf(e)))));
      if (k && k > 0 && k <= 5000) { e.g = 100; e.k100 = Math.round(k); save(); renderMeal(); renderBudget(); }
      return;
    }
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
  addPlat({ type: "plat", n: src.n, photo: src.photo || null, items: src.items.map((it) => srcOf({ n: it.n, g: it.g, k100: it.k100 }, it)), at: Date.now() });
});
function addPlat(e) {
  const foods = day(cur, true).foods;
  const fa = flowAt(); if (fa) e.at = fa;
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

/* ================= QUAND MANGER : ta nuit -> heures des repas + kcal de chaque repas =================
   Réveil (noté le matin, sinon ton heure habituelle) et coucher prévu (ton heure habituelle, médiane des 14 dernières nuits) :
   - 1er repas ≈ 45 min après le réveil, dernier repas 3 h avant de dormir, les autres répartis à intervalles égaux ;
   - kcal : ce qui reste de l'objectif du jour est partagé entre les repas pas encore faits, selon leur poids
     (ex. 3 repas : 30 / 40 / 30 %). Un repas sauté ou trop léger => les suivants récupèrent la différence. */
const MEAL_W = { 1: [1], 2: [0.45, 0.55], 3: [0.3, 0.4, 0.3], 4: [0.25, 0.35, 0.1, 0.3], 5: [0.2, 0.1, 0.35, 0.1, 0.25], 6: [0.2, 0.1, 0.3, 0.1, 0.2, 0.1] };
const sched = () => (S.sched && typeof S.sched === "object" ? S.sched : (S.sched = { n: 3 }));
const toMin = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ""); return m ? +m[1] * 60 + +m[2] : null; };
const hm = (min) => { const x = ((Math.round(min) % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
const durTxt = (min) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? `${h} h${m ? " " + String(m).padStart(2, "0") : ""}` : `${m} min`; };
const r5 = (m) => Math.round(m / 5) * 5;
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const median = (a) => { const s = a.slice().sort((x, y) => x - y), i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
// heure d'endormissement ramenée sur la soirée : 00:40 -> 24:40 (pour pouvoir faire des moyennes)
const bedMin = (s) => { const b = toMin(s); return b < 720 ? b + 1440 : b; };
const sleepDur = (sl) => { let x = toMin(sl.wake) - toMin(sl.bed); if (x <= 0) x += 1440; return x; };
// tes heures habituelles (14 dernières nuits notées avant ce jour)
function usualSleep(k) {
  const ks = Object.keys(S.days).filter((x) => x < k && S.days[x].sleep).sort().slice(-14);
  if (!ks.length) return { bed: 23 * 60 + 30, wake: 7 * 60 + 30, n: 0 };
  return { bed: r5(median(ks.map((x) => bedMin(S.days[x].sleep.bed)))), wake: r5(median(ks.map((x) => toMin(S.days[x].sleep.wake)))), n: ks.length };
}
function mealName(t, w, n) {
  if (n === 1) return "Repas";
  if (w <= 0.12) return "Collation";
  const h = t / 60;
  return h < 10.5 ? "Petit-déjeuner" : h < 15 ? "Déjeuner" : h < 17.5 ? "Goûter" : "Dîner";
}
function mealPlan(k) {
  const c = calc(k);
  if (!c) return null;
  const d = day(k), u = usualSleep(k), n = sched().n, sl = d.sleep;
  const W = sl ? toMin(sl.wake) : u.wake;
  let B = u.bed; // coucher prévu ce soir
  if (B - W < 10 * 60 || B - W > 20 * 60) B = W + 16 * 60;
  const first = r5(W + 45), last = Math.max(first, r5(B - 180));
  const times = n === 1 ? [r5(first + (last - first) * 0.45)] : Array.from({ length: n }, (_, i) => r5(first + ((last - first) * i) / (n - 1)));
  const ws = MEAL_W[n];
  const slots = times.map((t, i) => ({
    t, w: ws[i], name: mealName(t, ws[i], n), eaten: 0, kcal: 0,
    lo: i ? (times[i - 1] + t) / 2 : W - 120, hi: i < n - 1 ? (t + times[i + 1]) / 2 : Math.max(t + 30, B - 120), // plus de repas 2 h avant de dormir
  }));
  // ce qui a été noté aujourd'hui, rangé dans le repas le plus proche (selon l'heure d'ajout)
  for (const e of d.foods) {
    if (!e.at) continue;
    const dt = new Date(e.at);
    if (iso(dt) !== k) continue;
    const m = dt.getHours() * 60 + dt.getMinutes();
    const s = slots.find((x) => m >= x.lo && m < x.hi);
    if (s) s.eaten += kcalOf(e);
  }
  const t0 = today(), now = k === t0 ? nowMin() : k < t0 ? Infinity : -Infinity;
  const remaining = c.goal - c.eaten;
  // repas « en cours » : déjà commencé, pas fermé, et l'heure du repas suivant pas encore arrivée (photos par lot : pain, frites…)
  const closed = Array.isArray(d.closed) ? d.closed : [];
  slots.forEach((s, i) => {
    s.i = i;
    s.st = s.eaten >= 1 ? (now < s.hi && !closed.includes(i) ? "open" : "done") : now >= s.hi ? "past" : now >= s.lo && now >= s.t - 30 ? "now" : "next";
  });
  const pend = slots.filter((s) => s.st === "open" || s.st === "now" || s.st === "next");
  const wsum = pend.reduce((a, s) => a + s.w, 0);
  // ce qui reste + ce que le repas en cours a déjà mangé, partagé entre les repas restants ; on retire ce qui est déjà dans l'assiette
  const pool = remaining + pend.reduce((a, s) => a + s.eaten, 0);
  for (const s of pend) s.kcal = pool > 0 && wsum ? Math.max(0, Math.round(((pool * s.w) / wsum - s.eaten) / 10) * 10) : 0;
  return { c, n, W, B, first, last, slots, next: pend[0] || null, remaining, now, sl, u, gap: n > 1 ? (last - first) / (n - 1) : 0 };
}
// kcal prévues pour le prochain repas d'aujourd'hui (0 si rien) : proposé comme budget (prédiction, recettes)
function nextMealKcal() {
  if (cur !== today() || !S.profile) return 0;
  const p = mealPlan(cur);
  return p && p.next ? p.next.kcal : 0;
}

let planEdit = false; // formulaire « ma nuit » ouvert
function renderPlan() {
  const el = $("planCard");
  if (!S.profile || cur !== today()) { el.style.display = "none"; el._key = ""; return; }
  const p = mealPlan(cur);
  el.style.display = "";
  const form = planEdit || !p.sl;
  // ne pas effacer les heures en train d'être choisies
  if (form && el.querySelector("#plBed") && el.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
  const now = p.now;
  let night;
  if (form) {
    const bed = p.sl ? p.sl.bed : hm(p.u.bed);
    const wake = p.sl ? p.sl.wake : now < 13 * 60 && now > 3 * 60 ? hm(r5(now - 15)) : hm(p.u.wake);
    night = `<div class="pl-form">
      <div class="small muted" style="margin-bottom:10px">${p.sl ? "Corrige ta nuit :" : "Note ta nuit : tes repas se calent sur ton réveil."}</div>
      <div class="row">
        <div><label for="plBed">Endormi à</label><input type="time" id="plBed" value="${bed}"></div>
        <div><label for="plWake">Réveillé à</label><input type="time" id="plWake" value="${wake}"></div>
      </div>
      <button type="button" class="primary" id="plSave">Valider</button>
      ${p.sl ? `<button type="button" class="ghost lnk" id="plCancel">Annuler</button>` : ""}
    </div>`;
  } else {
    const dur = sleepDur(p.sl);
    night = `<div class="pl-night"><span class="ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg></span>
      <div class="tx"><b>${p.sl.bed} → ${p.sl.wake}</b><div class="small muted">${durTxt(dur)} de sommeil</div></div>
      <button type="button" id="plEdit">Modifier</button></div>`;
  }
  const seg = `<div class="pl-n"><span class="small muted">Repas par jour</span><div class="nseg" role="group" aria-label="Nombre de repas par jour">${[1, 2, 3, 4, 5, 6]
    .map((i) => `<button type="button" data-meals="${i}" class="${i === p.n ? "on" : ""}" aria-pressed="${i === p.n}">${i}</button>`).join("")}</div></div>`;

  // prochain repas
  let next;
  const nx = p.next;
  if (nx) {
    const dt = nx.t - now;
    const when = nx.st === "open" ? `en cours · ${fmt(nx.eaten)} kcal notées` : nx.st === "now" ? (dt > 0 ? `dans ${durTxt(dt)}` : dt > -20 ? "c'est l'heure" : `en retard de ${durTxt(-dt)}`) : `dans ${durTxt(dt)}`;
    const kc = p.remaining <= 0
      ? `<b>0</b><span>objectif atteint</span>`
      : `<b>≈ ${fmt(nx.kcal)}</b><span>kcal</span>`;
    next = `<div class="pl-next"><div class="t">${hm(nx.t)}</div><div class="info"><b>${esc(nx.name)}</b><span>${when}</span></div><div class="k">${kc}</div></div>`;
  } else if (p.remaining >= 50 && now < p.B - 120) {
    next = `<div class="pl-next idle"><div class="info"><b>Repas du jour terminés</b><span>Il te reste ${fmt(p.remaining)} kcal : une collation légère possible jusqu'à ${hm(p.B - 120)}.</span></div></div>`;
  } else {
    next = `<div class="pl-next idle"><div class="info"><b>C'est fini pour aujourd'hui</b><span>${p.remaining >= 50 && carryOn() ? `Il restait ${fmt(p.remaining)} kcal : elles seront rendues sur les jours suivants (jusqu'à ${UNDER_MAX}). ` : ""}Prochain repas demain, environ 45 min après ton réveil.</span></div></div>`;
  }

  const rows = p.slots.map((s) => {
    const kc = s.st === "open" ? `${fmt(s.eaten)} · reste ≈ ${fmt(s.kcal)}` : s.st === "done" ? `✓ ${fmt(s.eaten)} kcal` : s.st === "past" ? "sauté" : `≈ ${fmt(s.kcal)} kcal`;
    return `<div class="sl ${s.st}"><span class="dot" aria-hidden="true"></span><span class="tm">${hm(s.t)}</span><span class="nm">${esc(s.name)}</span><span class="kc">${kc}</span></div>`;
  }).join("");

  const tips = [];
  if (p.sl && sleepDur(p.sl) < 7 * 60) tips.push(`Nuit courte : tu auras plus faim aujourd'hui. Mise sur les protéines et les légumes.`);
  if (p.next && p.n < 6 && p.gap > 5 * 60) tips.push(`${durTxt(p.gap)} entre tes repas : si tu as faim entre deux, passe à ${p.n + 1} repas.`);
  if (p.n > 1 && p.gap < 150) tips.push(`Repas très rapprochés (toutes les ${durTxt(p.gap)}) : garde-les légers, ou choisis moins de repas.`);
  const foot = `<div class="pl-foot">Coucher prévu ≈ ${hm(p.B)}${p.u.n >= 3 ? " (ton heure habituelle)" : ""} · dernier repas 3 h avant. Les kcal se recalculent à chaque repas noté.</div>`;

  el.innerHTML = `<div class="pl-top"><h2>Quand manger</h2><span class="small muted">objectif ${fmt(p.c.goal)} kcal</span></div>
    ${night}${seg}${next}<div class="slots">${rows}</div>${foot}${tips.map((t) => `<div class="pl-tip">${esc(t)}</div>`).join("")}`;
}
$("planCard").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  if (b.dataset.meals) { sched().n = +b.dataset.meals; delete day(cur, true).closed; save(); renderPlan(); return; }
  if (b.id === "plEdit") { planEdit = true; renderPlan(); }
  else if (b.id === "plCancel") { planEdit = false; renderPlan(); }
  else if (b.id === "plSave") {
    const bed = $("plBed").value, wake = $("plWake").value;
    if (toMin(bed) == null || toMin(wake) == null) return toast("Choisis les deux heures");
    const dur = sleepDur({ bed, wake });
    if (dur > 16 * 60) return toast("Plus de 16 h de sommeil ? Vérifie les heures");
    day(cur, true).sleep = { bed: hm(toMin(bed)), wake: hm(toMin(wake)) };
    planEdit = false; save(); renderPlan();
    toast(`Nuit notée : ${durTxt(dur)} de sommeil`);
  }
});
// l'heure avance : « dans 1 h 20 », repas en cours, repas sauté… mis à jour chaque minute
setInterval(() => { if (document.visibilityState === "visible" && $("v-jour").classList.contains("on")) { renderPlan(); renderFlow(); } }, 60000);


/* ================= JOUR EN ÉTAPES : une seule chose à l'écran, celle qui compte maintenant =================
   Aujourd'hui : Nuit -> Pesée -> (Mesures, le dimanche) -> chaque repas -> Activité (le soir) -> Bilan.
   La barre d'étapes en haut montre où on en est ; toucher une étape la rouvre. Le reste de la journée
   (anneau, programme, repas notés, activité) est rangé dans « Tout voir ». Un jour passé : tout est affiché. */
const DAY_NODES = ["budgetCard", "nutCard", "whyCard", "planCard", "mealCard", "addCard", "actCard", "bodyCard"];
const SHORT = { "Petit-déjeuner": "P'tit déj", "Déjeuner": "Déj", "Goûter": "Goûter", "Dîner": "Dîner", "Collation": "Collation", "Repas": "Repas" };
let weighEdit = false; // étape pesée : champ rouvert pour corriger
let forceStep = null, flowKey = "", moreOpen = false, bilanAdd = false;
let mealFilter = null; // { lo, hi } : la liste « Repas » ne montre que ce repas-là (étape repas)
const minOf = (e) => { const dt = new Date(e.at); return iso(dt) === cur ? dt.getHours() * 60 + dt.getMinutes() : null; };
// étape repas rouverte à la main (repas passé) : ce qu'on ajoute va dans CE repas, pas dans celui de l'heure actuelle
function flowAt() {
  if (!forceStep || !forceStep.startsWith("repas") || cur !== today() || !S.profile) return 0;
  const s = mealPlan(cur).slots[+forceStep.slice(5)];
  if (!s || (nowMin() >= s.lo && nowMin() < s.hi)) return 0;
  const d = parseIso(cur); d.setHours(0, Math.round(s.t), 0, 0);
  return d.getTime() + (Date.now() % 59000);
}
function arrange(parent, ids) {
  const nodes = ids.map($);
  const now = [...parent.children];
  if (now.length === nodes.length && now.every((n, i) => n === nodes[i])) return;
  nodes.forEach((n) => parent.appendChild(n));
}
function daySteps() {
  const d = day(cur), u = ui(), p = mealPlan(cur), now = nowMin();
  const st = [];
  st.push({ id: "nuit", label: "Nuit", done: !!d.sleep, skip: u.nightSkip === cur || (!d.sleep && now >= 12 * 60) });
  st.push({ id: "pesee", label: "Pesée", done: !!d.weight, skip: u.weighSkip === cur || (!d.weight && now >= 12 * 60) });
  if (parseIso(cur).getDay() === 0) st.push({ id: "corps", label: "Mesures", done: u.bodyDone === cur, skip: u.bodySkip === cur });
  const full = p.remaining <= 0;
  p.slots.forEach((s, i) => st.push({ id: "repas" + i, label: SHORT[s.name] || s.name, slot: s, done: s.st === "done", skip: s.st === "past" || (full && s.st !== "done" && s.st !== "open") }));
  st.push({ id: "activite", label: "Activité", done: u.actDone === cur, skip: u.actSkip === cur || now < 18 * 60, later: now < 18 * 60 });
  st.push({ id: "bilan", label: "Bilan", done: false, skip: false });
  let curI = st.findIndex((x) => !x.done && !x.skip);
  const f = forceStep ? st.findIndex((x) => x.id === forceStep) : -1;
  if (f >= 0) curI = f; else forceStep = null;
  return { st, curI, p, d };
}
const timeIn = (id, v, lab) => `<label class="tbox"><span>${lab}</span><input type="time" id="${id}" value="${v}"></label>`;
function stepHead(s, p, d) {
  const back = forceStep ? `<button type="button" class="ghost back" data-act="now">‹ Revenir à maintenant</button>` : "";
  const c = p.c, left = Math.max(0, c.goal - c.eaten), pct = Math.min(100, (c.eaten / Math.max(1, c.goal)) * 100);
  const dayLine = `<div class="st-day"><div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div><span><b>${fmt(c.eaten)}</b> / ${fmt(c.goal)} kcal aujourd'hui · reste <b>${fmt(left)}</b></span></div>`;
  if (s.id === "nuit") {
    const bed = d.sleep ? d.sleep.bed : hm(p.u.bed), now = nowMin();
    const wake = d.sleep ? d.sleep.wake : now < 13 * 60 && now > 3 * 60 ? hm(r5(now - 15)) : hm(p.u.wake);
    return { inputs: true, html: `${back}<div class="st-kick">Bonjour 👋</div><h2 class="st-title">Comment as-tu dormi ?</h2>
      <p class="st-sub">Tes repas de la journée se calent sur l'heure de ton réveil.</p>
      <div class="tpair">${timeIn("fBed", bed, "Endormi à")}${timeIn("fWake", wake, "Réveillé à")}</div>
      <div class="st-acts"><button type="button" class="primary" data-act="night">Valider</button><button type="button" class="ghost" data-skip="nightSkip">Passer</button></div>` };
  }
  if (s.id === "pesee" && d.weight && !weighEdit) {
    // pesée faite : ce qui a bougé, graisse ou eau
    const o = explainDay(cur), x = o && whyText(o);
    return { html: `${back}<div class="st-kick">Pesée du matin · ${fmt1(d.weight)} kg</div><h2 class="st-title">${x ? esc(x.t) : "C'est noté ✓"}</h2>
      ${o ? `${whyRows(o)}<p class="st-sub why-s">${esc(x.s)}</p>` : `<p class="st-sub">Dès ta prochaine pesée, je te dirai ce qui vient de la graisse et ce qui vient de l'eau.</p>`}
      <div class="st-acts"><button type="button" class="primary" data-act="now">Continuer</button><button type="button" class="ghost" data-act="reweigh">Corriger la pesée</button></div>` };
  }
  if (s.id === "pesee") {
    const last = weightAt(addDays(cur, -1));
    return { inputs: true, html: `${back}<div class="st-kick">Avant de manger</div><h2 class="st-title">Pesée du matin</h2>
      <p class="st-sub">Après les toilettes, avant de boire ou de manger, sans habits, même balance au même endroit.</p>
      <div class="bignum"><input id="fW" inputmode="decimal" autocomplete="off" placeholder="${last ? String(last).replace(".", ",") : "–"}" value="${d.weight ? String(d.weight).replace(".", ",") : ""}" aria-label="Poids en kg"><span>kg</span></div>
      <div class="st-acts"><button type="button" class="primary" data-act="weight">Noter</button><button type="button" class="ghost" data-skip="weighSkip">Pas aujourd'hui</button></div>` };
  }
  if (s.id === "corps") return { inputs: true, nodes: ["bodyCard"], after: `<div class="st-acts"><button type="button" class="primary" data-done="bodyDone">Terminé</button><button type="button" class="ghost" data-skip="bodySkip">Pas cette semaine</button></div>`,
    html: `${back}<div class="st-kick">C'est dimanche</div><h2 class="st-title">Mesures du corps</h2><p class="st-sub">Une fois par semaine, pour voir ce que la balance ne montre pas.</p>` };
  if (s.id === "activite") return { inputs: true, nodes: ["actCard"], after: `<div class="st-acts"><button type="button" class="primary" data-done="actDone">C'est noté</button><button type="button" class="ghost" data-skip="actSkip">Passer</button></div>`,
    html: `${back}<div class="st-kick">Fin de journée</div><h2 class="st-title">Ton activité</h2><p class="st-sub">Tes pas (app Santé) et ton sport : je les compte dans ton bilan.</p>` };
  if (s.slot) {
    const sl = s.slot, now = nowMin(), dt = sl.t - now;
    let kick, budget;
    if (sl.st === "open") { kick = "Repas en cours"; budget = `<div class="st-budget"><b>${fmt(sl.eaten)}</b><span>kcal notées · reste ≈ <b class="g">${fmt(sl.kcal)}</b> pour ce repas</span></div>`; }
    else if (sl.st === "done") { kick = "Repas terminé ✓"; budget = `<div class="st-budget"><b>${fmt(sl.eaten)}</b><span>kcal mangées</span></div>`; }
    else if (sl.st === "past") { kick = "Repas sauté"; budget = `<div class="st-budget"><span>Ses kcal sont passées aux repas suivants.</span></div>`; }
    else {
      kick = sl.st === "now" ? (dt > 0 ? `Bientôt · dans ${durTxt(dt)}` : dt > -20 ? "C'est l'heure de manger" : `En retard de ${durTxt(-dt)}`) : `Prochain repas · dans ${durTxt(dt)}`;
      budget = `<div class="st-budget"><b>≈ ${fmt(sl.kcal)}</b><span>kcal pour ce repas</span></div>`;
    }
    const seg = `<div class="pl-n"><span>Repas par jour</span><div class="nseg" role="group" aria-label="Nombre de repas par jour">${[1, 2, 3, 4, 5, 6]
      .map((i) => `<button type="button" data-meals="${i}" class="${i === p.n ? "on" : ""}" aria-pressed="${i === p.n}">${i}</button>`).join("")}</div></div>`;
    const fin = sl.st === "open" ? `<button type="button" class="primary finbtn" data-act="close" data-slot="${sl.i}">J'ai fini ce repas ✓</button>` : "";
    return { nodes: ["mealCard", "addCard"], meal: true, slot: sl, html: `${back}<div class="st-kick${sl.st === "now" ? " hot" : ""}">${kick}</div>
      <div class="st-meal"><div class="st-time">${hm(sl.t)}</div><div class="st-name">${esc(sl.name)}</div></div>
      ${budget}${dayLine}`, after: fin + seg };
  }
  // bilan
  const c2 = p.c;
  const miss = c2.goal - c2.eaten;
  const t = !c2.eaten ? "Rien de noté aujourd'hui" : miss > 300 ? "Tu as peu mangé aujourd'hui" : c2.eaten <= c2.goal ? "Journée dans l'objectif ✓" : c2.eaten <= c2.limit ? "Un peu au-dessus de l'objectif" : "Limite dépassée";
  const tomorrow = `${tomorrowHtml()}<p class="st-sub">${c2.eaten && miss > 300 && carryOn() ? `Il te manque ${fmt(miss)} kcal : jusqu'à ${UNDER_MAX} seront rendues sur les jours suivants. ` : ""}Demain : premier repas vers <b>${hm(r5(p.u.wake + 45))}</b>, 45 min après ton réveil.</p>`;
  return { nodes: bilanAdd ? ["budgetCard", "nutCard", "mealCard", "addCard"] : ["budgetCard", "nutCard", "mealCard"], html: `${back}<div class="st-kick">Bilan du jour</div><h2 class="st-title">${t}</h2>${nowMin() < 18 * 60 ? `<p class="st-sub">Tous tes repas sont passés. Ce soir, je te demanderai ton activité.</p>` : tomorrow}`,
    after: bilanAdd ? "" : `<button type="button" class="mtoggle" data-act="bilanAdd">+ Ajouter un oubli</button>` };
}
function renderFlow() {
  const isFlow = !!S.profile && cur === today();
  $("stepper").hidden = $("focus").hidden = $("moreBtn").hidden = !isFlow;
  document.body.classList.toggle("flow-meal", false);
  if (!isFlow) {
    flowKey = "";
    if (mealFilter) { mealFilter = null; renderMeal(); }
    $("dayMore").hidden = false;
    arrange($("dayMore"), DAY_NODES);
    return;
  }
  const { st, curI, p, d } = daySteps();
  const s = st[curI];
  // barre d'étapes
  $("stepper").innerHTML = `<div class="segs">${st.map((x, i) => `<button type="button" class="sg${x.done ? " done" : x.later ? "" : x.skip ? " skip" : ""}${i === curI ? " cur" : ""}" data-step="${x.id}" aria-label="${esc(x.label)}"><i></i><span>${esc(x.label)}</span></button>`).join("")}</div>`;
  const h = stepHead(s, p, d);
  const key = s.id + "|" + (h.inputs ? "" : h.html + (h.after || ""));
  const head = $("focusHead");
  // ne pas effacer un champ en train d'être rempli
  if (key !== flowKey) {
    const anim = flowKey.split("|")[0] !== s.id;
    flowKey = key;
    head.innerHTML = h.html;
    $("focusAfter").innerHTML = h.after || "";
    if (anim) { const f = $("focus"); f.classList.remove("enter"); void f.offsetWidth; f.classList.add("enter"); }
  }
  const inFocus = h.nodes || [];
  const nf = h.slot ? { lo: h.slot.lo, hi: h.slot.hi, i: h.slot.i } : null;
  if (JSON.stringify(nf) !== JSON.stringify(mealFilter)) { mealFilter = nf; renderMeal(); }
  if (inFocus.includes("bodyCard")) $("bodyCard").open = true;
  arrange($("focusBody"), inFocus);
  arrange($("dayMore"), DAY_NODES.filter((x) => !inFocus.includes(x)));
  $("dayMore").hidden = !moreOpen;
  $("moreBtn").setAttribute("aria-expanded", moreOpen);
  $("moreBtn").firstChild.textContent = moreOpen ? "Masquer le détail " : "Tout voir pour aujourd'hui ";
  document.body.classList.toggle("flow-meal", s.id !== "bilan"); // le bouton photo flottant : seulement au bilan
}
function stepNext() { forceStep = null; save(); renderDay(); window.scrollTo({ top: 0, behavior: "smooth" }); }
$("stepper").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-step]"); if (!b) return;
  forceStep = b.dataset.step; bilanAdd = false; weighEdit = false; renderFlow();
});
$("focus").addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  const u = ui();
  if (b.dataset.meals) { sched().n = +b.dataset.meals; delete day(cur, true).closed; save(); renderPlan(); renderFlow(); return; }
  if (b.dataset.skip) { u[b.dataset.skip] = cur; return stepNext(); }
  if (b.dataset.done) { u[b.dataset.done] = cur; return stepNext(); }
  const a = b.dataset.act;
  if (a === "now") { forceStep = null; weighEdit = false; renderFlow(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  else if (a === "reweigh") { weighEdit = true; forceStep = "pesee"; renderFlow(); }
  else if (a === "bilanAdd") { bilanAdd = true; renderFlow(); }
  else if (a === "close") {
    const d = day(cur, true);
    d.closed = (Array.isArray(d.closed) ? d.closed : []).concat(+b.dataset.slot);
    toast("Repas terminé"); stepNext();
  }
  else if (a === "night") {
    const bed = $("fBed").value, wake = $("fWake").value;
    if (toMin(bed) == null || toMin(wake) == null) return toast("Choisis les deux heures");
    const dur = sleepDur({ bed, wake });
    if (dur > 16 * 60) return toast("Plus de 16 h de sommeil ? Vérifie les heures");
    day(cur, true).sleep = { bed: hm(toMin(bed)), wake: hm(toMin(wake)) };
    toast(`Nuit notée : ${durTxt(dur)} de sommeil`); stepNext();
  } else if (a === "weight") {
    const w = num($("fW").value);
    if (!w || w < 30 || w > 350) return toast("Poids invalide");
    setWeight(cur, w); toast(`Pesée notée : ${String(w).replace(".", ",")} kg`);
    weighEdit = false; stepNext(); forceStep = "pesee"; renderFlow(); // montre tout de suite ce qui a bougé
  }
});
$("focus").addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" || ev.target.id !== "fW") return;
  ev.preventDefault(); $("focus").querySelector('[data-act="weight"]').click();
});
$("moreBtn").addEventListener("click", () => { moreOpen = !moreOpen; renderFlow(); });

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
  else if (b.id === "bdGo") { $("bodyCard").open = true; $("bodyCard").scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(() => $("bWaist").focus({ preventScroll: true }), 350); }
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
// deux volets exclusifs sous les boutons : « Aliment par aliment » et « Kcal directes »
function setPane(id, on) {
  for (const [p, t] of [["manual", "manualToggle"], ["quick", "quickToggle"]]) {
    const o = p === id && on;
    $(p).classList.toggle("on", o);
    $(t).setAttribute("aria-expanded", o);
  }
}
function openManual(focus) {
  setPane("manual", true);
  if (focus) { $("foodSearch").focus(); $("addCard").scrollIntoView({ block: "start", behavior: "smooth" }); }
}
$("manualToggle").onclick = () => {
  const on = !$("manual").classList.contains("on");
  setPane("manual", on);
  if (on) $("foodSearch").focus();
};
$("quickToggle").onclick = () => {
  const on = !$("quick").classList.contains("on");
  setPane("quick", on);
  if (on) $("qKcal").focus();
};
/* ---- saisie directe des calories (sans aliment ni grammes) ----
   stockée comme un aliment de 100 g à « kcal » kcal/100 g : tous les calculs restent les mêmes */
const qKcal = () => { const k = num($("qKcal").value); return k != null && k > 0 && k <= 5000 ? Math.round(k) : null; };
function updQuick() {
  const k = qKcal();
  $("qPreview").textContent = k ? `${fmt(k)} kcal` : "– kcal";
  $("addQuick").disabled = !k;
  $("qChips").querySelectorAll("[data-k]").forEach((b) => b.classList.toggle("on", +b.dataset.k === k));
}
$("qKcal").addEventListener("input", updQuick);
$("qChips").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-k]"); if (!b) return;
  $("qKcal").value = b.dataset.k; updQuick();
});
$("addQuick").onclick = () => {
  const k = qKcal(); if (!k) return;
  const nm = $("qName").value.trim();
  const n = nm ? nm.charAt(0).toUpperCase() + nm.slice(1) : "Calories saisies";
  day(cur, true).foods.push({ n, g: 100, k100: k, kc: 1, at: flowAt() || Date.now() });
  save();
  $("qKcal").value = ""; $("qName").value = ""; updQuick();
  const y0 = $("addCard").getBoundingClientRect().top;
  renderMeal(); renderBudget();
  window.scrollBy(0, $("addCard").getBoundingClientRect().top - y0);
  toast(`${fmt(k)} kcal ajoutées`);
};
let selected = null;
function showSugg(list, title) {
  const r = Array.isArray(list) ? { local: list, off: [], loading: false } : list;
  const box = $("sugg");
  if (!r.local.length && !r.off.length && !r.loading) { box.style.display = "none"; box._list = []; return; }
  const s = suggHtml(r, "i", title);
  box.innerHTML = s.h;
  box._list = s.all;
  box.style.display = "block";
}
// portions proposées : celle de l'aliment, ses autres portions, puis 100 g
function portionChips(f) {
  const seen = new Set(), chips = [];
  const add = (g, t) => { if (!(g > 0) || seen.has(g)) return; seen.add(g); chips.push(`<button data-g="${g}">${t ? `${esc(t)} · ` : ""}${fmt(g)} g</button>`); };
  if (f.p) add(f.p, f.pl || "1 portion");
  for (const [g, t] of f.more || []) add(g, t);
  add(100, "");
  return chips.join("");
}
function selectFood(f) {
  selected = f;
  $("foodSearch").value = f.n;
  $("sugg").style.display = "none";
  $("customKcalWrap").style.display = "none";
  $("portionChips").innerHTML = portionChips(f);
  $("foodSrc").innerHTML = f.src === "off" ? `<span class="src off">Open Food Facts</span> ${fmt(f.k)} kcal/100 g${f.ean ? ` · code ${esc(f.ean)}` : ""}` : "";
  if (f.p) $("grams").value = f.p;
  updatePreview();
  if (!f.p) $("grams").focus();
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
function manualSugg() {
  const q = $("foodSearch").value.trim();
  const r = findFoods(q, 12, (key) => { if (norm($("foodSearch").value).trim() === key && document.activeElement === $("foodSearch") && $("sugg").style.display === "block") showSugg(findFoods(q, 12, () => {})); });
  showSugg(r);
  return r.local;
}
$("foodSearch").addEventListener("input", () => {
  selected = null;
  $("portionChips").innerHTML = ""; $("foodSrc").innerHTML = "";
  const q = $("foodSearch").value.trim();
  const res = manualSugg();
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
  if (selected) return withNu({ n: selected.n, g, k100: selected.k, isNew: false }, nuFrom(selected));
  const k = num($("customKcal").value);
  if (k == null || k < 0 || k > 950) return null;
  return { n: name.charAt(0).toUpperCase() + name.slice(1), g, k100: k, isNew: true };
}
function updatePreview() {
  const p = pending();
  $("preview").textContent = p ? `${fmt(kcalOf(p))} kcal` : "– kcal";
  $("previewNu").textContent = p ? nutLine(nutOf(p).v) : "";
  $("addFood").disabled = !p;
}
$("addFood").onclick = () => {
  const p = pending(); if (!p) return;
  if (p.isNew && !S.custom.some((f) => norm(f.n) === norm(p.n))) S.custom.push({ n: p.n, k: p.k100, p: 0 });
  if (!p.isNew) keepFood(selected);
  day(cur, true).foods.push(withNu({ n: p.n, g: p.g, k100: p.k100, at: flowAt() || Date.now() }, p.nu));
  save();
  $("foodSearch").value = ""; $("grams").value = ""; $("customKcal").value = "";
  $("customKcalWrap").style.display = "none"; $("portionChips").innerHTML = ""; $("foodSrc").innerHTML = "";
  selected = null; updatePreview();
  // la liste est au-dessus du formulaire : on compense pour que le formulaire ne bouge pas sous le doigt
  const y0 = $("addCard").getBoundingClientRect().top;
  renderMeal(); renderBudget();
  window.scrollBy(0, $("addCard").getBoundingClientRect().top - y0);
  toast(`${p.n} ajouté`);
};

/* ---- scanner de code-barres -> produit exact (Open Food Facts) ---- */
const SC = { on: false, stream: null, det: null, timer: 0, busy: false };
const SCAN_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"];
const SCAN_LIB = "https://cdn.jsdelivr.net/npm/barcode-detector@3.0.8/dist/es/ponyfill.min.js";
async function barcodeDetector() {
  if (SC.det) return SC.det;
  if ("BarcodeDetector" in window) {
    try { const fm = await window.BarcodeDetector.getSupportedFormats(); if (fm.includes("ean_13")) return (SC.det = new window.BarcodeDetector({ formats: SCAN_FORMATS })); } catch (e) { /* lecteur intégré absent */ }
  }
  const m = await import(SCAN_LIB); // iPhone : lecteur ZXing (WebAssembly), chargé seulement au 1er scan
  return (SC.det = new m.BarcodeDetector({ formats: SCAN_FORMATS }));
}
function stopScan() {
  SC.on = false; clearTimeout(SC.timer);
  if (SC.stream) { SC.stream.getTracks().forEach((t) => t.stop()); SC.stream = null; }
}
async function openScanner() {
  if (RV) closeSheet();
  openSheet("Scanner un produit");
  setSheet(`<div class="scanv" id="scBox"><video id="scVid" playsinline muted autoplay></video><div class="sc-frame" aria-hidden="true"></div></div>
    <p class="sc-msg" id="scMsg" aria-live="polite">J'ouvre la caméra…</p>
    <div class="re"><input id="scEan" inputmode="numeric" placeholder="ou tape les chiffres du code-barres" maxlength="14" autocomplete="off"><button type="button" id="scGo">OK</button></div>`, "");
  SC.on = true;
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("no_cam");
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    if (!SC.on) { stream.getTracks().forEach((t) => t.stop()); return; }
    SC.stream = stream;
    const v = $("scVid"); v.srcObject = stream;
    await v.play().catch(() => {});
    $("scMsg").textContent = "Vise le code-barres du produit…";
    const det = await barcodeDetector();
    if (!SC.on) return;
    const tick = async () => {
      if (!SC.on) return;
      try {
        if (v.readyState >= 2) {
          const codes = await det.detect(v);
          const c = codes.map((x) => String(x.rawValue || "").replace(/\D/g, "")).find((x) => AI.eanOk(x) || AI.eanOk("0" + x));
          if (c && SC.on) { if (navigator.vibrate) navigator.vibrate(60); scanFound(AI.eanOk(c) ? c : "0" + c); return; }
        }
      } catch (e) { /* image illisible : on réessaie */ }
      SC.timer = setTimeout(tick, 180);
    };
    tick();
  } catch (e) {
    if (!SC.on) return;
    stopScan();
    $("scBox").style.display = "none";
    $("scMsg").textContent = navigator.onLine === false ? "Hors ligne : le scanner a besoin d'internet. Tape le code, il sera cherché dès que possible." : "Caméra indisponible (autorise-la dans les réglages de Safari) : tape les chiffres sous le code-barres.";
  }
}
async function scanFound(ean, typed) {
  if (SC.busy) return;
  stopScan();
  ean = String(ean).replace(/\D/g, "");
  if (!AI.eanOk(ean)) { $("scMsg").textContent = typed ? "Code incomplet ou mal tapé : vérifie les chiffres." : "Code mal lu, réessaie."; if (!typed) openScanner(); return; }
  const mine = S.custom.find((f) => f.ean === ean);
  let f = mine ? allFoods().find((x) => norm(x.n) === norm(mine.n)) : null;
  if (!f) {
    SC.busy = true;
    $("scMsg").textContent = `Code ${ean} : je cherche le produit…`;
    let p = null;
    try { p = await AI.offProduct(ean); } catch (e) { p = null; }
    SC.busy = false;
    if (!$("sheet").classList.contains("on")) return;
    f = p ? offFood(p) : null;
  }
  closeSheet();
  openManual(false);
  if (f) {
    $("grams").value = "";
    selectFood(f);
    toast(`${f.n} trouvé`);
  } else {
    selected = null;
    $("foodSearch").value = ""; $("foodSrc").innerHTML = `Code ${esc(ean)} inconnu d'Open Food Facts : tape le nom du produit et les kcal de l'étiquette.`;
    $("foodSearch").focus();
  }
}
$("scanBtn").onclick = () => { if (!aiOk()) return toast("Module indisponible, recharge l'app"); openScanner(); };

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
  gptClear();
  stopScan();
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
      <p class="prep-help">ChatGPT reçoit ta photo en pleine qualité avec la consigne déjà prête (poids de la balance, étiquettes, marques). Tu recolles sa réponse ici.</p>`,
    `<button class="primary" id="prGpt">Analyser avec ChatGPT</button><button id="prGo" class="alt">IA intégrée (Gemini)</button>`, true);
}
["photoBtn", "libBtn", "fab"].forEach((id) => $(id).addEventListener("click", (ev) => {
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
    `<button class="primary" id="dsGpt" disabled>Analyser avec ChatGPT</button><button id="dsGo" class="alt" disabled>IA intégrée (Gemini)</button>`);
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
    // isBase : les aliments de la base locale ne sont pas vérifiés sur internet (leur valeur sûre est appliquée par alignBase)
    const web = { isBase: (n) => !!baseMatch(n), onStep: () => { SH.ldMsg = "Je vérifie les calories sur internet…"; } };
    if (rv.src === "photo") res = await AI.analyzePhoto(rv.files, { hint: hint || "", signal: ctrl.signal, predict, ...web });
    else res = await AI.analyzeText(hint ? `${rv.text}\n(Précision : ${hint})` : rv.text, { signal: ctrl.signal, predict, ...web });
    if (SH.ctrl !== ctrl || RV !== rv) return; // annulé / remplacé entre-temps
    SH.ctrl = null;
    applyRes(rv, res, hint, false);
  } catch (e) {
    if (SH.ctrl !== ctrl || RV !== rv) return;
    SH.ctrl = null;
    if (e && e.name === "AbortError") { if (had) showResult(); else closeSheet(); return; }
    showError(e, had);
  }
}
// résultat d'analyse (IA intégrée ou réponse ChatGPT recollée) -> écran de vérification
function applyRes(rv, res, hint, gpt) {
  rv.name = String((res && res.name) || "Plat").slice(0, 60);
  rv.items = ((res && res.items) || [])
    .filter((it) => it && Number(it.g) > 0 && Number.isFinite(Number(it.k100)))
    .map((it) => srcOf({ n: String(it.n || "Aliment"), g: Number(it.g), k100: Number(it.k100) }, it));
  alignBase(rv.items, gpt); // ChatGPT : on garde ses valeurs, seules tes corrections s'appliquent
  rv.items.forEach((it) => { it.ai = it.n; });
  rv.swap = -1;
  rv.factor = 1;
  rv.conf = res && CONF_TXT[res.confidence] ? res.confidence : null;
  rv.note = (res && res.note) || "";
  rv.hint = hint || "";
  rv.gpt = !!gpt;
  rv.portion = null; // prédiction : recalculée sur le nouveau résultat
  showResult();
}
const showResult = () => (RV.predict ? showPred() : showReview());

/* -- ChatGPT (manuel) : photo + consigne envoyées par la feuille de partage, réponse recollée ici -- */
const GPT_KEY = "suivi-calories-gpt";
function copyText(t) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).catch(() => copyOld(t)); } catch (e) { /* repli */ }
  copyOld(t);
}
function copyOld(t) {
  const ta = document.createElement("textarea");
  ta.value = t; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, t.length);
  try { document.execCommand("copy"); } catch (e) { /* tant pis */ }
  ta.remove();
}
function gptOpen(hint) {
  if (!RV) return;
  const rv = RV;
  if (SH.ctrl) { const c = SH.ctrl; SH.ctrl = null; c.abort(); }
  rv.hint = rv.lastHint = hint || "";
  rv.prep = false;
  rv.gptKind = rv.src === "photo" ? "photo" : "text";
  const text = rv.src === "photo" ? "" : hint ? `${rv.text}\n(Précision : ${hint})` : rv.text;
  rv.gptPrompt = AI.gptPrompt(rv.gptKind, { hint: rv.src === "photo" ? hint : "", nb: Math.max(1, (rv.files || []).length), predict: !!rv.predict, text });
  copyText(rv.gptPrompt);
  gptShare(rv); // dans le même geste que le tap (exigé par Safari)
  gptSave(rv);
  showGpt();
}
function gptShare(rv) {
  if (!rv || !rv.gptPrompt) return;
  const files = (rv.files || []).filter(Boolean);
  const okFiles = files.length && navigator.canShare && (() => { try { return navigator.canShare({ files }); } catch (e) { return false; } })();
  if (navigator.share && (!files.length || okFiles)) {
    navigator.share(files.length ? { files, text: rv.gptPrompt } : { text: rv.gptPrompt }).catch(() => {});
    return;
  }
  // pas de feuille de partage (ordinateur) : consigne copiée + ChatGPT dans un onglet
  window.open(files.length ? "https://chatgpt.com/" : "https://chatgpt.com/?q=" + encodeURIComponent(rv.gptPrompt), "_blank", "noopener");
  if (files.length) toast("Consigne copiée : colle-la dans ChatGPT avec ta photo");
}
// l'iPhone peut fermer l'app pendant qu'on est dans ChatGPT : la demande en cours est gardée 3 h
function gptSave(rv) {
  Promise.resolve(rv.thumbP).catch(() => null).then((th) => {
    if (RV !== rv) return;
    try {
      localStorage.setItem(GPT_KEY, JSON.stringify({ at: Date.now(), src: rv.src, kind: rv.gptKind, predict: !!rv.predict,
        hint: rv.hint || "", text: rv.text || "", budget: rv.budget || null, prompt: rv.gptPrompt, thumb: okPhoto(th) }));
    } catch (e) { /* stockage plein : tant pis */ }
  });
}
function gptClear() { try { localStorage.removeItem(GPT_KEY); } catch (e) { /* rien */ } }
function gptRestore() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(GPT_KEY)); } catch (e) { /* illisible */ }
  if (!p || !p.prompt || !(Date.now() - p.at < 3 * 3600e3)) return gptClear();
  RV = { mode: "new", src: p.src === "photo" ? "photo" : "text", predict: !!p.predict, prep: false, files: [], urls: [], objUrl: p.thumb || null,
    thumbP: Promise.resolve(p.thumb || null), text: p.text || "", hint: p.hint || "", budget: p.budget || null, gptKind: p.kind, gptPrompt: p.prompt };
  openSheet("ChatGPT");
  showGpt();
}
function showGpt() {
  stopTimer();
  const rv = RV;
  $("shTitle").textContent = rv.predict ? "Prédiction · ChatGPT" : "ChatGPT";
  const top = rv.src === "photo" && rv.objUrl ? `<div class="hero dim"><img src="${rv.objUrl}" alt=""></div>` : rv.text ? `<div class="quote">« ${esc(rv.text)} »</div>` : "";
  setSheet(`${top}
      <ol class="gpt-steps">
        <li>Dans la fenêtre de partage, choisis <b>ChatGPT</b> et envoie${rv.src === "photo" ? " : la photo et la consigne sont déjà dedans" : ""}. Si la consigne manque, colle-la (elle est déjà copiée).</li>
        <li>Quand ChatGPT a répondu, touche <b>Copier</b> sur son bloc de code.</li>
        <li>Reviens ici et touche <b>Coller la réponse</b>.</li>
      </ol>
      <textarea id="gpText" rows="3" placeholder="…ou colle ici la réponse de ChatGPT"></textarea>
      <p class="gpt-err" id="gpErr" role="alert"></p>`,
    `<button class="primary" id="gpPaste">Coller la réponse</button>
      <div class="gpt-row"><button id="gpSend">Renvoyer à ChatGPT</button><button id="gpCopy">Copier la consigne</button></div>`, true);
}
async function gptPaste() {
  let t = "";
  try { t = await navigator.clipboard.readText(); } catch (e) { /* refusé */ }
  if (!t || !t.includes("{")) {
    $("gpErr").textContent = t ? "Le presse-papiers ne contient pas la réponse : dans ChatGPT, touche « Copier » sur le bloc de code." : "Je n'ai pas pu lire le presse-papiers : colle la réponse dans le champ ci-dessus (appui long → Coller).";
    return;
  }
  gptApply(t, true);
}
function gptApply(t, loud) {
  const rv = RV;
  if (!rv) return false;
  try {
    const res = AI.parseReply(t, rv.gptKind || (rv.src === "photo" ? "photo" : "text"), !!rv.predict);
    gptClear();
    applyRes(rv, res, rv.hint, true);
    return true;
  } catch (e) {
    const el = $("gpErr");
    if (el && loud) el.textContent = e.message;
    return false;
  }
}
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
      <div class="load-s"><span id="ldS">0 s</span> · analyse en pleine qualité : 10 à 60 secondes</div>
      <div class="prog"><i></i></div>`,
    `<button id="shCancel">Annuler</button>`, true);
  const t0 = Date.now();
  SH.ldMsg = "";
  stopTimer();
  SH.timer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    const el = $("ldS"); if (!el) return stopTimer();
    el.textContent = `${s} s`;
    const m = SH.ldMsg || LOAD_MSG.filter(([t]) => s >= t).pop()[1];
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
const SRC_TXT = { etiquette: "Étiquette", off: "Open Food Facts", web: "Internet", base: "Base d'aliments", memo: "Ta correction" };
function srcOf(dst, it) {
  if (it && SRC_TXT[it.src]) dst.src = it.src;
  if (it && SRC_TXT[it.src] && it.ref) dst.ref = String(it.ref).slice(0, 60);
  return withNu(dst, it && it.nu); // nutriments pour 100 g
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
      <p class="note rv-nu" id="rvNu"></p>
      ${RV.note ? `<p class="note">${esc(RV.note)}</p>` : ""}
      <div class="pd-ref" id="rvW" hidden></div>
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
  $("rvList").innerHTML = (RV.items.length ? `<div class="ing-tip">Touche un aliment pour choisir le bon dans la base (marques, pizzas…).</div>` : "") + RV.items.map((it, i) => `
    <div class="ing-r">
      <div class="in" data-swap="${i}" role="button" aria-expanded="${RV.swap === i}">${esc(it.n)} <span class="chg" aria-hidden="true">›</span><small>${fmt(it.k100)} kcal/100 g</small>${it.src ? `<small>${srcHtml(it)}</small>` : ""}</div>
      <input inputmode="decimal" data-gi="${i}" value="${gTxt(it.g * f)}" aria-label="Grammes : ${esc(it.n)}"><span class="gu">g</span>
      <b class="ik"><span data-ki="${i}"></span><small>kcal</small></b>
      <button type="button" data-rm="${i}" aria-label="Retirer ${esc(it.n)}">✕</button>
    </div>${RV.swap === i ? `<div class="swap search"><input id="rvSwap" value="${esc(it.n)}" placeholder="Cherche le bon aliment ou produit" autocomplete="off" autocorrect="off"><div class="sugg inline" id="rvSwapSugg"></div></div>` : ""}`).join("") || `<div class="empty">Aucun ingrédient : ajoute-en un ci-dessous.</div>`;
  if (RV.swap >= 0 && $("rvSwap")) { swapSuggest(); const s = $("rvSwap"); s.focus(); s.select(); }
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
  const pn = plateNut(fin);
  $("rvNu").textContent = fin.length ? pn.line : "";
  $("rvW").textContent = pn.water; $("rvW").hidden = !pn.water;
  $("rvOk").disabled = !fin.length;
}
function rvSuggest() {
  const q = $("rvAdd").value.trim();
  const box = $("rvSugg");
  const r = q ? findFoods(q, 8, (key) => { if ($("rvAdd") && norm($("rvAdd").value).trim() === key) rvSuggest(); }) : { local: [], off: [], loading: false };
  const s = suggHtml(r, "sg");
  box._list = s.all;
  box.innerHTML = s.h;
}
function swapSuggest() {
  const inp = $("rvSwap"); if (!inp) return;
  const q = inp.value.trim();
  const box = $("rvSwapSugg");
  const r = q ? findFoods(q, 8, (key) => { if ($("rvSwap") && norm($("rvSwap").value).trim() === key) swapSuggest(); }) : { local: [], off: [], loading: false };
  const s = suggHtml(r, "sw");
  box._list = s.all;
  box.innerHTML = s.h || (q.length >= 2 ? `<div class="sh">Rien trouvé : essaie un autre mot (marque, type…)</div>` : "");
}
// l'utilisateur remplace un aliment de l'IA par le bon : retenu pour les prochaines analyses
function swapFood(i, f) {
  const it = RV.items[i]; if (!it || !f) return;
  const from = it.ai || it.n;
  it.n = f.n.slice(0, 60); it.k100 = f.k; it.src = f.src === "off" ? "off" : "base"; it.ref = f.src === "off" ? (f.brand || "") : "";
  if (!it.ref) delete it.ref;
  delete it.nu; withNu(it, nuFrom(f));
  keepFood(f);
  if (norm(from) !== norm(f.n)) { S.alias[norm(from).trim()] = withNu({ n: f.n.slice(0, 60), k: f.k }, nuFrom(f)); nuMemoKey = null; toast(`« ${from} » sera reconnu comme « ${f.n} »`); }
  save();
  RV.swap = -1;
  renderRvItems();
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
  const left = leftToday(), meal = nextMealKcal();
  const chips = (meal >= 50 && meal < left ? [[meal, `Ce repas : ${fmt(meal)}`]] : []).concat(left >= 50 ? [[left, `Il me reste ${fmt(left)}`]] : []).concat([500, 800, 1000].filter((v) => v !== left && v !== meal).map((v) => [v, fmt(v)]));
  setSheet(`<p class="small muted" style="margin:0 0 10px">Avant de te servir : montre ou décris le plat, je te dis combien de grammes tu peux en prendre sans dépasser ton budget.</p>
      <div class="shots">${shots}${add}</div>
      <div class="lbl">Le plat</div>
      <textarea id="pdText" rows="2" maxlength="300" placeholder="ex : lasagnes bolognaise maison (tu peux dicter avec le micro du clavier)">${esc(RV.text)}</textarea>
      <div class="lbl">Je ne veux pas dépasser</div>
      <div class="unit"><input id="pdBudget" inputmode="numeric" placeholder="ex : 1000" autocomplete="off" value="${RV.budget > 0 ? RV.budget : ""}" aria-label="Budget en kcal"><span>kcal</span></div>
      <div class="chips">${chips.map(([v, t]) => `<button type="button" data-bud="${v}">${t}</button>`).join("")}</div>`,
    `<button class="primary" id="pdGpt">Calculer avec ChatGPT</button><button id="pdGo" class="alt">IA intégrée (Gemini)</button>`, true);
  updPredGo();
}
function updPredGo() {
  const b = $("pdGo"); if (!b) return;
  b.disabled = $("pdGpt").disabled = !((RV.files.length || RV.text.trim().length >= 3) && RV.budget > 0);
}
function predGo(gpt) {
  if (!RV || !RV.predict) return;
  const t = RV.text.trim();
  if ((!RV.files.length && t.length < 3) || !(RV.budget > 0)) return;
  RV.prep = false; RV.items = null; // nouvelle demande : on oublie l'ancien résultat
  RV.src = RV.files.length ? "photo" : "text";
  RV.objUrl = RV.urls[0] || null;
  if (RV.src === "photo") {
    const f = RV.files[0];
    RV.thumbP = Promise.resolve().then(() => AI.makeThumb(f, 160)).catch(() => null);
    if (gpt) gptOpen(t); else analyse(t); // le texte accompagne la photo comme précision
  } else { RV.text = t; if (gpt) gptOpen(""); else analyse(""); }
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
      <p class="note rv-nu" id="pdNu"></p>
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
  const pn = g && P.totG > 0 ? plateNut(RV.items.map((it) => srcOf({ n: it.n, g: (it.g * g) / P.totG, k100: it.k100 }, it))) : null;
  $("pdNu").textContent = pn ? pn.line : "";
  const what = RV.src === "photo" ? "Le plat entier" : "Ce que tu as décrit";
  let ref = "";
  if (g && P.totG > 0) {
    ref = P.totK <= b
      ? `✓ Tout tient dans ton budget : ${what.toLowerCase()} ≈ ${fmt(P.totG)} g = ${fmt(P.totK)} kcal, il te restera ${fmt(b - P.totK)} kcal.`
      : `${what} ≈ ${fmt(P.totG)} g = ${fmt(P.totK)} kcal : ta part en est ≈ ${fracTxt(g / P.totG)}.`;
    if (RV.conf === "basse") ref += `<br><b>Estimation incertaine :</b> garde une marge, vise plutôt ≈ ${fmt(floor5(g * 0.85))} g.`;
  }
  if (pn && pn.water) ref += `${ref ? "<br>" : ""}${pn.water}`;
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
  const left = leftToday(), c = calc(cur), meal = nextMealKcal();
  if (!RC.kcalTouched) $("rcKcal").value = meal >= 150 && meal < left ? meal : left >= 150 ? left : c && c.goal >= 150 ? Math.round(c.goal / 10) * 10 : "";
  const v = num($("rcKcal").value);
  const chips = (meal >= 150 && meal < left ? [[meal, `Ce repas : ${fmt(meal)}`]] : []).concat(left >= 150 ? [[left, `Il me reste ${fmt(left)}`]] : []).concat([600, 800, 1000, 1200].filter((x) => x !== left && x !== meal).map((x) => [x, fmt(x)]));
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
    keepFood(f);
    RV.items.push(srcOf({ n: f.n, g: (f.p || 100) / RV.factor, k100: f.k }, { src: f.src === "off" ? "off" : "base", ref: f.src === "off" ? f.brand : "", nu: nuFrom(f) }));
    $("rvAdd").value = ""; rvSuggest(); renderRvItems(); save();
    return;
  }
  const sw = ev.target.closest("[data-sw]");
  if (sw) { swapFood(RV.swap, $("rvSwapSugg")._list[+sw.dataset.sw]); return; }
  const si = ev.target.closest("[data-swap]");
  if (si && RV) { const i = +si.dataset.swap; RV.swap = RV.swap === i ? -1 : i; renderRvItems(); return; }
  if (ev.target.closest("#scGo")) { const v = $("scEan").value.replace(/\D/g, ""); if (v) scanFound(v, true); return; }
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
    case "prGpt": RV.hint = $("prHint").value.trim(); gptOpen(RV.hint); break;
    case "dsGpt": { const t = $("dsText").value.trim(); if (t.length < 3) return; RV.text = t; gptOpen(""); break; }
    case "pdGpt": predGo(true); break;
    case "gpPaste": gptPaste(); break;
    case "gpSend": gptShare(RV); copyText(RV.gptPrompt); break;
    case "gpCopy": copyText(RV.gptPrompt); toast("Consigne copiée"); break;
    case "shCancel": cancelAnalysis(); break;
    case "rvOk": rvSubmit(); break;
    case "rvRe": if (RV.gpt) gptOpen($("rvHint").value.trim()); else analyse($("rvHint").value.trim()); break;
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
  else if (t.id === "rvSwap") swapSuggest();
  else if (t.id === "prHint") RV.hint = t.value;
  else if (t.id === "dsText") $("dsGo").disabled = $("dsGpt").disabled = t.value.trim().length < 3;
  else if (t.id === "gpText" && t.value.includes("}")) gptApply(t.value, true);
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
  else if (ev.target.id === "scEan") { ev.preventDefault(); const v = ev.target.value.replace(/\D/g, ""); if (v) scanFound(v, true); }
  else if (ev.target.id === "rvSwap") { ev.preventDefault(); const l = $("rvSwapSugg")._list || []; if (l.length) swapFood(RV.swap, l[0]); }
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
  $("monthLabel").innerHTML = `<small>Bilan du mois</small>${label.charAt(0).toUpperCase() + label.slice(1)}`;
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
  // écarts du mois (trop / pas assez mangé) répartis sur les jours suivants
  const evs = p && carryOn() ? monthCarry(curMonth).events : [];
  const ovTot = evs.reduce((s, e) => s + Math.max(0, e.ex), 0), unTot = -evs.reduce((s, e) => s + Math.min(0, e.ex), 0);
  $("mCarryRow").style.display = ovTot >= 1 || unTot >= 1 ? "" : "none";
  if (ovTot >= 1 || unTot >= 1) {
    const ref = curMonth === today().slice(0, 7) ? today() : `${curMonth}-${String(dim(curMonth)).padStart(2, "0")}`;
    const cNow = calc(ref);
    const parts = [];
    if (ovTot >= 1) parts.push(`${fmt(ovTot)} en trop`);
    if (unTot >= 1) parts.push(`${fmt(unTot)} pas mangées`);
    const perDay = cNow && Math.abs(cNow.cut) >= 1 ? `${cNow.cut > 0 ? "−" : "+"}${fmt(Math.abs(cNow.cut))} kcal/jour` : "réparti";
    $("mCarry").innerHTML = `${perDay}<small class="muted" style="display:block;font-weight:500">${parts.join(" · ")} kcal</small>`;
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
  renderNutMonth(data);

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
  // prévision : la tendance prolongée jusqu'à la fin du mois en cours, au rythme réel des 3 dernières semaines
  // (sinon au rythme de l'objectif du profil)
  const tp0 = pts.filter((p) => p.t != null), lt = tp0[tp0.length - 1];
  const perDay = rate ? rate.perWeek / 7 : S.profile && S.profile.loss ? -S.profile.loss / dim(ym) : null;
  const fc = ym === today().slice(0, 7) && lt && perDay != null && lt.idx < pts.length - 1
    ? pts.slice(lt.idx).map((p) => ({ idx: p.idx, f: lt.t + perDay * (dayNum(p.k) - dayNum(lt.k)) })) : null;
  if (fc) for (const q of fc.slice(1)) pts[q.idx].f = q.f;
  $("wFcRow").style.display = fc ? "" : "none";
  $("wFcLeg").style.display = fc ? "" : "none";
  if (fc) $("wFc").textContent = `≈ ${fmt1(fc[fc.length - 1].f)} kg`;
  if (!has.length) return;

  const W = svg.clientWidth || 340, H = 170, padL = 34, padR = 34, padB = 18, padT = 10;
  const plotW = W - padL - padR, plotH = H - padB - padT;
  const vals = has.flatMap((p) => [p.w, p.t]).concat(fc ? [fc[fc.length - 1].f] : []).filter((v) => v != null);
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
  // prévision : trait épais en pointillés, dans le prolongement de la tendance
  if (fc) {
    s += `<path d="${fc.map((p, i) => `${i ? "L" : "M"}${xx(p.idx).toFixed(1)},${yy(p.f).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--accent)" stroke-width="4.5" stroke-opacity=".6" stroke-dasharray="1 8" stroke-linecap="round"/>`;
    const e = fc[fc.length - 1];
    s += `<circle cx="${xx(e.idx)}" cy="${yy(e.f)}" r="4.5" fill="var(--card)" stroke="var(--accent)" stroke-width="2.5"/>`;
    s += `<text class="wlbl" x="${xx(e.idx) + 8}" y="${yy(e.f) + 4}" fill-opacity=".7">${fmt1(e.f)}</text>`;
  }
  if (tp.length > 1) s += `<path d="${tp.map((p, i) => `${i ? "L" : "M"}${xx(p.idx).toFixed(1)},${yy(p.t).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  for (const p of has) s += `<circle cx="${xx(p.idx)}" cy="${yy(p.w)}" r="4" fill="var(--muted)" stroke="var(--card)" stroke-width="2"/>`;
  const last = tp[tp.length - 1];
  if (last) s += fc ? `<text class="wlbl" x="${xx(last.idx)}" y="${yy(last.t) - 9}" text-anchor="middle">${fmt1(last.t)}</text>`
    : `<text class="wlbl" x="${xx(last.idx) + 7}" y="${yy(last.t) + 4}">${fmt1(last.t)}</text>`;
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
  for (let d = 0; d < svg._pts.length && !p; d++) p = [svg._pts[i - d], svg._pts[i + d]].find((q) => q && (q.w != null || q.t != null || q.f != null)) || null;
  if (!p) return;
  cross.setAttribute("x1", svg._xx(p.idx)); cross.setAttribute("x2", svg._xx(p.idx)); cross.style.display = "";
  const dl = parseIso(p.k).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
  tip.innerHTML = `<b>${dl}</b>${p.w != null ? `<br>pesée ${fmt1(p.w)} kg` : ""}${p.t != null ? `<br>tendance ${fmt1(p.t)} kg` : ""}${p.w != null && Math.abs(waterKg(p.k)) >= 0.1 ? `<br>eau (sel, glucides) ${kgS(waterKg(p.k))}` : ""}${p.f != null ? `<br>prévision ${fmt1(p.f)} kg` : ""}`;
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
        <div class="small muted">${f.p ? `${esc(f.pl)} = ${fmt(f.p)} g` : "&nbsp;"}</div>
        <div class="small muted dbnu">${((r) => r ? `P ${gS(r[0])} · G ${gS(r[1])} · L ${gS(r[3])} · sel ${fmt1(r[6])} g` : "")(f.nu || (nutRef(f.n) || {}).v)}</div></div>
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
const CF_NU = ["cfP", "cfG", "cfSu", "cfL", "cfSa", "cfF", "cfSel"];
$("cfAdd").onclick = () => {
  const n = $("cfName").value.trim(), k = num($("cfKcal").value), p = num($("cfPortion").value);
  if (!n || k == null || k < 0 || k > 950) { toast("Nom et kcal/100 g obligatoires"); return; }
  // tableau de l'étiquette (facultatif) : protéines, glucides et lipides suffisent
  const lab = CF_NU.map((id) => num($(id).value));
  if (lab.some((x) => x != null) && (lab[0] == null || lab[1] == null || lab[3] == null)) { toast("Étiquette : il faut au moins protéines, glucides et lipides"); return; }
  const nu = lab[0] != null ? okNu(lab.map((x) => x || 0)) : null;
  if (lab[0] != null && !nu) { toast("Étiquette : valeurs pour 100 g impossibles"); return; }
  S.custom = S.custom.filter((f) => norm(f.n) !== norm(n));
  S.custom.push(withNu({ n, k, p: p && p > 0 ? p : 0, pl: "1 portion" }, nu));
  save();
  CF_NU.forEach((id) => ($(id).value = ""));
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
  if (typeof renderRappels === "function") renderRappels(); // rappels.js, chargé après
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
  if (r && r.ok) aiStatus(r.results ? r.results.map((x) => `${x.ok ? "✓" : "✗"} ${x.name}${x.ok ? " : ça marche" : " : " + x.error}`).join(" · ") : `✓ Ça marche${AI.isDemo() ? " (mode démo)" : ""}.`, "ok");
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
else gptRestore(); // retour de ChatGPT après que l'iPhone a fermé l'app

// mise à jour automatique : nouvelle version publiée => l'app se recharge toute seule
$("appVer").textContent = `Suivi Calories · version ${APP_VERSION}`;
if ("serviceWorker" in navigator) {
  const hadSw = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadSw && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((reg) => {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
  }).catch(() => {});
}
