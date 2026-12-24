"use strict";

/* ============================================================
   ai.js — « Plat en photo » : reconnaissance d'un repas via Groq
   (API compatible OpenAI, appelée directement depuis le téléphone
   avec la clé de l'utilisateur). Expose window.AI (cf. CONTRAT.md).
   ============================================================ */
(function () {
  const STORE = "suivi-calories-ai"; // réglages séparés des données (jamais exportés)
  const API = "https://api.groq.com/openai/v1";
  const DEFAULT_MODEL = "qwen/qwen3.8-27b"; // seul modèle Groq avec vision (déc. 2026)
  const RECIPE_MODEL = "openai/gpt-oss-120b"; // recettes (texte seul) : plus fort en cuisine, quota séparé
  // Gemini (Google, offre gratuite) : plus précis sur les photos de repas -> utilisé en premier, Groq en secours
  const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/openai";
  const GEMINI_MODEL = "gemini-3.8-flash";
  // 3.8 est parfois saturé (lent) : délai max, puis 3.6 (rapide), puis Groq
  // qualité maximale : 3.8 a jusqu'à 100 s (saturé parfois), puis 3.6, puis Groq
  // offre gratuite : 20 analyses par jour et par modèle -> la chaîne passe au suivant (refus instantané) quand l'un est épuisé
  const GEMINI_MODELS = [["gemini-3.8-flash", 100000], ["gemini-3.7-flash", 45000], ["gemini-3.6-flash", 45000], ["gemini-3.5-flash", 40000], ["gemini-3.1-flash-lite", 30000]];
  // clé Gemini intégrée (app privée, offre gratuite sans facturation) : brouillée pour ne pas être lue telle quelle
  const BUILTIN_GKEY = (() => { try { return atob(["d0lnU0ZpREdG","ZElMVkV4S3Nu","TkdDMXE5SDhZ","eHY0SnlWbm5J","WElzZUE1V0s2","TlI4YkEuUUE="].join("")).split("").reverse().join(""); } catch (e) { return ""; } })();
  // délais : 60 s par analyse, 15 s pour le test de clé (dans CFG pour les tests)
  const MAX_SIDE = 1280; // Groq (secours) : côté max de la photo envoyée (px), 2 048 tokens par image
  const JPEG_Q = 0.82;
  // Gemini : photo en pleine résolution pour lire étiquettes, tableaux nutritionnels et écran de balance
  // (4096 px max : limite de taille des canvas de Safari iPhone ; ≈ 5 Mo max par photo, 20 Mo par requête chez Gemini)
  const FULL_SIDE = 4096, FULL_Q = 0.92, FULL_MAX = 5200000;
  const MAX_ITEMS = 8;
  // réglages d'appel (modifiables pour les tests via AI._t.CFG)
  // effort "none" : ~1,5 s et ~270 tokens de sortie par photo. L'offre gratuite Groq limite la SORTIE à
  // 1 000 tokens/minute (OTPM) : avec "low" (~1 000 tokens dont ~700 de réflexion) une 2e analyse dans la
  // minute serait refusée. Le champ "analyse" du JSON sert de courte réflexion à la place.
  const CFG = { geminiEffort: "high", geminiTokens: 24000, effort: "none", maxTokensNone: 950, maxTokens: 2500, recipeTokens: 4000, retryWaitMax: 25, timeoutMs: 150000, testTimeoutMs: 15000 };

  /* ---------- petits utilitaires ---------- */
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);
  const normTxt = (s) => String(s).toLowerCase().replace(/œ/g, "oe").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  function clip(s, n) {
    s = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
  }
  function toNum(v) {
    if (typeof v === "number") return v;
    const m = String(v == null ? "" : v).replace(/\s/g, "").replace(",", ".").match(/-?\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : NaN;
  }
  // erreur « utilisateur » : message français prêt à afficher
  function fail(msg, extra) {
    const e = new Error(msg);
    e.isAI = true;
    if (extra) Object.assign(e, extra);
    return e;
  }
  function abortError() {
    const e = new Error("Analyse annulée.");
    e.name = "AbortError";
    return e;
  }
  function sleep(ms, signal) {
    return new Promise((ok, ko) => {
      if (signal && signal.aborted) return ko(abortError());
      const t = setTimeout(() => { if (signal) signal.removeEventListener("abort", stop); ok(); }, ms);
      function stop() { clearTimeout(t); ko(abortError()); }
      if (signal) signal.addEventListener("abort", stop, { once: true });
    });
  }

  /* ---------- réglages ---------- */
  function readStore() {
    try {
      const o = JSON.parse(localStorage.getItem(STORE));
      return isObj(o) ? o : {};
    } catch (e) { return {}; }
  }
  // tolère un copier-coller approximatif : espaces, retours à la ligne, guillemets, « Bearer »
  const cleanKey = (k) => String(k == null ? "" : k).replace(/^\s*bearer\s+/i, "").replace(/["'«»\s]/g, "");
  const cleanModel = (m) => String(m == null ? "" : m).trim();
  const isDemoKey = (k) => k.toLowerCase() === "demo";

  // key = clé Groq (gsk_…), gkey = clé Gemini (AIza…) ; une clé collée dans le mauvais champ est rangée au bon endroit
  function getSettings() {
    const o = readStore();
    let key = cleanKey(o.key), gkey = cleanKey(o.gkey);
    if (/^(AIza|AQ.)/.test(key) && !gkey) { gkey = key; key = ""; }
    if (!gkey) gkey = BUILTIN_GKEY; // rien à saisir : la clé intégrée sert par défaut
    return { key, gkey, model: DEFAULT_MODEL }; // modèles fixés dans le code, pas réglables
  }
  // clé absente (undefined) => clé actuelle conservée
  function setSettings(s) {
    s = isObj(s) ? s : {};
    const o = readStore();
    let key = s.key === undefined ? cleanKey(o.key) : cleanKey(s.key);
    let gkey = s.gkey === undefined ? cleanKey(o.gkey) : cleanKey(s.gkey);
    if (/^(AIza|AQ.)/.test(key)) { if (!gkey || s.gkey === undefined) gkey = key; key = s.key === undefined ? "" : /^(AIza|AQ.)/.test(cleanKey(o.key)) ? "" : cleanKey(o.key); }
    if (/^gsk_/.test(gkey)) { key = gkey; gkey = ""; }
    try { localStorage.setItem(STORE, JSON.stringify({ key, gkey })); } catch (e) {}
    return getSettings();
  }
  const hasKey = () => { const s = getSettings(); return !!(s.key || s.gkey); };
  const isDemo = () => { const s = getSettings(); return isDemoKey(s.gkey || s.key); };
  // fournisseurs à essayer, dans l'ordre : Gemini (si clé) puis Groq (si clé)
  function chain(st, groqModel) {
    const c = [];
    if (st.gkey) for (const [model, ms] of GEMINI_MODELS) c.push({ prov: "gemini", name: "Gemini", api: GEMINI_API, key: st.gkey, model, ms });
    if (st.key) c.push({ prov: "groq", name: "Groq", api: API, key: st.key, model: groqModel || st.model });
    return c;
  }
  // essaie chaque fournisseur ; passe au suivant si le premier échoue (quota, panne, clé refusée…)
  async function run(st, content, dl, extra, groqModel) {
    const c = chain(st, groqModel);
    let last = null;
    for (let i = 0; i < c.length; i++) {
      // délai propre à ce modèle (sauf le dernier, qui a tout le temps restant)
      const sub = c[i].ms && i < c.length - 1 ? deadline(dl.signal, Math.min(c[i].ms, dl.left())) : null;
      try {
        const r = await complete(c[i], content, sub || dl, extra);
        r.model = c[i].model; r.prov = c[i].prov;
        if (last) r.fallback = last.message;
        return r;
      } catch (e0) {
        const e = sub ? sub.error(e0) : e0;
        if ((dl.signal && dl.signal.aborted) || (e && e.name === "AbortError") || i === c.length - 1 || dl.left() < 10000) throw e;
        last = e;
      } finally { if (sub) sub.done(); }
    }
    throw last || fail(NO_KEY, { code: "no_key" });
  }

  const NO_KEY = "Aucune clé IA enregistrée. Ajoute ta clé Gemini (gratuite sur aistudio.google.com/apikey) dans Profil → IA photo.";

  /* ---------- délai + annulation ---------- */
  // combine le signal de l'appelant et un délai maximal
  function deadline(outer, ms) {
    const ctl = new AbortController();
    let timedOut = false;
    const t0 = Date.now();
    const onAbort = () => ctl.abort();
    if (outer) {
      if (outer.aborted) ctl.abort();
      else outer.addEventListener("abort", onAbort, { once: true });
    }
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, ms);
    return {
      signal: ctl.signal,
      left: () => ms - (Date.now() - t0),
      error(e) {
        if (outer && outer.aborted) return abortError();
        if (e && e.isAI) return e;
        if (timedOut) return fail(`L'IA n'a pas répondu à temps (plus de ${Math.round(ms / 1000)} s). Réessaie, idéalement avec une meilleure connexion.`, { code: "timeout" });
        if (e && e.name === "AbortError") return abortError();
        return fail("Erreur inattendue pendant l'analyse" + (e && e.message ? " : " + e.message : "."), { code: "unexpected" });
      },
      done() {
        clearTimeout(timer);
        if (outer) outer.removeEventListener("abort", onAbort);
      },
    };
  }
  // fetch avec traduction des erreurs réseau -> { status, ok, text }
  function netError(e) {
    if (e && e.name === "AbortError") return e;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return fail("Pas de connexion internet. Vérifie le réseau puis réessaie.", { code: "offline" });
    return fail("Impossible de joindre l'IA (problème de réseau). Vérifie ta connexion puis réessaie.", { code: "network" });
  }
  async function net(url, init) {
    try {
      const res = await fetch(url, init);
      return { status: res.status, ok: res.ok, text: await res.text() };
    } catch (e) {
      throw netError(e);
    }
  }

  /* ---------- erreurs de l'API Groq ---------- */
  // « Please try again in 1m2.5s » -> secondes
  function retryAfter(msg) {
    const m = /try again in\s+([\dhms.]+)/i.exec(msg);
    if (!m) return null;
    let s = 0, found = false;
    m[1].replace(/(\d+(?:\.\d+)?)(ms|h|m|s)/g, (_, v, u) => {
      found = true;
      s += parseFloat(v) * (u === "h" ? 3600 : u === "m" ? 60 : u === "ms" ? 0.001 : 1);
    });
    return found ? s : null;
  }
  const fmtWait = (s) => (s <= 90 ? `${Math.max(1, Math.ceil(s))} s` : `${Math.ceil(s / 60)} min`);

  // -> { error, wait, daily, param, failed }
  function apiError(status, text, model, prov) {
    if (prov === "gemini") return geminiError(status, text, model);
    let j = null;
    try { j = JSON.parse(text); } catch (e) {}
    const er = isObj(j) ? (isObj(j.error) ? j.error : j) : {};
    const raw = String(er.message || (typeof j?.error === "string" ? j.error : "") || text || "").slice(0, 400);
    const code = String(er.code || er.type || "");
    const low = raw.toLowerCase();
    const info = { wait: retryAfter(raw), daily: /per day|\(tpd\)|\(rpd\)|daily/i.test(raw), param: null, failed: er.failed_generation || null };
    const E = (msg, c) => fail(msg, { status, code: c || code, detail: raw });

    if (status === 401 || code === "invalid_api_key")
      info.error = E("Clé API Groq refusée. Vérifie-la dans Profil (elle commence par « gsk_ ») ou crée-en une nouvelle sur console.groq.com/keys.", "invalid_key");
    else if (status === 403)
      info.error = E("Groq refuse l'accès avec cette clé (compte restreint ou désactivé). Vérifie ton compte sur console.groq.com.", "forbidden");
    else if (status === 404 || code === "model_not_found" || /model.*(does not exist|not found|decommissioned)/i.test(raw))
      info.error = E(`Le modèle IA « ${model} » n'est plus disponible chez Groq : l'app doit être mise à jour.`, "model_not_found");
    else if (status === 402 || /insufficient|billing|credit|balance/i.test(code))
      info.error = E("Crédit Groq épuisé ou paiement requis. Vérifie ton compte sur console.groq.com/settings/billing.", "quota");
    else if (status === 429 || code === "rate_limit_exceeded") {
      if (info.daily) info.error = E("Limite quotidienne gratuite de Groq atteinte. Réessaie demain (ou passe à l'offre payante sur console.groq.com).", "quota_day");
      else info.error = E(`Trop de demandes envoyées à Groq en peu de temps (limite de l'offre gratuite). Patiente ${info.wait ? fmtWait(info.wait) : "une minute"} puis réessaie.`, "rate_limit");
    } else if (status === 413) {
      if (/token|tpm|rate/i.test(raw)) info.error = E("Demande trop grosse pour la limite par minute de l'offre gratuite Groq. Patiente une minute puis réessaie.", "rate_limit");
      else info.error = E("Photo trop lourde pour Groq. Réessaie avec une autre photo.", "too_large");
    } else if (status === 498 || status >= 500)
      info.error = E("Groq est momentanément surchargé ou indisponible. Réessaie dans un instant.", "server");
    else if (code === "json_validate_failed")
      info.error = E("Réponse de l'IA illisible. Réessaie.", "bad_response");
    else if (status === 400 && (info.param = paramOf(raw)))
      info.error = E(`Groq a refusé un réglage de la demande (${clip(raw, 140)}).`, "bad_param");
    // modèle texte seul à qui on envoie une photo (Groq répond « messages[0].content must be a string »)
    else if (/content must be a string/i.test(raw) || (/image|vision|multimodal/i.test(raw) && /(not support|unsupported|does not accept|only text|text-only)/i.test(raw)))
      info.error = E(`Le modèle IA « ${model} » ne sait plus lire les photos : l'app doit être mise à jour.`, "no_vision");
    else if (/image/i.test(low) && /(size|large|resolution|pixel|decode|invalid|format|corrupt)/i.test(low))
      info.error = E("Groq n'a pas pu lire cette photo. Réessaie avec une autre photo (JPEG ou PNG).", "bad_image");
    else
      info.error = E("Groq a refusé la demande" + (raw ? ` (${clip(raw, 140)})` : ` (erreur ${status})`) + ".", "api_" + status);
    return info;
  }
  // erreurs de Gemini (format { error: { code, message, status } }, parfois dans un tableau)
  function geminiError(status, text, model) {
    let j = null;
    try { j = JSON.parse(text); } catch (e) {}
    if (Array.isArray(j)) j = j[0];
    const er = isObj(j) && isObj(j.error) ? j.error : {};
    const raw = String(er.message || text || "").slice(0, 400);
    const st = String(er.status || "");
    const info = { wait: null, daily: false, param: null, failed: null };
    const m = /retry in\s+([\d.]+)s/i.exec(raw) || /"retryDelay":\s*"(\d+)s"/.exec(text);
    if (m) info.wait = parseFloat(m[1]);
    info.daily = /per ?day|PerDay|daily/i.test(text);
    const E = (msg, c) => fail(msg, { status, code: c, detail: raw });
    if (/api key not valid|API_KEY_INVALID|invalid api key/i.test(text) || status === 401)
      info.error = E("Clé Gemini refusée. Vérifie-la dans Profil (elle commence par « AIza » ou « AQ. ») ou crées-en une sur aistudio.google.com/apikey.", "invalid_key");
    else if (status === 403 || st === "PERMISSION_DENIED")
      info.error = E("Gemini refuse l'accès avec cette clé (API non activée ou pays non pris en charge).", "forbidden");
    else if (status === 404 || st === "NOT_FOUND")
      info.error = E(`Le modèle IA « ${model} » n'est plus disponible chez Gemini : l'app doit être mise à jour.`, "model_not_found");
    else if (status === 429 || st === "RESOURCE_EXHAUSTED") {
      if (info.daily || info.wait == null) info.error = E("Limite gratuite de Gemini atteinte pour le moment. Réessaie plus tard.", "quota_day");
      else info.error = E(`Trop de demandes envoyées à Gemini. Patiente ${fmtWait(info.wait)} puis réessaie.`, "rate_limit");
    } else if (status >= 500)
      info.error = E("Gemini est momentanément surchargé ou indisponible. Réessaie dans un instant.", "server");
    else if (status === 400 && (info.param = paramOf(raw)))
      info.error = E(`Gemini a refusé un réglage de la demande (${clip(raw, 140)}).`, "bad_param");
    else
      info.error = E("Gemini a refusé la demande" + (raw ? ` (${clip(raw, 140)})` : ` (erreur ${status})`) + ".", "api_" + status);
    return info;
  }
  // paramètre optionnel refusé par le modèle -> on pourra s'en passer
  function paramOf(raw) {
    if (/reasoning/i.test(raw)) return "reasoning";
    if (/json_schema|schema|strict/i.test(raw)) return "schema";
    if (/response_format|json/i.test(raw)) return "json";
    if (/temperature|max_completion_tokens|max_tokens/i.test(raw)) return "sampling";
    return null;
  }

  /* ---------- appel du modèle ---------- */
  const SCHEMA = {
    type: "object",
    properties: {
      analyse: { type: "string" },
      food: { type: "boolean" },
      balance: { type: "number" },
      name: { type: "string" },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            n: { type: "string" }, g: { type: "number" }, k100: { type: "number" },
            prot: { type: "number" }, gluc: { type: "number" }, sucres: { type: "number" }, lip: { type: "number" }, sat: { type: "number" }, fib: { type: "number" }, sel: { type: "number" },
            brand: { type: "string" }, ean: { type: "string" }, src: { type: "string", enum: ["etiquette", "estimation"] },
          },
          required: ["n", "g", "k100", "prot", "gluc", "sucres", "lip", "sat", "fib", "sel", "brand", "ean", "src"],
          additionalProperties: false,
        },
      },
      confidence: { type: "string", enum: ["haute", "moyenne", "basse"] },
      note: { type: "string" },
    },
    required: ["analyse", "food", "balance", "name", "items", "confidence", "note"],
    additionalProperties: false,
  };

  // paramètres de raisonnement selon la famille de modèle (Groq)
  function reasoningParams(model, effort) {
    if (/gemini/i.test(model)) return { reasoning_effort: CFG.geminiEffort };
    if (/qwen3/i.test(model)) return { reasoning_effort: effort, reasoning_format: "hidden" };
    if (/gpt-oss/i.test(model)) return { reasoning_effort: "low", include_reasoning: false };
    return {};
  }

  function buildBody(model, content, f) {
    const b = { model, messages: [{ role: "user", content }] };
    if (f.sampling && /gemini/i.test(model)) {
      // Gemini 3 : température par défaut recommandée ; la réflexion compte dans les tokens de sortie
      b.max_completion_tokens = Math.max(f.maxTok || 0, CFG.geminiTokens);
    } else if (f.sampling) {
      // sans réflexion : réponse courte et stable ; avec : 0,6 (Groq déconseille < 0,5 en mode réflexion)
      b.temperature = f.effort === "none" ? 0.3 : 0.6;
      // Groq réserve ~max_completion_tokens sur la limite de sortie par minute (1 000 en gratuit) :
      // 950 reste dessous (sortie réelle avec les nutriments : 300–600 tokens)
      b.max_completion_tokens = f.maxTok || (f.effort === "none" ? CFG.maxTokensNone : CFG.maxTokens);
      if (f.temp != null) b.temperature = f.temp;
    }
    if (f.json) b.response_format = f.schema ? { type: "json_schema", json_schema: { name: f.sname || "repas", strict: true, schema: f.sobj || SCHEMA } } : { type: "json_object" };
    if (f.reasoning) Object.assign(b, reasoningParams(model, f.effort));
    return b;
  }

  // envoie la requête ; se rabat sur des paramètres plus simples si le modèle en refuse un,
  // attend puis réessaie après une limite de débit courte (≤ 25 s au total) ou une panne passagère
  // extra : réglages propres à une demande (schéma, tokens max, température) — cf. suggestRecipes
  async function complete(st, content, dl, extra) {
    const f = { json: true, schema: true, reasoning: true, sampling: true, effort: CFG.effort, ...(extra || {}) };
    if (typeof content === "function") content = await content(st.prov);
    let waitedMs = 0, rateRetries = 0, serverRetries = 0, failedTries = 0;
    for (let attempt = 1; attempt <= 6; attempt++) {
      const res = await net((st.api || API) + "/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + st.key, "Content-Type": "application/json" },
        body: JSON.stringify(buildBody(st.model, content, f)),
        signal: dl.signal,
      });
      const text = res.text;
      if (res.ok) {
        let j = null;
        try { j = JSON.parse(text); } catch (e) {}
        const ch = j && j.choices && j.choices[0];
        const out = ch && ch.message && typeof ch.message.content === "string" ? ch.message.content : "";
        const json = extractJson(out);
        if (!json) {
          // réflexion trop longue : on redemande sans réflexion (rapide) s'il reste du temps
          if (ch && ch.finish_reason === "length" && f.effort !== "none" && dl.left() > 15000) { f.effort = "none"; continue; }
          if (ch && ch.finish_reason === "length") throw fail("Réponse de l'IA incomplète (trop longue). Réessaie.", { code: "bad_response" });
          throw fail("Réponse de l'IA illisible. Réessaie.", { code: "bad_response", detail: clip(out, 200) });
        }
        return { json, usage: (j && j.usage) || null };
      }
      const info = apiError(res.status, text, st.model, st.prov);
      // sortie JSON refusée par Groq : on tente de lire ce que le modèle a produit
      if (info.failed) {
        const json = extractJson(info.failed);
        if (json) return { json, usage: null };
        if (++failedTries <= 1) { f.schema = false; continue; }
      }
      // paramètre non pris en charge par ce modèle -> version plus simple de la requête
      if (info.param && f[info.param]) {
        f[info.param] = false;
        if (info.param === "json") f.schema = false;
        continue;
      }
      // limite par minute courte (2 attentes max) ou panne passagère (1 nouvelle tentative)
      const rate = res.status === 429 && !info.daily && info.wait != null && rateRetries < 2;
      const server = (res.status === 498 || res.status >= 500) && serverRetries < 1 && st.prov !== "gemini";
      const ms = rate ? info.wait * 1000 + 500 : 2000;
      if ((rate || server) && waitedMs + ms <= CFG.retryWaitMax * 1000 && dl.left() > ms + 15000) {
        if (rate) rateRetries++; else serverRetries++;
        waitedMs += ms;
        await sleep(ms, dl.signal);
        continue;
      }
      throw info.error;
    }
    throw fail(`${st.name || "Groq"} a refusé la demande. Réessaie plus tard.`, { code: "api" });
  }

  /* ---------- lecture robuste du JSON renvoyé ---------- */
  function tryParse(t) {
    try { return JSON.parse(t); } catch (e) {}
    try {
      // réparations courantes : virgules finales, virgule décimale
      return JSON.parse(t.replace(/,(\s*[}\]])/g, "$1").replace(/(\d),(\d)/g, "$1.$2"));
    } catch (e) { return null; }
  }
  function extractJson(s) {
    s = String(s == null ? "" : s).replace(/<think>[\s\S]*?(<\/think>|$)/gi, "").replace(/```(?:json)?/gi, "");
    let from = 0;
    for (let tries = 0; tries < 20; tries++) {
      const start = s.indexOf("{", from);
      if (start < 0) return null;
      let depth = 0, inStr = false, esc = false, end = -1;
      for (let i = start; i < s.length && end < 0; i++) {
        const c = s[i];
        if (inStr) {
          if (esc) esc = false;
          else if (c === "\\") esc = true;
          else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === "{") depth++;
        else if (c === "}" && --depth === 0) end = i;
      }
      const o = end > 0 ? tryParse(s.slice(start, end + 1)) : null;
      if (isObj(o)) return o;
      from = start + 1;
    }
    return null;
  }

  /* ---------- validation / nettoyage du résultat ---------- */
  const CONF = { haute: "haute", elevee: "haute", forte: "haute", high: "haute", moyenne: "moyenne", moyen: "moyenne", medium: "moyenne", basse: "basse", faible: "basse", low: "basse" };
  function confOf(v) {
    if (typeof v === "number" && Number.isFinite(v)) {
      const x = v > 1 ? v / 100 : v;
      return x >= 0.75 ? "haute" : x >= 0.45 ? "moyenne" : "basse";
    }
    return CONF[normTxt(v == null ? "" : v)] || "moyenne";
  }
  const pick = (o, keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };

  /* ---------- produits emballés : Open Food Facts (gratuit, sans clé) ---------- */
  // code-barres EAN-8 / UPC-A / EAN-13 / GTIN-14 avec clé de contrôle valide (l'IA lit parfois mal un chiffre)
  function eanOk(s) {
    if (!/^(\d{8}|\d{12,14})$/.test(s) || /^0+$/.test(s)) return false;
    const d = s.split("").map(Number), check = d.pop();
    const sum = d.reverse().reduce((t, x, i) => t + x * (i % 2 === 0 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === check;
  }
  const OFF_FIELDS = "code,product_name,product_name_fr,brands,nutriments,quantity";
  function offKcal(p) {
    const nu = (p && p.nutriments) || {};
    let k = toNum(nu["energy-kcal_100g"]);
    if (!Number.isFinite(k)) { const kj = toNum(nu["energy-kj_100g"]); if (Number.isFinite(kj)) k = kj / 4.184; }
    return Number.isFinite(k) && k > 0 && k <= 950 ? Math.round(k) : null;
  }
  const offBrands = (p) => (Array.isArray(p.brands) ? p.brands.join(",") : String(p.brands || "")).replace(/\b[a-z]{2}:/g, "");
  const offName = (p) => clip(p.product_name_fr || p.product_name || "", 40);
  // mots significatifs d'un nom (sans accents, ≥ 3 lettres)
  const words = (s) => normTxt(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  async function getJson(url, outer, ms) {
    const dl = deadline(outer, ms);
    try {
      const r = await fetch(url, { signal: dl.signal });
      return r.ok ? await r.json() : null;
    } catch (e) {
      if (outer && outer.aborted) throw abortError();
      return null; // Open Food Facts indisponible : on garde l'estimation de l'IA
    } finally { dl.done(); }
  }
  // tableau nutritionnel du produit (null si les protéines, glucides, lipides ou le sel manquent)
  function offNutr(p, k) {
    const u = (p && p.nutriments) || {}, f = (x) => { const v = u[x + "_100g"]; return v == null || v === "" ? NaN : toNum(v); };
    const salt = f("salt"), v = [f("proteins"), f("carbohydrates"), f("sugars"), f("fat"), f("saturated-fat"), f("fiber"), Number.isFinite(salt) ? salt : f("sodium") * 2.5];
    if (![0, 1, 3, 6].every((i) => Number.isFinite(v[i]))) return null;
    return nuOk(v.map((x) => (Number.isFinite(x) ? x : 0)), k);
  }
  async function offLookup(it, signal) {
    if (it.ean) {
      const j = await getJson(`https://world.openfoodfacts.org/api/v2/product/${it.ean}.json?fields=${OFF_FIELDS}`, signal, 7000);
      const p = j && j.status === 1 && j.product;
      const k = p && offKcal(p);
      if (k) return { k100: k, nu: offNutr(p, k), ref: clip(`${offName(p) || it.n} · ${offBrands(p).split(",")[0]}`.replace(/ · $/, ""), 60) };
    }
    if (!it.brand) return null;
    const bw = words(it.brand);
    const nw = words(it.n).filter((w) => !STOP.has(w) && !bw.includes(w));
    if (!bw.length || !nw.length) return null;
    // 2 recherches en parallèle : nom complet + marque, puis 1er mot + marque (l'index d'Open Food Facts est incomplet)
    const qs = [...new Set([`${nw.join(" ")} ${it.brand}`, `${nw[0]} ${it.brand}`])];
    const res = await Promise.all(qs.map((q) => getJson(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&page_size=10&langs=fr&fields=${OFF_FIELDS}`, signal, 7000)));
    // strict : même marque ET tous les mots du produit (sinon « Skyr cerise » passerait pour « Skyr nature ») ;
    // mieux vaut garder l'estimation de l'IA qu'une fausse « vraie » valeur
    for (const j of res) {
      for (const p of j && Array.isArray(j.hits) ? j.hits : []) {
        const k = offKcal(p);
        if (!k) continue;
        const pb = normTxt(offBrands(p)), pn = normTxt(`${offName(p)} ${p.product_name || ""}`);
        if (bw.every((w) => pb.includes(w)) && nw.every((w) => pn.includes(w)))
          return { k100: k, nu: offNutr(p, k), ref: clip(`${offName(p)} · ${offBrands(p).split(",")[0]}`, 60) };
      }
    }
    return null;
  }
  const STOP = new Set(["avec", "aux", "les", "des", "pour", "sans", "and", "the"]);

  /* ---------- recherche manuelle de produits (saisie « aliment par aliment », scan du code-barres) ---------- */
  const OFF_FULL = OFF_FIELDS + ",serving_quantity,product_quantity,unique_scans_n";
  const brandOf = (p) => { const b = offBrands(p).split(",")[0].trim(); return b ? clip(b.charAt(0).toUpperCase() + b.slice(1), 30) : ""; };
  const grams = (v) => { const g = toNum(v); return Number.isFinite(g) && g >= 1 && g <= 3000 ? Math.round(g * 10) / 10 : 0; };
  function offItem(p) {
    const k = offKcal(p), n = offName(p);
    if (!k || !n) return null;
    return { n, brand: brandOf(p), k, nu: offNutr(p, k), serving: grams(p.serving_quantity), pack: grams(p.product_quantity), ean: String(p.code || ""), scans: Number(p.unique_scans_n) || 0 };
  }
  // produits de marque correspondant à une recherche : les plus scannés d'abord, doublons fusionnés
  async function offSearch(q, signal) {
    q = clip(q, 80);
    const qw = words(q);
    if (!qw.length) return [];
    const j = await getJson(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&page_size=40&langs=fr&fields=${OFF_FULL}`, signal, 8000);
    const best = new Map();
    for (const p of j && Array.isArray(j.hits) ? j.hits : []) {
      const it = offItem(p);
      if (!it) continue;
      const hay = normTxt(`${it.n} ${offBrands(p)}`);
      it.hit = qw.filter((w) => hay.includes(w)).length;
      if (!it.hit) continue;
      const key = `${normTxt(it.n)}|${normTxt(it.brand)}`;
      const o = best.get(key);
      if (!o || it.scans > o.scans) best.set(key, { ...it, serving: it.serving || (o && o.serving) || 0, pack: it.pack || (o && o.pack) || 0 });
    }
    return [...best.values()].sort((a, b) => b.hit - a.hit || b.scans - a.scans).slice(0, 8).map(({ hit, scans, ...x }) => x);
  }
  // produit d'après son code-barres (null : inconnu ou sans calories)
  async function offProduct(ean, signal) {
    ean = String(ean || "").replace(/\D/g, "");
    if (!eanOk(ean)) return null;
    const j = await getJson(`https://world.openfoodfacts.org/api/v2/product/${ean}.json?fields=${OFF_FULL}`, signal, 8000);
    const it = j && j.status === 1 && j.product ? offItem(j.product) : null;
    return it ? { ...it, ean } : null;
  }
  // vérification sur internet (gratuit) : Gemini Flash-Lite lit une page de résultats DuckDuckGo (outil url_context).
  // La recherche Google intégrée (google_search) n'a pas de quota gratuit ; url_context si, sur ce modèle.
  const WEB_MODEL = "gemini-3.1-flash-lite", WEB_MAX = 3, WEB_MS = 25000;
  const WEB_SCHEMA = { type: "object", properties: { trouve: { type: "boolean" }, k100: { type: "number" }, source: { type: "string" }, preuve: { type: "string" } }, required: ["trouve", "k100", "source", "preuve"] };
  async function webLookup(it, gkey, outer) {
    const q = `${it.brand ? it.brand + " " : ""}${it.n} calories pour 100 g`;
    const url = "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q);
    const text = `Tu vérifies une valeur nutritionnelle. Lis cette page de résultats de recherche : ${url}
Aliment : « ${it.n} »${it.brand ? ` de la marque ou de l'enseigne « ${it.brand} »` : ""}, tel que mangé (cuit / prêt à manger).
Trouve dans les résultats la valeur en kcal POUR 100 g de CET aliment précis (de préférence : site officiel de la marque ou de l'enseigne, Open Food Facts, Ciqual, Fatsecret, site de nutrition sérieux). Ignore les valeurs d'un autre produit. Valeur donnée par portion : convertis avec le poids de la portion. Valeur en kJ : divise par 4,184. Plusieurs sources : prends la plus fiable ou la médiane. Rien de fiable pour cet aliment précis : "trouve": false.
Réponds en JSON : {"trouve": true, "k100": 0, "source": "nom du site", "preuve": "extrait court lu dans la page"}`;
    const dl = deadline(outer, WEB_MS);
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${WEB_MODEL}:generateContent`, {
        method: "POST", signal: dl.signal,
        headers: { "x-goog-api-key": gkey, "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }], tools: [{ url_context: {} }],
          generationConfig: { responseMimeType: "application/json", responseJsonSchema: WEB_SCHEMA } }),
      });
      if (!r.ok) return null;
      const c = ((await r.json()).candidates || [])[0];
      if (!c || !c.content) return null;
      // la page doit avoir été réellement lue (sinon le modèle répondrait de mémoire)
      const read = ((c.urlContextMetadata || {}).urlMetadata || []).some((m) => /SUCCESS/.test(m.urlRetrievalStatus || ""));
      if (!read) return null;
      const out = (c.content.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
      const o = extractJson(out);
      const k = Math.round(toNum(o && o.k100));
      if (!o || o.trouve !== true || !(k > 0 && k <= 950)) return null;
      // garde-fou : une valeur 2,5 fois plus haute ou plus basse que l'estimation est sûrement un autre produit
      if (it.k100 > 0 && (k > it.k100 * 2.5 || k < it.k100 / 2.5)) return null;
      return { k100: k, source: clip(o.source, 40) };
    } catch (e) {
      if (outer && outer.aborted) throw abortError();
      return null; // internet indisponible ou trop lent : on garde l'estimation
    } finally { dl.done(); }
  }

  // remplace les kcal estimées des produits emballés reconnus par les vraies valeurs (sauf si lues sur l'étiquette)
  async function enrich(res, signal, web) {
    const todo = res.items.filter((it) => it.src !== "etiquette" && (it.ean || it.brand));
    const found = [];
    await Promise.all(todo.map(async (it) => {
      const r = await offLookup(it, signal);
      if (!r) return;
      if (r.nu) it.nu = r.nu; else nuRescale(it, r.k100);
      it.k100 = r.k100; it.src = "off"; it.ref = r.ref;
      found.push(it.n);
    }));
    // puis vérification sur internet des aliments encore estimés (hors base d'aliments de l'app), les plus caloriques d'abord
    const webFound = [];
    if (web && web.gkey && !isDemoKey(web.gkey)) {
      const cand = res.items
        .filter((it) => !it.src && (it.g * it.k100) / 100 >= 30 && !(web.isBase && web.isBase(it.n)))
        .sort((a, b) => b.g * b.k100 - a.g * a.k100).slice(0, WEB_MAX);
      if (cand.length) {
        if (web.onStep) try { web.onStep("web"); } catch (e) { /* affichage seulement */ }
        await Promise.all(cand.map(async (it) => {
          const r = await webLookup(it, web.gkey, signal);
          if (!r) return;
          nuRescale(it, r.k100);
          it.k100 = r.k100; it.src = "web"; it.ref = r.source;
          webFound.push(it.n);
        }));
      }
    }
    for (const it of res.items) { delete it.brand; delete it.ean; }
    if (found.length || webFound.length) {
      res.kcal = Math.round(res.items.reduce((s, x) => s + (x.g * x.k100) / 100, 0));
      const one = (l, w) => (l.length > 1 ? l.length + " " + w : "« " + l[0] + " »");
      const parts = [];
      if (found.length) parts.push(`Calories de ${one(found, "produits")} prises sur Open Food Facts.`);
      if (webFound.length) parts.push(`Calories de ${one(webFound, "aliments")} vérifiées sur internet.`);
      res.note = clip(parts.join(" ") + (res.note ? " " + res.note : ""), 160);
    }
    return res;
  }

  // nutriments pour 100 g : [protéines, glucides, sucres, lipides, saturés, fibres, sel] (même ordre que NU dans corps.js)
  const NU_KEYS = [["prot", "proteines"], ["gluc", "glucides"], ["sucres"], ["lip", "lipides"], ["sat", "satures"], ["fib", "fibres"], ["sel", "salt"]];
  // null si les grammes ne collent pas aux calories : l'app prend alors ses propres valeurs, d'après le nom
  function nuOk(v, k) {
    if (!v.every((x) => Number.isFinite(x) && x >= 0 && x <= 100) || v[0] + v[1] + v[3] > 108) return null;
    const est = v[0] * 4 + v[1] * 4 + v[3] * 9 + v[5] * 2;
    if (est > k * 1.35 + 25 || est < k * 0.6 - 25) return null;
    v[2] = Math.min(v[2], v[1]); v[4] = Math.min(v[4], v[3]);
    return v.map((x, i) => (i === 6 ? Math.round(x * 100) / 100 : Math.round(x * 10) / 10));
  }
  function nuOf(it, k) {
    const v = NU_KEYS.map((ks) => toNum(pick(it, ks)));
    if (![0, 1, 3, 6].every((i) => Number.isFinite(v[i]))) return null;
    return nuOk(v.map((x) => (Number.isFinite(x) ? x : 0)), k);
  }
  // les calories ont été corrigées (Open Food Facts, internet) : les macros suivent, le sel non
  function nuRescale(it, k) {
    if (!it.nu || !(it.k100 > 0)) return;
    const r = k / it.k100;
    it.nu = nuOk(it.nu.map((x, i) => (i === 6 ? x : x * r)), k);
    if (!it.nu) delete it.nu;
  }
  // maxG : poids max d'un aliment (prédiction : le plat entier, ex. un grand moule de lasagnes)
  function sanitize(o, kind, maxG) {
    maxG = maxG || 3000;
    if (!isObj(o)) throw fail("Réponse de l'IA illisible. Réessaie.", { code: "bad_response" });
    const food = pick(o, ["food", "is_food", "nourriture"]);
    const list = pick(o, ["items", "ingredients", "aliments", "ingrédients"]);
    if (food === false || food === "false") {
      throw fail(kind === "photo"
        ? "Je ne vois pas de nourriture sur cette photo. Reprends le plat bien cadré et éclairé."
        : "Je n'ai reconnu aucun aliment dans ta description. Précise ce que tu as mangé.", { code: "no_food", detail: clip(o.note, 160) });
    }
    let items = [], dropped = 0;
    for (const it of Array.isArray(list) ? list : []) {
      if (!isObj(it)) { dropped++; continue; }
      const n = cap(clip(pick(it, ["n", "name", "nom", "aliment", "ingredient"]), 40));
      const g = Math.round(toNum(pick(it, ["g", "grams", "grammes", "poids", "weight", "quantite"])) * 10) / 10;
      let k = toNum(pick(it, ["k100", "kcal100", "kcal_100g", "kcal_per_100g", "kcalPer100g", "kcal_100"]));
      if (!Number.isFinite(k)) {
        const tot = toNum(pick(it, ["kcal", "calories"]));
        if (Number.isFinite(tot) && g > 0) k = (tot / g) * 100;
      }
      k = Math.round(k);
      if (!n || !(g > 0 && g < maxG) || !(k >= 0 && k <= 950)) { dropped++; continue; }
      // doublon (même nom, même densité) -> on additionne
      const same = items.find((x) => normTxt(x.n) === normTxt(n) && Math.abs(x.k100 - k) <= Math.max(5, k * 0.05));
      if (same) { same.g = Math.round((same.g + g) * 10) / 10; continue; }
      const row = { n, g, k100: k }, nu = nuOf(it, k);
      if (nu) row.nu = nu;
      // produit emballé : marque / code-barres lus sur la photo, kcal lues sur l'étiquette
      const brand = clip(pick(it, ["brand", "marque"]), 30);
      const ean = String(pick(it, ["ean", "barcode", "code"]) || "").replace(/\D/g, "");
      if (brand) row.brand = brand;
      if (eanOk(ean)) row.ean = ean;
      if (normTxt(pick(it, ["src", "source"]) || "") === "etiquette") row.src = "etiquette";
      items.push(row);
    }
    if (!items.length) {
      throw fail(kind === "photo"
        ? "L'IA n'a trouvé aucun aliment exploitable. Réessaie avec une photo plus nette, ou ajoute une précision."
        : "Je n'ai pas réussi à chiffrer ta description. Précise les aliments et les quantités.", { code: "empty" });
    }
    // trop d'éléments : on garde les principaux et on regroupe le reste (sans perdre de kcal)
    if (items.length > MAX_ITEMS) {
      const kc = (x) => x.g * x.k100;
      const keep = new Set([...items].sort((a, b) => kc(b) - kc(a)).slice(0, MAX_ITEMS - 1));
      const rest = items.filter((x) => !keep.has(x));
      const g = rest.reduce((s, x) => s + x.g, 0);
      const k = Math.round(rest.reduce((s, x) => s + kc(x), 0) / g);
      items = items.filter((x) => keep.has(x));
      const other = { n: "Autres éléments", g: Math.round(g * 10) / 10, k100: k };
      if (rest.every((x) => x.nu)) other.nu = NU_KEYS.map((_, i) => Math.round(rest.reduce((s, x) => s + x.g * x.nu[i], 0) / g * 100) / 100);
      if (g < maxG) items.push(other);
    }
    const kcal = Math.round(items.reduce((s, x) => s + (x.g * x.k100) / 100, 0));
    let name = cap(clip(pick(o, ["name", "nom", "plat", "dish"]), 60));
    if (!name) name = cap(clip(items.slice(0, 3).map((x) => x.n.toLowerCase()).join(", "), 60)) || "Repas";
    let confidence = confOf(pick(o, ["confidence", "confiance"]));
    let note = clip(pick(o, ["note", "remarque", "commentaire"]), 160);
    if (dropped) {
      confidence = confidence === "haute" ? "moyenne" : "basse";
      if (!note) note = "Certaines valeurs incohérentes de l'IA ont été ignorées.";
    }
    return { name, items, kcal, confidence, note };
  }

  // poids lu sur la balance : il fait foi -> les quantités sont recalées dessus (proportions de l'IA gardées)
  function applyScale(res, raw) {
    const bal = Math.round(toNum(pick(raw || {}, ["balance", "scale", "poids_balance"])) * 10) / 10;
    if (!(bal >= 2 && bal < 5000)) return res;
    const tot = res.items.reduce((s, x) => s + x.g, 0);
    if (!(tot > 0)) return res;
    if (Math.abs(tot - bal) > Math.max(3, bal * 0.04)) {
      const f = bal / tot;
      for (const x of res.items) x.g = Math.round(x.g * f * 10) / 10;
    }
    res.scale = bal;
    res.kcal = Math.round(res.items.reduce((s, x) => s + (x.g * x.k100) / 100, 0));
    res.note = clip(`Poids lu sur ta balance : ${String(bal).replace(".", ",")} g.${res.note ? " " + res.note : ""}`, 160);
    if (res.confidence === "basse") res.confidence = "moyenne";
    return res;
  }

  /* ---------- prompts (français) ---------- */
  const SHAPE = '{"analyse": "…", "food": true, "balance": 0, "name": "Poulet curry et riz", "items": [{"n": "Riz blanc cuit", "g": 200, "k100": 130, "prot": 2.7, "gluc": 28, "sucres": 0.1, "lip": 0.3, "sat": 0.1, "fib": 0.4, "sel": 0.01, "brand": "", "ean": "", "src": "estimation"}, {"n": "Skyr nature", "g": 140, "k100": 57, "prot": 10, "gluc": 4, "sucres": 4, "lip": 0.2, "sat": 0.1, "fib": 0, "sel": 0.1, "brand": "Danone", "ean": "", "src": "etiquette"}], "confidence": "moyenne", "note": "…"}';
  const PACK = `- PRODUITS EMBALLÉS (paquet, pot, boîte, canette, barquette, sachet, étiquette visible) : LIS tout le texte imprimé.
  · "n" = nom du produit tel qu'écrit (ex. « Skyr nature », « Lasagnes bolognaise »), "brand" = la marque lue (ex. « Danone », « Picard »), sinon "".
  · Tableau nutritionnel lisible : "k100" = la valeur « Énergie … kcal » de la colonne « pour 100 g » / « pour 100 ml » / « per 100 g » EXACTEMENT telle qu'imprimée, et "src": "etiquette". Recopie aussi toute la colonne pour 100 g : protéines, glucides, dont sucres, matières grasses (lip), dont acides gras saturés (sat), fibres, sel. Ne prends PAS la colonne « par portion » / « par part » / « % AR », ni la valeur en kJ (kJ ÷ 4,184 = kcal, seulement si les kcal manquent). Si seule la portion est donnée : k100 = kcal de la portion × 100 ÷ poids de la portion. Sinon "src": "estimation".
  · Vérifie ta lecture : k100 doit être cohérent avec le type de produit (biscuits 450-520, chips 500-550, chocolat 520-560, céréales 370-450, yaourt 50-130, soda 40-45, plat cuisiné 100-200). Une étiquette lue prime toujours sur tes repères.
  · Poids : écran de balance visible ⇒ "g" = le poids de la balance. Sinon poids net imprimé (ex. « 300 g », « 33 cl ») si l'emballage est mangé en entier (1 cl ≈ 10 g), ou nombre de portions/pièces mangées × poids de la portion indiqué sur l'emballage (ex. « 1 biscuit = 12,5 g »), sauf précision contraire de l'utilisateur.
  · "ean" = les chiffres du code-barres SEULEMENT s'ils sont tous lisibles avec certitude, sinon "".
  · Aliment non emballé : "brand": "", "ean": "", "src": "estimation".`;
  const RULES = `Règles :
- "g" : poids en grammes de ce qui est réellement mangé, CUIT / tel que servi (sans os, noyaux, coquille ni emballage).
- "k100" : kcal pour 100 g de l'aliment tel que servi, valeurs moyennes de la table Ciqual (Anses). Repères : riz blanc cuit 130, pâtes cuites 140, pomme de terre vapeur 85, frites 290, pain 270, blanc de poulet cuit 165, steak haché 15 % cuit 230, saumon cuit 200, œuf 145, légumes verts cuits 25 à 35, huile 900, beurre 745, mayonnaise 680, crème fraîche 300, emmental râpé 380, sucre 400.
- Nutriments pour 100 g de l'aliment tel que servi, en grammes : "prot" protéines, "gluc" glucides, "sucres" (dont sucres), "lip" lipides, "sat" (dont saturés), "fib" fibres, "sel" sel (= sodium × 2,5). Ils doivent coller aux kcal (4 × prot + 4 × gluc + 9 × lip ≈ k100). Compte le SEL avec soin, assaisonnement et cuisson compris : il sert à prévoir la rétention d'eau. Repères de sel : pizza 1,3 ; pain 1,2 ; fromage 1,6 ; jambon 1,9 ; charcuterie sèche 4 ; frites salées 0,7 ; burger, kebab, tacos 1,2 à 1,5 ; plat cuisiné 0,8 ; sauce soja 15 ; ketchup, mayonnaise 1,5 à 2,5 ; viande nature 0,2 (assaisonnée 0,8) ; pâtes ou riz cuits dans l'eau salée 0,3 ; fruits, légumes nature 0.
- Plats composés courants : chiffre-les en UNE ligne avec ces k100 moyens plutôt que de les décomposer : pizza margherita 240, reine 220, 4 fromages 275, chorizo/pepperoni 265, savoyarde 260, végétarienne 200, surgelée 235 ; kebab sandwich 230 (≈ 400 g) ; tacos français 240 (M ≈ 450 g) ; burger de restaurant 250 (≈ 300 g) ; lasagnes 150 ; quiche 270 ; croque-monsieur 250 ; sushi/maki 150 (≈ 25 g la pièce).
- Enseignes : nomme le produit exact s'il est reconnaissable (« Big Mac », « Chicken McNuggets », « Whopper ») avec "brand" = l'enseigne. Repères : Big Mac 230 (219 g), cheeseburger 255 (118 g), 6 nuggets 245 (100 g), frites moyennes 300 (114 g), Whopper 220 (290 g).
- Calories cachées : ajoute une ligne séparée « Huile (cuisson) » ou « Beurre (cuisson) » dès qu'un aliment est poêlé, sauté, rôti, grillé à la poêle, mijoté ou brillant de gras (souvent 5 à 15 g pour une portion), et une ligne pour toute sauce, vinaigrette, fromage râpé ou garniture probable. Exception : un aliment frit ou pané-frit a déjà sa friture dans son k100 (ex. frites 290, poulet frit 250) : ne la compte pas deux fois.
- Regroupe les petits éléments semblables et omets ce qui fait moins de 5 kcal (herbes, épices, décoration). Entre 1 et 8 aliments.
- Noms d'aliments en français, courts (40 caractères max), majuscule initiale, avec le mode de cuisson si utile (« Riz blanc cuit », « Escalope panée frite »). « (cuisson) » est réservé à la matière grasse de cuisson.
- "name" : nom court et naturel du plat, en français.
- "confidence" : "haute" si tout est visible et facile à doser ; "basse" si photo floue ou partielle, ingrédients cachés (sauce, bol profond, plat mijoté) ou forte incertitude ; sinon "moyenne".
- "note" : une phrase courte (120 caractères max) sur la principale incertitude, ou "".
- "analyse" : 2 phrases max sur les repères utilisés, le texte lu sur les emballages et les quantités clés, écrites AVANT de chiffrer.
${PACK}
Réponds uniquement avec un objet JSON de cette forme : ${SHAPE}`;

  function hintBlock(hint) {
    hint = clip(hint, 500);
    if (!hint) return "";
    return `\n\nPRÉCISIONS DE L'UTILISATEUR — elles priment sur la photo et sur tes estimations ; applique-les exactement (ingrédients, quantités, cuisson, part réellement mangée : « j'en ai mangé la moitié » ⇒ divise toutes les quantités par 2) :\n« ${hint} »`;
  }
  function photoPrompt(hint, nb) {
    const multi = nb > 1
      ? `\nTu reçois ${nb} photos du MÊME repas (par ex. l'assiette + l'emballage ou l'étiquette nutritionnelle) : combine-les, lis les emballages pour connaître le produit exact, et ne compte jamais deux fois un aliment visible sur plusieurs photos.`
      : "";
    return `Tu es diététicien, expert de l'estimation des portions sur photo et de la lecture d'emballages. Analyse le repas sur cette photo et estime ses calories.${multi}
BALANCE DE CUISINE — RÈGLE PRIORITAIRE : l'utilisateur pose souvent l'aliment (ou l'assiette) sur une balance numérique, la tare de l'assiette déjà faite. Si un écran de balance est visible, LIS ses chiffres avec soin (écran LCD à 7 segments : ne confonds pas 1/7, 3/8, 5/6, 0/8) et mets ce nombre dans "balance". C'est le poids EXACT, en grammes, de tout ce qui est posé dessus : la somme des "g" doit être ÉGALE à ce nombre (répartis-le entre les aliments posés dessus, matière grasse et sauce comprises). Ne remplace jamais ce poids par ton estimation visuelle, et n'ajoute aucun aliment qui n'est pas sur la balance. Pas de balance ou chiffres illisibles : "balance": 0.
Une photo = souvent UN seul aliment (l'utilisateur pèse ses aliments un par un) : ne rajoute pas d'accompagnements invisibles.
Repères d'échelle : assiette plate ≈ 26 cm de diamètre (assiette creuse ≈ 22 cm, bol ≈ 15 cm), fourchette ≈ 19 cm, cuillère à soupe ≈ 15 ml, verre ≈ 20 à 25 cl, main adulte ≈ 18 cm. Juge le volume (surface ET épaisseur), pas seulement la surface.
Repères de poids : 1 cuillère à soupe d'huile = 10 g ; 1 noix de beurre = 10 g ; un quart d'assiette de riz ou de pâtes sur 2 cm d'épaisseur ≈ 150 g cuits ; un blanc de poulet ≈ 130 g cuit ; un steak haché = 100 à 125 g.
N'oublie rien de visible : pain, boisson, sauce, dessert, accompagnement sur une assiette à côté.
Pizza : une pizza ronde de pizzeria ou surgelée (jusqu'à 33 cm) est mangée par UNE personne : compte-la ENTIÈRE (≈ 350 g pour 26 cm, 450 g pour 30 cm, 530 g pour 33 cm ; pâte fine ≈ 25 % de moins), sauf s'il manque des parts ou si l'utilisateur précise. 1 part = 1/8 d'une pizza de 30 cm ≈ 55 g. Chiffre-la en UNE ligne (« Pizza 4 fromages ») avec son k100 moyen, sans la décomposer en pâte / fromage / garniture.
Plat familial à partager (grand plat, moule, grande pizza familiale de 40 cm et plus) : compte UNE portion individuelle et signale-le dans "note". Tout texte lisible (marque, nom du produit, poids net, tableau nutritionnel, code-barres) prime sur l'estimation visuelle.
Si la photo ne montre ni nourriture ni boisson : "food": false, "items": [] et explique pourquoi dans "note".
${RULES}${hintBlock(hint)}`;
  }
  /* ---------- ChatGPT (manuel) : la même consigne, à envoyer dans l'app ChatGPT ; sa réponse est recollée ici ---------- */
  function gptPrompt(kind, o) {
    o = isObj(o) ? o : {};
    let p = kind === "photo" ? photoPrompt(o.hint, o.nb || 1) : textPrompt(o.text || "") + hintBlock(o.hint);
    if (o.predict) p += PREDICT;
    return p.replace("Réponds uniquement avec un objet JSON de cette forme :",
      "Cherche sur internet les valeurs officielles quand c'est utile (site de la marque ou de l'enseigne, Open Food Facts, Ciqual). Réponds en 3 lignes maximum (aliments, grammes, kcal), puis termine OBLIGATOIREMENT par un bloc de code json (je le copie dans mon app de suivi) exactement de cette forme :");
  }
  function parseReply(text, kind, predict) {
    const o = extractJson(text);
    if (!isObj(o)) throw fail("Je ne trouve pas le résultat dans le texte collé. Dans ChatGPT, touche « Copier » sur le bloc de code (ou copie toute sa réponse), puis réessaie.", { code: "bad_paste" });
    const res = sanitize(o, kind, predict ? 10000 : 3000);
    if (kind === "photo" && !predict) applyScale(res, o);
    for (const it of res.items) { delete it.brand; delete it.ean; }
    Object.defineProperty(res, "_meta", { value: { prov: "chatgpt", model: "ChatGPT", analyse: clip(o.analyse, 400) } });
    return res;
  }

  function textPrompt(text) {
    return `Tu es diététicien. Voici la description libre de ce que l'utilisateur a mangé :
« ${clip(text, 2000)} »
Transforme-la en liste d'aliments chiffrée. Utilise EXACTEMENT les quantités indiquées, en convertissant les unités (1 œuf ≈ 55 g sans coquille, 1 c. à soupe d'huile = 10 g, 1 c. à café = 5 g, 1 tranche de pain ≈ 30 g, 1 verre ≈ 20 cl). Sans quantité indiquée, prends une portion adulte moyenne et mets "confidence" à "moyenne" ou "basse". N'ajoute une matière grasse de cuisson que si la cuisson l'implique (poêlé, sauté, au beurre…) et qu'elle n'est pas déjà citée. "food": false seulement si la description ne contient aucun aliment ni boisson.
${RULES}`;
  }
  // « Prédiction » : l'utilisateur n'a pas encore mangé ; l'app calcule combien de grammes il peut se servir
  // pour un budget de kcal => il faut surtout la densité (kcal/100 g) du plat, et le plat ENTIER pour situer la part
  const PREDICT = `\n\nMODE PRÉDICTION — l'utilisateur n'a PAS encore mangé : il veut savoir combien de grammes se servir sans dépasser un budget de calories. Le plus important : des "k100" justes pour chaque aliment tel qu'il sera servi, et les bonnes proportions entre les aliments (sauce, fromage, matière grasse comprises).
- Photo : chiffre TOUT ce qui est visible, le plat entier (tout le moule, la barquette, la casserole, même un plat familial à partager — cette règle remplace celle de la portion individuelle) : "g" = poids total visible de chaque aliment.
- Sans photo et sans quantité : une portion adulte moyenne.
- Un budget de calories cité par l'utilisateur (« pas plus de 1000 kcal ») ne décrit PAS le plat : ignore-le.`;

  /* ---------- mode démo (sans réseau) ---------- */
  const DEMO = {
    photo: {
      name: "Poulet rôti, riz et haricots verts",
      items: [
        { n: "Blanc de poulet rôti", g: 140, k100: 165 },
        { n: "Riz blanc cuit", g: 180, k100: 130 },
        { n: "Haricots verts cuits", g: 120, k100: 29 },
        { n: "Sauce crème moutarde", g: 40, k100: 160 },
        { n: "Huile d'olive (cuisson)", g: 8, k100: 900 },
      ],
      confidence: "moyenne",
      note: "Mode démo : résultat d'exemple, aucune photo n'a été analysée.",
    },
    text: {
      name: "Omelette et pain",
      items: [
        { n: "Œufs (omelette)", g: 110, k100: 155 },
        { n: "Beurre (cuisson)", g: 5, k100: 745 },
        { n: "Pain baguette", g: 60, k100: 270 },
      ],
      confidence: "moyenne",
      note: "Mode démo : résultat d'exemple, la description n'a pas été analysée.",
    },
    predict: {
      name: "Lasagnes bolognaise",
      items: [
        { n: "Lasagnes bolognaise", g: 1700, k100: 140 },
        { n: "Emmental gratiné", g: 100, k100: 380 },
      ],
      confidence: "moyenne",
      note: "Mode démo : plat d'exemple (un moule entier), rien n'a été analysé.",
    },
    recipes: {
      plats: [
        { name: "Poulet curry coco, riz et brocolis", emoji: "🍛", desc: "Un curry doux et crémeux, prêt en 25 minutes.", min: 25, img: "chicken curry rice",
          ing: [{ n: "Blanc de poulet", g: 200, k100: 110, p100: 23 }, { n: "Riz basmati (sec)", g: 90, k100: 350, p100: 8 }, { n: "Lait de coco", g: 100, k100: 180, p100: 2 },
            { n: "Brocolis", g: 200, k100: 34, p100: 3 }, { n: "Oignon", g: 60, k100: 40, p100: 1 }, { n: "Huile d'olive", g: 10, k100: 900, p100: 0 }],
          steps: ["Fais cuire le riz 11 min dans l'eau bouillante salée.", "Coupe le poulet en dés et l'oignon en lamelles.", "Fais dorer l'oignon puis le poulet 6 min dans l'huile à feu vif.", "Ajoute le curry et le lait de coco, laisse mijoter 8 min à feu doux.", "Cuis les brocolis 6 min à la vapeur et sers le tout ensemble."] },
        { name: "Saumon au four, pommes de terre et haricots verts", emoji: "🐟", desc: "Saumon fondant et légumes rôtis, tout sur la même plaque.", min: 35, img: "baked salmon potatoes",
          ing: [{ n: "Pavé de saumon", g: 150, k100: 200, p100: 20 }, { n: "Pommes de terre", g: 300, k100: 80, p100: 2 }, { n: "Haricots verts", g: 200, k100: 30, p100: 2 },
            { n: "Huile d'olive", g: 10, k100: 900, p100: 0 }, { n: "Citron", g: 30, k100: 30, p100: 1 }],
          steps: ["Préchauffe le four à 200 °C.", "Coupe les pommes de terre en quartiers, mélange-les avec la moitié de l'huile et enfourne 20 min.", "Ajoute le saumon et les haricots verts sur la plaque avec le reste de l'huile.", "Enfourne encore 12 min, arrose de citron et sers."] },
        { name: "Omelette aux champignons et salade", emoji: "🍳", desc: "Rapide et riche en protéines, parfaite les soirs pressés.", min: 15, img: "mushroom omelette",
          ing: [{ n: "Œufs", g: 220, k100: 140, p100: 12.5 }, { n: "Champignons de Paris", g: 150, k100: 25, p100: 3 }, { n: "Emmental râpé", g: 30, k100: 380, p100: 28 },
            { n: "Beurre", g: 10, k100: 745, p100: 1 }, { n: "Salade verte", g: 80, k100: 15, p100: 1 }, { n: "Pain complet", g: 80, k100: 250, p100: 9 }],
          steps: ["Émince les champignons et fais-les revenir 5 min dans le beurre.", "Bats les œufs avec un peu de sel et de poivre.", "Verse les œufs sur les champignons, ajoute l'emmental et laisse prendre 3 min à feu moyen.", "Plie l'omelette et sers avec la salade et le pain."] },
      ],
    },
  };

  /* ---------- images : décodage, orientation EXIF, réduction ---------- */
  function newCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }
  function readBuf(blob) {
    if (blob.arrayBuffer) return blob.arrayBuffer();
    return new Promise((ok, ko) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.onerror = () => ko(r.error);
      r.readAsArrayBuffer(blob);
    });
  }
  // orientation EXIF (1..8) d'un JPEG, 1 si absente
  function exifOrientation(buf) {
    const v = new DataView(buf);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
    let off = 2;
    while (off + 4 <= v.byteLength) {
      const marker = v.getUint16(off);
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break;
      const len = v.getUint16(off + 2);
      if (marker === 0xffe1 && off + 18 <= v.byteLength && v.getUint32(off + 4) === 0x45786966) {
        const t = off + 10; // en-tête TIFF
        const le = v.getUint16(t) === 0x4949;
        const ifd = t + v.getUint32(t + 4, le);
        if (ifd + 2 > v.byteLength) break;
        const n = v.getUint16(ifd, le);
        for (let i = 0; i < n; i++) {
          const e = ifd + 2 + i * 12;
          if (e + 12 > v.byteLength) break;
          if (v.getUint16(e, le) === 0x0112) {
            const o = v.getUint16(e + 8, le);
            return o >= 1 && o <= 8 ? o : 1;
          }
        }
        return 1;
      }
      if (len < 2) break;
      off += 2 + len;
    }
    return 1;
  }
  async function readOrientation(blob) {
    try { return exifOrientation(await readBuf(blob.slice(0, 131072))); } catch (e) { return 1; }
  }

  async function viaBitmap(blob) {
    const b = await createImageBitmap(blob, { imageOrientation: "from-image" });
    return { src: b, w: b.width, h: b.height, how: "bitmap", close: () => b.close && b.close() };
  }
  function viaImg(blob) {
    return new Promise((ok, ko) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => ok({ src: img, w: img.naturalWidth, h: img.naturalHeight, how: "img", close: () => URL.revokeObjectURL(url) });
      img.onerror = () => {
        URL.revokeObjectURL(url);
        ko(fail("Impossible de lire cette photo (format non pris en charge). Essaie avec une photo JPEG ou PNG.", { code: "bad_image" }));
      };
      img.src = url;
    });
  }
  // Le navigateur applique-t-il déjà l'orientation EXIF ? (testé une fois par méthode
  // avec un JPEG 2×1 marqué « orientation 6 » : s'il ressort en 1×2, c'est oui)
  const probes = {};
  function autoOrients(how) {
    if (!probes[how]) {
      probes[how] = (async () => {
        const c = newCanvas(2, 1);
        c.getContext("2d").fillRect(0, 0, 2, 1);
        const jpg = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.9));
        const bytes = new Uint8Array(await readBuf(jpg));
        const app1 = new Uint8Array([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8,
          0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
        const probe = new Blob([bytes.slice(0, 2), app1, bytes.slice(2)], { type: "image/jpeg" });
        const d = how === "bitmap" ? await viaBitmap(probe) : await viaImg(probe);
        const auto = d.w === 1 && d.h === 2;
        d.close();
        return auto;
      })().catch(() => true); // en cas de doute : navigateur récent => orientation déjà appliquée
    }
    return probes[how];
  }
  async function decode(blob) {
    if (!blob || typeof blob.size !== "number" || typeof blob.slice !== "function") throw fail("Aucune photo reçue.", { code: "bad_image" });
    if (blob.type && !/^image\//i.test(blob.type)) throw fail("Ce fichier n'est pas une photo.", { code: "bad_image" });
    const orient = await readOrientation(blob);
    let d = null;
    if (typeof createImageBitmap === "function") {
      try { d = await viaBitmap(blob); } catch (e) {}
    }
    if (!d) d = await viaImg(blob);
    if (!d.w || !d.h) { d.close(); throw fail("Impossible de lire cette photo.", { code: "bad_image" }); }
    d.orient = orient > 1 && !(await autoOrients(d.how)) ? orient : 1; // orientation à appliquer à la main
    return d;
  }
  // réduction par paliers de ½ (rendu net, sans crénelage, y compris sur Safari)
  function resample(src, sx, sy, sw, sh, tw, th) {
    while (sw > tw * 2 && sh > th * 2) {
      const c = newCanvas(sw / 2, sh / 2);
      const x = c.getContext("2d");
      x.imageSmoothingQuality = "high";
      x.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
      src = c; sx = 0; sy = 0; sw = c.width; sh = c.height;
    }
    const out = newCanvas(tw, th);
    const x = out.getContext("2d");
    x.imageSmoothingQuality = "high";
    x.fillStyle = "#fff"; // fond blanc (PNG transparents)
    x.fillRect(0, 0, out.width, out.height);
    x.drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height);
    return out;
  }
  function orient(ctx, o, w, h) {
    switch (o) {
      case 2: ctx.transform(-1, 0, 0, 1, w, 0); break;
      case 3: ctx.transform(-1, 0, 0, -1, w, h); break;
      case 4: ctx.transform(1, 0, 0, -1, 0, h); break;
      case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
      case 6: ctx.transform(0, 1, -1, 0, h, 0); break;
      case 7: ctx.transform(0, -1, -1, 0, h, w); break;
      case 8: ctx.transform(0, -1, 1, 0, 0, w); break;
    }
  }
  // photo droite, réduite à side px de côté max
  async function orientedCanvas(blob, side) {
    const d = await decode(blob);
    try {
      const k = Math.min(1, (side || MAX_SIDE) / Math.max(d.w, d.h));
      const flat = resample(d.src, 0, 0, d.w, d.h, Math.max(1, Math.round(d.w * k)), Math.max(1, Math.round(d.h * k)));
      return applyOrientation(flat, d.orient);
    } finally { d.close(); }
  }
  // redresse une image non orientée (orientation EXIF o) — seulement si le navigateur ne l'a pas fait
  function applyOrientation(flat, o) {
    if (!(o > 1 && o <= 8)) return flat;
    const w = flat.width, h = flat.height, rot = o >= 5;
    const out = newCanvas(rot ? h : w, rot ? w : h);
    const ctx = out.getContext("2d");
    orient(ctx, o, w, h);
    ctx.drawImage(flat, 0, 0);
    return out;
  }
  // une seule photo en cache : makeThumb + analyzePhoto sur le même fichier ne la décodent qu'une fois
  let cache = null;
  function oriented(blob, side) {
    side = side || MAX_SIDE;
    if (cache && cache.blob === blob && cache.side === side) return cache.p;
    const p = orientedCanvas(blob, side);
    cache = { blob, side, p };
    p.catch(() => { if (cache && cache.p === p) cache = null; });
    return p;
  }

  async function makeThumb(blob, size) {
    size = Math.max(16, Math.min(1024, Math.round(+size || 160)));
    const c = await oriented(blob);
    const s = Math.min(c.width, c.height);
    const t = resample(c, (c.width - s) / 2, (c.height - s) / 2, s, s, size, size);
    // vise ≈ 4–8 Ko (la miniature est stockée dans localStorage)
    const budget = 8000 * (size / 160) * (size / 160);
    let url = "";
    for (const q of [0.72, 0.62, 0.52, 0.42]) {
      url = t.toDataURL("image/jpeg", q);
      if (url.length <= budget) break;
    }
    return url;
  }
  async function photoDataUrl(blob, full) {
    if (full) {
      const c = await oriented(blob, FULL_SIDE);
      let url = "";
      for (const q of [FULL_Q, 0.85, 0.75]) { url = c.toDataURL("image/jpeg", q); if (url.length <= FULL_MAX) break; }
      return url;
    }
    const c = await oriented(blob);
    let url = c.toDataURL("image/jpeg", JPEG_Q);
    if (url.length > 3500000) url = c.toDataURL("image/jpeg", 0.6);
    return url;
  }

  /* ---------- analyses ---------- */
  async function analyze(kind, input, opts) {
    opts = isObj(opts) ? opts : {};
    const signal = opts.signal || null;
    if (signal && signal.aborted) throw abortError();
    const st = getSettings();
    if (!st.key && !st.gkey) throw fail(NO_KEY, { code: "no_key" });
    if (kind === "text" && !clip(input, 10)) throw fail("Décris ce que tu as mangé (aliments et quantités).", { code: "empty_input" });
    const t0 = now();
    const predict = !!opts.predict, maxG = predict ? 10000 : 3000;
    if (isDemoKey(st.gkey || st.key)) {
      await sleep(1200, signal);
      const r = sanitize(JSON.parse(JSON.stringify(DEMO[predict ? "predict" : kind])), kind, maxG);
      Object.defineProperty(r, "_meta", { value: { demo: true, ms: Math.round(now() - t0) } });
      return r;
    }
    const dl = deadline(signal, CFG.timeoutMs);
    try {
      let content;
      if (kind === "photo") {
        // 1 à 3 photos du même repas (Groq : 3 images max par requête)
        const files = (Array.isArray(input) ? input : [input]).filter(Boolean).slice(0, 3);
        if (!files.length) throw fail("Aucune photo à analyser.", { code: "bad_image" });
        // Gemini : pleine résolution ; Groq (secours) : 1280 px, préparée seulement si besoin
        const text = photoPrompt(opts.hint, files.length) + (predict ? PREDICT : "");
        const memo = {};
        content = async (prov) => {
          const full = prov === "gemini";
          if (!memo[full]) {
            const urls = [];
            for (const f of files) urls.push(await photoDataUrl(f, full)); // l'une après l'autre : moins de mémoire sur iPhone
            memo[full] = [{ type: "text", text }, ...urls.map((url) => ({ type: "image_url", image_url: { url, detail: "high" } }))];
          }
          return memo[full];
        };
        if (dl.signal.aborted) throw abortError();
      } else {
        content = textPrompt(input) + hintBlock(opts.hint) + (predict ? PREDICT : "");
      }
      const r = await run(st, content, dl);
      const res = await enrich(sanitize(r.json, kind, maxG), dl.signal, { gkey: st.gkey, isBase: opts.isBase, onStep: opts.onStep });
      if (kind === "photo" && !predict) applyScale(res, r.json);
      Object.defineProperty(res, "_meta", {
        value: { ms: Math.round(now() - t0), usage: r.usage, model: r.model, prov: r.prov, fallback: r.fallback || "", analyse: clip(r.json.analyse, 400) },
      });
      return res;
    } catch (e) {
      throw dl.error(e);
    } finally {
      dl.done();
    }
  }
  const analyzePhoto = (file, opts) => analyze("photo", file, opts);
  const analyzeText = (text, opts) => analyze("text", text, opts);

  /* ---------- recettes : des plats qui tiennent dans un budget de kcal ---------- */
  const RECIPE_SCHEMA = {
    type: "object",
    properties: {
      plats: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" }, emoji: { type: "string" }, desc: { type: "string" }, min: { type: "number" }, img: { type: "string" },
            ing: {
              type: "array",
              items: {
                type: "object",
                properties: { n: { type: "string" }, g: { type: "number" }, k100: { type: "number" }, p100: { type: "number" } },
                required: ["n", "g", "k100", "p100"],
                additionalProperties: false,
              },
            },
            steps: { type: "array", items: { type: "string" } },
          },
          required: ["name", "emoji", "desc", "min", "img", "ing", "steps"],
          additionalProperties: false,
        },
      },
    },
    required: ["plats"],
    additionalProperties: false,
  };
  function recipePrompt(kcal, n, wish, avoid) {
    wish = clip(wish, 300);
    avoid = (Array.isArray(avoid) ? avoid : []).map((x) => clip(x, 60)).filter(Boolean).slice(-16);
    return `Tu es diététicien et chef cuisinier. Propose ${n} plats DIFFÉRENTS pour UN repas d'environ ${kcal} kcal pour UNE personne. C'est son seul vrai repas de la journée : il doit être copieux, rassasiant, riche en protéines et en légumes.
Règles :
- Plats simples à cuisiner à la maison, ingrédients de supermarché français, variés (viande, poisson, œufs, légumineuses… sauf envies contraires), jamais deux fois la même base.
- "ing" : TOUS les ingrédients, y compris huile, beurre, sauce, fromage, pain. "g" = poids CRU en grammes pour une personne (ce qu'on pèse avant de cuisiner ; riz, pâtes, semoule, lentilles : poids SEC). "k100" = kcal pour 100 g de l'ingrédient cru (table Ciqual) ; "p100" = grammes de protéines pour 100 g cru.
  Repères (cru) : riz 350, pâtes 355, semoule 360, lentilles sèches 330, pomme de terre 80, pain 270, blanc de poulet 110 (23 g de protéines), steak haché 5 % 125, bœuf à braiser 150, saumon 200, cabillaud 80, thon au naturel égoutté 115, œuf 140 (12,5 g), tofu 120, pois chiches cuits 140, huile 900, beurre 745, emmental 380, mozzarella 250, crème 15 % 165, lait de coco 180, légumes 20 à 40, avocat 160.
- La somme des g × k100 ÷ 100 doit valoir ${kcal} kcal (± 5 %) : ajuste les quantités (féculents, protéines, matière grasse) et vérifie le total AVANT de répondre.
- 3 à 10 ingrédients, noms courts en français (« Blanc de poulet », « Riz basmati (sec) »), sans sel, poivre, épices ni eau.
- "steps" : 3 à 7 étapes courtes et concrètes (durées, température du four, feu doux/vif), à l'impératif.
- "min" : temps total en minutes. "desc" : une phrase appétissante (100 caractères max). "emoji" : un seul emoji qui représente le plat.
- "img" : 2 à 4 mots-clés EN ANGLAIS pour trouver une photo de ce plat (son nom courant, ex. « chicken curry rice », « salmon poke bowl »).${wish ? `\n\nENVIES DE L'UTILISATEUR — CHAQUE plat doit les respecter (elles priment sur la règle de variété) : un ingrédient cité (« j'ai du poulet ») est dans chaque plat ; « rapide » = 20 min maximum au total ; « végétarien » = ni viande ni poisson ; « sans four » = poêle ou casserole seulement.\n« ${wish} »` : ""}${avoid.length ? `\n\nNe propose pas ces plats déjà vus : ${avoid.join(" ; ")}.` : ""}
Réponds uniquement avec un objet JSON {"plats": [...]}.`;
  }
  // nettoie la liste renvoyée par l'IA ; les kcal sont recalculées par l'app à partir des ingrédients
  function sanitizeRecipes(o) {
    const list = isObj(o) ? pick(o, ["plats", "recettes", "recipes", "dishes"]) : Array.isArray(o) ? o : null;
    const out = [];
    for (const r of Array.isArray(list) ? list : []) {
      if (!isObj(r)) continue;
      const name = cap(clip(pick(r, ["name", "nom", "plat"]), 60));
      const ing = [];
      for (const it of Array.isArray(pick(r, ["ing", "ingredients", "ingrédients"])) ? pick(r, ["ing", "ingredients", "ingrédients"]) : []) {
        if (!isObj(it)) continue;
        const n = cap(clip(pick(it, ["n", "name", "nom"]), 40));
        const g = Math.round(toNum(pick(it, ["g", "grams", "grammes"])) * 10) / 10;
        const k = Math.round(toNum(pick(it, ["k100", "kcal100"])));
        let p = Math.round(toNum(pick(it, ["p100", "prot100"])) * 10) / 10;
        if (!(p >= 0 && p <= 100)) p = 0;
        if (n && g > 0 && g < 2000 && k >= 0 && k <= 950) ing.push({ n, g, k100: k, p100: p });
      }
      const steps = (Array.isArray(r.steps) ? r.steps : []).map((x) => clip(x, 240)).filter(Boolean).slice(0, 8);
      if (!name || ing.length < 2 || !steps.length) continue;
      if (out.some((x) => normTxt(x.name) === normTxt(name))) continue;
      const min = Math.round(toNum(pick(r, ["min", "minutes", "temps"])));
      const emo = String(pick(r, ["emoji"]) || "").trim();
      out.push({
        name,
        emoji: emo && emo.length <= 8 && !/[a-z0-9<>&"]/i.test(emo) ? Array.from(emo).slice(0, 2).join("") : "🍽️",
        desc: clip(pick(r, ["desc", "description"]), 140),
        min: min >= 1 && min <= 480 ? min : null,
        img: clip(String(pick(r, ["img", "image"]) || "").replace(/[^\p{L}\p{N} '-]/gu, " ").replace(/\s+/g, " "), 60),
        ing: ing.slice(0, 12),
        steps,
      });
    }
    if (!out.length) throw fail("L'IA n'a pas proposé de plat exploitable. Réessaie.", { code: "empty" });
    return out;
  }
  // opts : { kcal, count, wish, avoid: [noms déjà vus], signal } -> { plats: [...] }
  async function suggestRecipes(opts) {
    opts = isObj(opts) ? opts : {};
    const signal = opts.signal || null;
    if (signal && signal.aborted) throw abortError();
    const kcal = Math.round(toNum(opts.kcal));
    if (!(kcal >= 150 && kcal <= 5000)) throw fail("Indique un nombre de calories entre 150 et 5 000.", { code: "empty_input" });
    const n = Math.min(6, Math.max(1, Math.round(toNum(opts.count)) || 4));
    const st = getSettings();
    if (!st.key && !st.gkey) throw fail(NO_KEY, { code: "no_key" });
    const t0 = now();
    if (isDemoKey(st.gkey || st.key)) {
      await sleep(1200, signal);
      const r = { plats: sanitizeRecipes(JSON.parse(JSON.stringify(DEMO.recipes))).slice(0, n) };
      Object.defineProperty(r, "_meta", { value: { demo: true, ms: Math.round(now() - t0) } });
      return r;
    }
    const dl = deadline(signal, CFG.timeoutMs);
    try {
      const content = recipePrompt(kcal, n, opts.wish, opts.avoid);
      const extra = { sname: "recettes", sobj: RECIPE_SCHEMA, maxTok: CFG.recipeTokens, temp: 0.8 };
      let r;
      try { r = await run(st, content, dl, extra, RECIPE_MODEL); }
      catch (e) {
        // modèle des recettes retiré par Groq : on se rabat sur celui des photos
        if (!(e && e.code === "model_not_found" && st.key)) throw e;
        r = await run({ key: st.key, model: st.model }, content, dl, extra);
      }
      const res = { plats: sanitizeRecipes(r.json).slice(0, n) };
      Object.defineProperty(res, "_meta", { value: { ms: Math.round(now() - t0), usage: r.usage, model: r.model } });
      return res;
    } catch (e) {
      throw dl.error(e);
    } finally {
      dl.done();
    }
  }

  /* ---------- test de la clé ---------- */
  // testKey() teste les réglages enregistrés ; testKey({ key, model }) teste des valeurs avant de les enregistrer
  // teste chaque clé enregistrée (Gemini puis Groq) -> { ok, model, error, results: [{ name, ok, error }] }
  async function testKey(over) {
    const st = getSettings();
    if (isObj(over)) {
      if (over.key !== undefined) st.key = cleanKey(over.key);
      if (over.gkey !== undefined) st.gkey = cleanKey(over.gkey);
      if (over.model !== undefined) st.model = cleanModel(over.model) || DEFAULT_MODEL;
    }
    if (!st.key && !st.gkey) return { ok: false, error: NO_KEY };
    if (isDemoKey(st.gkey || st.key)) return { ok: true, model: st.model, demo: true };
    const results = [];
    if (st.gkey) results.push({ name: "Gemini", ...(await testGemini(st.gkey)) });
    if (st.key) results.push({ name: "Groq", ...(await testGroq(st)) });
    const good = results.find((x) => x.ok);
    return { ok: !!good, model: good ? good.model : "", error: results.filter((x) => !x.ok).map((x) => x.error).join(" "), results };
  }
  async function testGemini(key) {
    const dl = deadline(null, CFG.testTimeoutMs);
    try {
      const res = await net(GEMINI_API + "/models", { headers: { Authorization: "Bearer " + key }, signal: dl.signal });
      if (!res.ok) return { ok: false, error: geminiError(res.status, res.text, GEMINI_MODEL).error.message };
      let list = [];
      try { list = JSON.parse(res.text).data || []; } catch (e) {}
      if (list.length && !list.some((x) => x && String(x.id).replace(/^models\//, "") === GEMINI_MODEL))
        return { ok: false, error: `Clé Gemini valide, mais le modèle « ${GEMINI_MODEL} » n'est plus proposé : l'app doit être mise à jour.` };
      return { ok: true, model: GEMINI_MODEL };
    } catch (e) {
      const err = dl.error(e);
      return { ok: false, error: err.code === "timeout" ? "Gemini ne répond pas. Vérifie ta connexion puis réessaie." : err.message };
    } finally {
      dl.done();
    }
  }
  async function testGroq(st) {
    const dl = deadline(null, CFG.testTimeoutMs);
    try {
      const res = await net(API + "/models", { headers: { Authorization: "Bearer " + st.key }, signal: dl.signal });
      const text = res.text;
      if (!res.ok) return { ok: false, error: apiError(res.status, text, st.model).error.message };
      let list = [];
      try { list = JSON.parse(text).data || []; } catch (e) {}
      const m = list.find((x) => x && x.id === st.model);
      if (list.length && (!m || m.active === false)) {
        return {
          ok: false,
          error: `Clé valide, mais le modèle IA « ${st.model} » n'est plus proposé par Groq : l'app doit être mise à jour.`,
        };
      }
      return { ok: true, model: st.model };
    } catch (e) {
      const err = dl.error(e);
      return { ok: false, error: err.code === "timeout" ? "Groq ne répond pas. Vérifie ta connexion puis réessaie." : err.message };
    } finally {
      dl.done();
    }
  }

  window.AI = {
    gptPrompt,
    parseReply,
    DEFAULT_MODEL,
    GEMINI_MODEL,
    hasKey,
    getSettings,
    setSettings,
    isDemo,
    testKey,
    makeThumb,
    analyzePhoto,
    analyzeText,
    suggestRecipes,
    offSearch,
    offProduct,
    eanOk,
    // outils internes exposés pour les tests (ne pas utiliser dans l'app)
    _t: { CFG, extractJson, sanitize, apiError, retryAfter, exifOrientation, buildBody, photoPrompt, textPrompt, photoDataUrl, autoOrients, applyOrientation, recipePrompt, sanitizeRecipes },
  };
})();
