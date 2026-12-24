"use strict";
/* ================= NUTRIMENTS + EAU DU CORPS =================
   Chargé avant app.js (utilise S, day, calc, weighIns… au moment de l'appel seulement).
   1. nutOf(entrée)  : protéines, glucides, sucres, lipides, saturés, fibres, sel d'un aliment, d'un plat ou d'une journée.
   2. waterAt(jour)  : eau en plus (ou en moins) dans le corps ce matin-là, à cause du sel et des glucides des jours d'avant.
   3. explainWeight  : écart entre deux pesées = graisse (calories) + eau (sel, glucides) + le reste (digestion, hydratation). */

/* ---------- 1. nutriments ---------- */
const NU = { P: 0, G: 1, SU: 2, L: 3, SA: 4, F: 5, SEL: 6 };
const NU0 = () => [0, 0, 0, 0, 0, 0, 0];
// valeurs pour 100 g gardées avec un aliment (étiquette, Open Food Facts, IA) : 7 nombres, sinon on les cherche par le nom
function okNu(v) {
  if (!Array.isArray(v) || v.length !== 7) return null;
  const a = v.map(Number);
  return a.every((x) => Number.isFinite(x) && x >= 0 && x <= 100) && a[0] + a[1] + a[3] <= 108 ? a : null;
}
const withNu = (dst, v) => { const a = okNu(v); if (a) dst.nu = a; return dst; };
// aliment totalement inconnu : répartition moyenne d'un repas courant, d'après ses calories (≈ 3,8 g de sel pour 1 000 kcal)
const nuGuess = (k) => [k * 0.04, k * 0.1125, k * 0.028, k * 0.041, k * 0.0145, k * 0.009, Math.min(1.5, k * 0.0038)];
// même aliment, densité un peu différente : les calories viennent des macros, elles suivent ; le sel et les fibres non
const nuScale = (v, r) => (Math.abs(r - 1) < 0.02 ? v : v.map((x, i) => (i === NU.SEL || i === NU.F ? x * Math.min(1, Math.max(r, 0.5)) : Math.min(100, x * r))));
let nuMemo = new Map(), nuMemoKey = null;
// nom -> { v : pour 100 g, k : kcal de cet aliment de référence, q : "sur" | "proche" }
function nutRef(n) {
  const base = allFoods();
  if (nuMemoKey !== base) { nuMemoKey = base; nuMemo = new Map(); }
  const key = norm(String(n || "")).trim();
  if (nuMemo.has(key)) return nuMemo.get(key);
  let out = null;
  const exact = base.find((f) => norm(f.n) === key);
  const m = exact || baseMatch(key);
  const f = exact || (m && base.find((x) => x.n === m.n));
  if (m && m.nu) out = { v: m.nu, k: m.k, q: "sur" };
  else if (f && f.nu) out = { v: f.nu, k: f.k, q: "sur" };
  if (!out) {
    const l = NUTRI_LIKE.find(([re]) => re.test(key)), b = l && FOODS.find((x) => x[0] === l[1]);
    if (b) out = { v: NUTRI[b[0]], k: b[1], q: "proche" };
  }
  nuMemo.set(key, out);
  return out;
}
// nutriments pour 100 g d'une ligne { n, g, k100, nu?, ref?, kc? }
function nut100(it) {
  const k = Number(it.k100) || 0, own = okNu(it.nu);
  if (own) return { v: own, q: "sur" };
  const r = (it.src === "base" && it.ref && nutRef(it.ref)) || nutRef(it.n);
  if (r && r.k >= 5 && k > 0) return { v: nuScale(r.v, k / r.k), q: r.q };
  if (r) return { v: r.v, q: r.q };
  return { v: nuGuess(k), q: "devine" };
}
// total d'une entrée en grammes : { v, kDev : kcal dont les nutriments sont seulement devinés }
function nutOf(e) {
  const out = { v: NU0(), kDev: 0 };
  if (!e) return out;
  if (isPlat(e)) { for (const it of e.items || []) nutAdd(out, nutOf(it)); return out; }
  const g = Number(e.g), k = Number(e.k100);
  if (!(g > 0) || !Number.isFinite(k)) return out;
  if (e.kc) { // calories saisies directement : le nom aide s'il est connu (« Sandwich du midi »), sinon repas moyen
    const r = nutRef(e.n), kc = (g * k) / 100;
    if (r && r.k >= 20) return { v: r.v.map((x) => (x * kc) / r.k), kDev: 0 };
    return { v: nuGuess(kc).map((x, i) => (i === NU.SEL ? kc * 0.0038 : x)), kDev: kc };
  }
  const r = nut100(e);
  return { v: r.v.map((x) => (x * g) / 100), kDev: r.q === "devine" ? (g * k) / 100 : 0 };
}
function nutAdd(a, b) { for (let i = 0; i < 7; i++) a.v[i] += b.v[i]; a.kDev += b.kDev; return a; }
const nutSum = (list) => (list || []).reduce((a, e) => nutAdd(a, nutOf(e)), { v: NU0(), kDev: 0 });
function nutDay(k) {
  const c = carryCache._nd || (carryCache._nd = {});
  return c[k] || (c[k] = nutSum(day(k).foods));
}

