"use strict";

/* ---------- stockage ---------- */
const KEY = "suivi-calories-v1";
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && typeof d === "object") return { profile: null, days: {}, custom: [], ...d };
  } catch (e) {}
  return { profile: null, days: {}, custom: [] };
}
let S = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(S));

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
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 1800);
}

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

/* ---------- calculs ---------- */
const MET = { muscu: 5, cardio: 7, intense: 9 };
const SPORT_NAME = { muscu: "musculation", cardio: "cardio", intense: "HIIT" };

function weightAt(k) {
  let w = null, best = "";
  for (const [d, v] of Object.entries(S.days)) if (v.weight && d <= k && d > best) { best = d; w = v.weight; }
  return w || S.profile.weight;
}

function calc(k) {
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
  const goal = Math.min(p.goal || baseLimit, limit);
  const eaten = d.foods.reduce((s, e) => s + (e.g * e.k100) / 100, 0);
  const burned = maint + act; // dépense totale estimée de la journée
  return { w, bmr, maint, deficit, stepsK, sportK, act, baseLimit, limit, goal, eaten, burned };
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
  else { cls = "bad"; color = "var(--bad)"; msg = `✕ Limite dépassée de ${fmt(c.eaten - c.limit)} kcal.`; }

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

  const parts = [];
  if (c.stepsK) parts.push(`pas : ${fmt(c.stepsK)} kcal`);
  if (c.sportK) parts.push(`sport : ${fmt(c.sportK)} kcal`);
  $("actDetail").textContent = parts.length
    ? `Calories brûlées en plus : ${parts.join(" · ")}` + (S.profile.eatBack ? " (ajoutées à ta limite)" : " (non ajoutées à ta limite)")
    : "";
}

function renderMeal() {
  const d = day(cur);
  const el = $("mealList");
  if (!d.foods.length) { el.innerHTML = `<div class="empty">Aucun aliment noté.</div>`; return; }
  const total = d.foods.reduce((s, e) => s + (e.g * e.k100) / 100, 0);
  el.innerHTML = d.foods.map((e, i) => `
    <div class="it">
      <div class="n daylink" data-edit="${i}"><div>${esc(e.n)}</div><div class="small muted">${fmt1(e.g)} g · ${fmt(e.k100)} kcal/100 g</div></div>
      <div class="v">${fmt((e.g * e.k100) / 100)} kcal</div>
      <button data-del="${i}" aria-label="Supprimer">✕</button>
    </div>`).join("") +
    `<div class="it"><div class="n"><b>Total</b></div><div class="v">${fmt(total)} kcal</div><button style="visibility:hidden">✕</button></div>`;
}
$("mealList").addEventListener("click", (ev) => {
  const d = day(cur, true);
  const del = ev.target.closest("[data-del]");
  if (del) { d.foods.splice(+del.dataset.del, 1); save(); renderMeal(); renderBudget(); return; }
  const ed = ev.target.closest("[data-edit]");
  if (ed) {
    const e = d.foods[+ed.dataset.edit];
    const v = num(prompt(`Nouvelle quantité pour « ${e.n} » (g)`, String(e.g).replace(".", ",")));
    if (v && v > 0) { e.g = v; save(); renderMeal(); renderBudget(); }
  }
});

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

/* ---- ajout d'aliment ---- */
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
  $("preview").textContent = p ? `${fmt((p.g * p.k100) / 100)} kcal` : "– kcal";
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
  renderMeal(); renderBudget();
  toast(`${p.n} ajouté`);
};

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
  const ws = data.filter((x) => x.d && x.d.weight);
  if (ws.length >= 2) {
    const diff = ws[ws.length - 1].d.weight - ws[0].d.weight;
    $("mWeight").textContent = `${fmt1(ws[0].d.weight)} → ${fmt1(ws[ws.length - 1].d.weight)} kg (${diff <= 0 ? "−" : "+"}${fmt1(Math.abs(diff))})`;
  } else if (ws.length === 1) $("mWeight").textContent = `${fmt1(ws[0].d.weight)} kg`;
  else $("mWeight").textContent = "pas encore de pesée";

  renderChart(data);

  const rows = data.filter((x) => x.d && (x.tracked || x.d.steps || x.d.sportH || x.d.weight)).reverse();
  $("monthList").innerHTML = rows.length ? rows.map((x) => {
    const over = x.c && x.tracked && x.c.eaten > x.c.limit;
    const bits = [];
    if (x.d.steps) bits.push(`${fmt(x.d.steps)} pas`);
    if (x.d.sportH) bits.push(`${fmt1(x.d.sportH)} h ${SPORT_NAME[x.d.sportType || "muscu"]}`);
    if (x.d.weight) bits.push(`${fmt1(x.d.weight)} kg`);
    const dl = parseIso(x.k).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" });
    return `<div class="it daylink" data-day="${x.k}">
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
  renderCalc();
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
  };
  // nouveau poids saisi => pesée du jour
  if (!old || old.weight !== weight) day(today(), true).weight = weight;
  save(); renderCalc(); toast("Profil enregistré");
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
  try {
    const d = JSON.parse(await f.text());
    if (!d || typeof d.days !== "object") throw new Error();
    if (!confirm("Remplacer toutes les données actuelles par ce fichier ?")) return;
    S = { profile: null, days: {}, custom: [], ...d }; save();
    toast("Données importées"); renderProfile();
  } catch (e) { toast("Fichier invalide"); }
  ev.target.value = "";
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