/* ---------- 2. eau du corps ----------
   Équations du modèle dynamique de K. Hall (NIH, Lancet 2011) :
     eau extracellulaire : dE/dt = [ ΔNa − 3000·E − 4000·(1 − G/Gb) ] / 3220        (Na en mg/j, E en litres)
     glycogène (muscles, foie) : dg/dt = [ kcal glucides − kb·(g/0,5)² ] / 4206      (g en kg, 2,7 g d'eau par g)
   ΔNa et Gb : par rapport à TES habitudes (médiane des 28 derniers jours notés). Manger comme d'habitude => 0. */
const NA_G = 393; // mg de sodium par g de sel
const WATER = { win: 28, warm: 10, minDays: 3 };
const nuFrom = (f) => (f && (f.custom || f.src === "off") ? okNu(f.nu) : null); // seulement ses produits : la base se retrouve par le nom
const med = (a) => { const s = a.slice().sort((x, y) => x - y), i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
// jour utilisable : assez de choses notées pour que le sel et les glucides aient un sens
const eatOk = (k) => { const d = S.days[k]; return !!d && d.foods.length > 0 && kcalSum(d.foods) >= 700; };
function habits(k) {
  const salt = [], carb = [];
  for (let i = 1; i <= WATER.win; i++) {
    const x = addDays(k, -i);
    if (eatOk(x)) { const v = nutDay(x).v; salt.push(v[NU.SEL]); carb.push(v[NU.G]); }
  }
  return salt.length >= WATER.minDays ? { salt: med(salt), carb: Math.max(60, med(carb)), n: salt.length } : null;
}
function waterStep(s, salt, carb, h) {
  const n = 8, dt = 1 / n, kb = h.carb * 4;
  for (let i = 0; i < n; i++) {
    s.eNa += (((salt - h.salt) * NA_G - 3000 * s.eNa) / 3220) * dt;
    s.eCi += ((-4000 * (1 - carb / h.carb) - 3000 * s.eCi) / 3220) * dt;
    s.g += ((carb * 4 - kb * (s.g / 0.5) ** 2) / 4206) * dt;
  }
}
const waterOut = (s) => { const carb = s.eCi + (s.g - 0.5) * 3.7; return { salt: s.eNa, carb, tot: s.eNa + carb }; };
// eau (kg) le matin du jour k
function waterAt(k) {
  const c = carryCache._w || (carryCache._w = {});
  if (c[k] !== undefined) return c[k];
  const h = habits(k);
  let out = null;
  if (h) {
    const s = { eNa: 0, eCi: 0, g: 0.5 };
    for (let i = WATER.warm; i >= 1; i--) {
      const x = addDays(k, -i), v = eatOk(x) ? nutDay(x).v : null; // jour pas noté : supposé comme d'habitude
      waterStep(s, v ? v[NU.SEL] : h.salt, v ? v[NU.G] : h.carb, h);
    }
    out = { ...waterOut(s), h, s };
    // jours pour revenir à la normale en remangeant comme d'habitude
    const f = { ...s }; let d = 0;
    while (Math.abs(waterOut(f).tot) > 0.2 && d < 10) { waterStep(f, h.salt, h.carb, h); d++; }
    out.back = d;
  }
  return (c[k] = out);
}
// eau ajoutée demain matin par UN plat, dans une journée normale par ailleurs (il remplace un tiers des apports habituels)
function plateWater(v) {
  const h = habits(addDays(cur, 1)) || { salt: 8, carb: 220 }, s = { eNa: 0, eCi: 0, g: 0.5 };
  waterStep(s, (h.salt * 2) / 3 + v[NU.SEL], (h.carb * 2) / 3 + v[NU.G], h);
  return waterOut(s).tot * waterGain().k;
}
/* ---- ton corps : réagit-il plus ou moins que la moyenne ? ----
   Coefficient appris sur tes pesées (poids sans sa pente ~ eau prévue), ramené vers 1 tant qu'il y a peu de données. */
function waterGain() {
  if (carryCache._gain) return carryCache._gain;
  const pts = weighIns().slice(-60).map((p) => ({ x: dayNum(p.k), y: p.w, w: waterAt(p.k) })).filter((p) => p.w);
  const out = { k: 1, n: pts.length };
  if (pts.length >= 6) {
    const det = (f) => { const ys = pts.map(f), mx = mean(pts.map((p) => p.x)), my = mean(ys); let a = 0, b = 0; pts.forEach((p, i) => { a += (p.x - mx) * (ys[i] - my); b += (p.x - mx) ** 2; }); const s = b ? a / b : 0; return ys.map((y, i) => y - my - s * (pts[i].x - mx)); };
    const dy = det((p) => p.y), dw = det((p) => p.w.tot);
    let sxy = 0, sxx = 0;
    dw.forEach((x, i) => { sxy += x * dy[i]; sxx += x * x; });
    const L = 1.3;
    out.raw = sxx ? sxy / sxx : null;
    out.k = Math.max(0.2, Math.min(1.6, (sxy + L) / (sxx + L)));
    // corriger les pesées seulement si ça les rend vraiment plus régulières (10 pesées ou plus)
    const sq = (f) => dy.reduce((a, y, i) => a + f(y, i) ** 2, 0);
    out.on = pts.length >= 10 && sq((y, i) => y - out.k * dw[i]) < 0.94 * sq((y) => y);
  }
  return (carryCache._gain = out);
}
const waterKg = (k) => { const w = waterAt(k); return w ? w.tot * waterGain().k : 0; };
// pesée sans l'eau du sel et des glucides : sert à la tendance, à la prévision et à la vraie dépense
// (dès que tes pesées montrent que la correction les rend plus régulières ; sinon la pesée telle quelle)
const dryWeight = (p) => (waterGain().on ? p.w - waterKg(p.k) : p.w);

/* ---------- 3. explication du poids ---------- */
// graisse prise (+) ou perdue (−) entre le matin de a et le matin de b, d'après les calories.
// Jours sans repas noté : comptés comme la moyenne des autres s'ils sont peu nombreux ; null si on ne peut pas savoir.
function fatBetween(a, b) {
  let sum = 0, n = 0, tot = 0;
  for (let k = a; k < b; k = addDays(k, 1)) {
    tot++;
    if (!eatOk(k)) continue;
    const c = calc(k); if (!c) return null;
    sum += (c.eaten - c.burned) / KG_KCAL; n++;
  }
  return n && n / tot >= 0.6 ? { kg: (sum / n) * tot, n, tot } : null;
}
function explainWeight(a, b) {
  const wa = S.days[a] && S.days[a].weight, wb = S.days[b] && S.days[b].weight;
  if (!wa || !wb || !S.profile) return null;
  const w0 = waterAt(a), w1 = waterAt(b), g = waterGain().k, f = fatBetween(a, b);
  const has = !!w1, z = { salt: 0, carb: 0 }, p0 = w0 || z, p1 = w1 || z;
  const o = { a, b, wa, wb, dw: wb - wa, fat: f ? f.kg : null, fatN: f, water: has, salt: (p1.salt - p0.salt) * g, carb: (p1.carb - p0.carb) * g, w1 };
  o.eau = o.salt + o.carb;
  o.rest = o.dw - (o.fat || 0) - o.eau;
  return o;
}
// pesée du jour k comparée à la précédente (10 jours au plus)
function explainDay(k) {
  const prev = weighIns().filter((p) => p.k < k && p.k >= addDays(k, -10)).pop();
  return prev ? explainWeight(prev.k, k) : null;
}
const kgS = (v, d = 1) => { const p = 10 ** d, x = Math.round(v * p) / p; return `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d })} kg`; };
// kg de graisse : au centième tant que c'est petit (une journée = quelques dizaines de grammes)
const fatS = (v) => (Math.abs(v) < 0.95 ? `${v >= 0.005 ? "+" : v <= -0.005 ? "−" : ""}${Math.round(Math.abs(v) * 100) * 10} g` : kgS(v));
// ce qui a apporté le plus de sel (ou de glucides) un jour donné
function topFood(k, i) {
  const l = day(k).foods.map((e) => ({ n: e.n, v: nutOf(e).v[i] })).sort((x, y) => y.v - x.v);
  return l[0] && l[0].v > 0 ? l[0] : null;
}
function whyRows(o) {
  const rows = [["Graisse", o.fat, "var(--pink)", o.fat == null ? "" : "calories mangées − brûlées"],
    ["Eau · sel", o.water ? o.salt : null, "var(--blue)", "le sel retient l'eau"],
    ["Eau · glucides", o.water ? o.carb : null, "var(--teal)", "stockés avec de l'eau"],
    ["Reste", o.rest, "var(--faint)", "digestion, boisson"]];
  const m = Math.max(0.4, ...rows.map((r) => Math.abs(r[1] || 0)));
  return `<div class="why">${rows.map(([n, v, c, t], i) => {
    const w = v == null ? 0 : Math.max(1.2, (Math.abs(v) / m) * 50);
    return `<div class="wr"><div class="wn"><b>${n}</b><small>${t}</small></div><div class="wb"><i style="${v < 0 ? "right" : "left"}:50%;width:${w.toFixed(1)}%;background:${c}"></i></div><b class="wv">${v == null ? "?" : i ? kgS(v) : fatS(v)}</b></div>`;
  }).join("")}</div>`;
}
// titre + phrase simple pour l'écart entre deux pesées consécutives
function whyText(o) {
  const v = Math.abs(o.dw), up = o.dw > 0, days = dayNum(o.b) - dayNum(o.a), y = addDays(o.b, -1);
  const since = days === 1 ? "depuis hier" : `en ${days} jours`;
  let t, s = "";
  if (v < 0.15) t = `Poids stable ${since}`;
  else if (up) t = o.fat == null ? `${kgS(o.dw)} ${since}` : o.fat <= 0.03 ? `${kgS(o.dw)}, mais pas de graisse` : `${kgS(o.dw)}, dont ${fatS(o.fat).replace("+", "")} de graisse`;
  else t = o.fat != null && o.fat < 0 ? `${kgS(o.dw)}, dont ≈ ${fatS(o.fat).replace("−", "")} de graisse` : `${kgS(o.dw)} ${since}`;
  if (o.fat == null) s = "Des repas ne sont pas notés sur cette période : je ne peux pas dire combien de graisse. ";
  else if (up && v >= 0.15) s = `Pour prendre ${fmt1(v)} kg de graisse, il aurait fallu manger ${fmt(v * KG_KCAL)} kcal de plus que ta dépense. `;
  if (o.water && Math.abs(o.eau) >= 0.15) {
    s += o.eau > 0 ? `Ton corps retient ≈ ${fmt1(o.eau)} kg d'eau en plus.` : `Tu as rendu ≈ ${fmt1(-o.eau)} kg d'eau.`;
    const n = eatOk(y) ? nutDay(y).v : null, h = o.w1.h;
    if (n && o.eau > 0) {
      const salty = n[NU.SEL] > h.salt * 1.1, sweet = n[NU.G] > h.carb * 1.1, tf = topFood(y, salty ? NU.SEL : NU.G);
      if (salty || sweet) s += ` Hier : ${[salty ? `${fmt1(n[NU.SEL])} g de sel (d'habitude ${fmt1(h.salt)})` : "", sweet ? `${fmt(n[NU.G])} g de glucides (d'habitude ${fmt(h.carb)})` : ""].filter(Boolean).join(" et ")}${tf ? `, surtout « ${tf.n} »` : ""}.`;
    }
    if (o.eau > 0 && o.w1.back > 0) s += ` Ça repart en ≈ ${o.w1.back} jour${o.w1.back > 1 ? "s" : ""} en mangeant comme d'habitude.`;
  } else if (v >= 0.3 && Math.abs(o.rest) >= 0.3) s += "Ni le sel ni les glucides ne l'expliquent : plutôt la digestion, l'heure du dîner ou ce que tu as bu.";
  if (o.fat != null && o.water && Math.abs(o.eau) >= 0.15 && v >= 0.3 && Math.abs(o.rest) >= 0.4 && o.rest > 0 === up)
    s += ` Le reste (≈ ${fmt1(Math.abs(o.rest))} kg) : surtout ${up ? "le repas pas encore digéré et ce que tu as bu" : "la digestion et ce que tu as bu"}.`;
  if (!o.water) s += "Note 3 jours de repas complets pour que je calcule l'eau du sel et des glucides.";
  return { t, s: s.trim() };
}
// poids attendu demain matin : tendance + graisse du jour + eau du jour (une fois la journée presque finie, sinon ça ne veut rien dire)
function tomorrowScale() {
  const t = today(), k1 = addDays(t, 1), c0 = calc(t);
  if (!c0 || (c0.eaten < c0.goal * 0.75 && nowMin() < 21 * 60)) return null;
  const last = weighIns().filter((p) => p.k <= t && p.k >= addDays(t, -4)).pop();
  if (!last || !eatOk(t) || weighIns().length < 5) return null;
  const tr = weightTrend(), f = fatBetween(last.k, k1), w = waterAt(k1);
  if (!f || !w) return null;
  const res = weighIns().slice(-21).map((p) => dryWeight(p) - tr[p.k]);
  const sd = Math.max(0.3, Math.sqrt(mean(res.map((x) => x * x)))), eau = waterKg(k1), c = calc(t);
  return { w: tr[last.k] + f.kg + eau, sd, eau, fat: (c.eaten - c.burned) / KG_KCAL };
}
function tomorrowHtml() {
  const f = tomorrowScale(); if (!f) return "";
  return `<div class="tmr"><span class="muted">Demain sur la balance</span><b>≈ ${fmt1(f.w)} kg</b><small>entre ${fmt1(f.w - f.sd)} et ${fmt1(f.w + f.sd)} · graisse ${fatS(f.fat)} aujourd'hui · eau ${kgS(f.eau)}</small></div>`;
}
function renderWhy() {
  const el = $("whyCard"), o = S.profile ? explainDay(cur) : null, tm = S.profile && cur === today() ? tomorrowHtml() : "";
  el.style.display = o || tm ? "" : "none";
  if (!o && !tm) { el.innerHTML = ""; return; }
  const x = o && whyText(o);
  el.innerHTML = `<h2>Ton poids expliqué</h2>${o ? `<p class="why-t">${esc(x.t)}</p>${whyRows(o)}<p class="help">${esc(x.s)}</p>` : ""}${tm}`;
}

/* ---------- affichage des nutriments ---------- */
// repères par jour : OMS / Anses ; protéines : 1,6 g par kg de poids de forme (garder le muscle pendant la perte)
function nutGoals() {
  const p = S.profile; if (!p) return null;
  const c = calc(today()), ref = Math.min(c.w, 25 * (p.height / 100) ** 2);
  return { prot: Math.round((ref * 1.6) / 5) * 5, sel: 5, fib: 30, suc: 100, sat: Math.round((c.goal * 0.1) / 9) };
}
const gS = (x) => (x < 9.95 ? fmt1(x) : fmt(x));
const nutLine = (v) => `Prot. ${gS(v[NU.P])} g · Gluc. ${gS(v[NU.G])} g · Lip. ${gS(v[NU.L])} g · Sel ${fmt1(v[NU.SEL])} g`;
function nutHtml(n) {
  const v = n.v, G = nutGoals(), kP = v[NU.P] * 4, kG = v[NU.G] * 4, kL = v[NU.L] * 9, t = kP + kG + kL || 1;
  const col = (l, g, k, c, sub) => `<div><span class="lab"><i style="background:${c}"></i>${l}</span><b>${gS(g)} <small>g</small></b><em>${sub || `${Math.round((k / t) * 100)} % des kcal`}</em></div>`;
  const row = (l, x, max, min) => {
    const lim = max || min, over = max && x > max * 1.05, pc = Math.min(100, (x / lim) * 100);
    return `<div class="nl"><span>${l}</span><div class="nb"><i style="width:${pc.toFixed(1)}%;background:${over ? "var(--warn)" : min && x < min ? "var(--faint)" : "var(--accent)"}"></i></div><b>${gS(x)} <small>/ ${max ? "max " : ""}${lim} g</small></b></div>`;
  };
  return `<div class="mbar"><i style="flex:${kP / t};background:var(--purple)"></i><i style="flex:${kG / t};background:var(--teal)"></i><i style="flex:${kL / t};background:var(--warn)"></i></div>
    <div class="stats nst">${col("Protéines", v[NU.P], kP, "var(--purple)", G ? `vise ${G.prot} g` : "")}${col("Glucides", v[NU.G], kG, "var(--teal)")}${col("Lipides", v[NU.L], kL, "var(--warn)")}</div>
    ${G ? `<div class="nls">${row("Sel", v[NU.SEL], G.sel)}${row("Sucres", v[NU.SU], G.suc)}${row("Gras saturés", v[NU.SA], G.sat)}${row("Fibres", v[NU.F], 0, G.fib)}</div>` : ""}`;
}
function renderNut() {
  const el = $("nutCard"), foods = day(cur).foods;
  el.style.display = foods.length ? "" : "none";
  if (!foods.length) { el.innerHTML = ""; return; }
  const n = nutDay(cur), tot = kcalSum(foods);
  el.innerHTML = `<h2>Nutriments</h2>${nutHtml(n)}${n.kDev > tot * 0.25 ? `<p class="help">${fmt(n.kDev)} kcal sans détail connu (calories directes ou aliment inconnu) : comptées comme un repas moyen.</p>` : ""}`;
}
// Mois : moyenne par jour des nutriments + poids expliqué de la 1re à la dernière pesée
function renderNutMonth(data) {
  const ds = data.filter((x) => x.d && eatOk(x.k) && x.k < today()), el = $("mNut");
  $("mNutCard").style.display = ds.length ? "" : "none";
  if (ds.length) {
    const s = ds.reduce((a, x) => nutAdd(a, nutDay(x.k)), { v: NU0(), kDev: 0 });
    el.innerHTML = nutHtml({ v: s.v.map((x) => x / ds.length) });
  }
  const ws = data.filter((x) => x.d && x.d.weight), o = S.profile && ws.length > 1 ? explainWeight(ws[0].k, ws[ws.length - 1].k) : null;
  $("mWhy").innerHTML = o && dayNum(o.b) - dayNum(o.a) >= 3
    ? `<div class="lbl">D'où viennent ces ${kgS(o.dw)}</div>${whyRows(o)}${o.fatN && o.fatN.n < o.fatN.tot ? `<p class="help">${o.fatN.tot - o.fatN.n} jour${o.fatN.tot - o.fatN.n > 1 ? "s" : ""} sans repas noté, compté${o.fatN.tot - o.fatN.n > 1 ? "s" : ""} comme ta moyenne.</p>` : ""}` : "";
}
// feuille de vérification : nutriments du plat + eau attendue demain
function plateNut(items) {
  const n = nutSum(items), w = plateWater(n.v);
  return { line: nutLine(n.v), water: w >= 0.25 ? `Plat ${[n.v[NU.SEL] >= 3 ? "salé" : "", n.v[NU.G] >= 80 ? "riche en glucides" : ""].filter(Boolean).join(" et ") || "copieux"} : demain la balance peut monter de ≈ ${fmt1(w)} kg. C'est de l'eau, pas de la graisse.` : "" };
}
