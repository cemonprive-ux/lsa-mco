// Module « Tests en ligne » du Worker d'accès BTS MCO (vocabulaire, compréhension orale et autres évaluations notées).
// Un test = des DONNÉES dans la base D1 du Worker (tables `tests` et `test_attempts`) : créer un test ne demande ni nouveau
// Worker, ni nouvelle base, ni redéploiement. L'élève est déjà identifié (session) : pas de liste de noms.
// Les réponses attendues ne quittent jamais le serveur avant la publication du corrigé par l'enseignant.
// Les codes d'accès des tests sont saisis dans la console enseignant (jamais dans un fichier ni dans le dépôt).

const GRACE_MS = 15000;                       // marge d'envoi après l'échéance
const KINDS = ["hidden", "focus", "window", "fullscreen"];   // natures d'incident acceptées (liste blanche)
const ATTESTATION = "J'atteste avoir désactivé toutes les aides prédictives de mon téléphone et toute fonction de traduction, conformément aux instructions de mon professeur. Le non-respect de ces consignes entraînera une sanction.";

const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const fail = (status, error, message) => json({ error, message }, status);

/* ---------- utilitaires ---------- */
function rnd(n) { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; }
function perm(n) {
  let p, tries = 0;
  do {
    p = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) { const j = rnd(i + 1); [p[i], p[j]] = [p[j], p[i]]; }
    tries++;
  } while (n > 1 && tries < 30 && p.every((x, i) => x === i));   // l'ordre est toujours modifié, différent pour chaque élève
  return p;
}
function safeEq(a, b) {
  a = String(a == null ? "" : a); b = String(b == null ? "" : b);
  let d = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
const normCode = (s) => String(s == null ? "" : s).trim().toUpperCase();
const r4 = (x) => Math.round(x * 10000) / 10000;
const half = (x) => Math.round(x * 2) / 2;
const norm = (s) => String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");
/* Réponses saisies (kind "text") : casse, accents et ponctuation ignorés, tiret = espace.
   art "any" : the / a / an ou aucun article (singulier) ; art "def" : the ou aucun (pluriel) ; to : base verbale ou to + base verbale. */
const normT = (s) => String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2010-\u2015\u2212-]/g, " ").replace(/[^a-z0-9 ]/g, (c) => /\s/.test(c) ? " " : "").replace(/ +/g, " ").trim();
const isVocab = (cfg) => cfg.type === "vocab";
function textOk(q, v) {
  const n = normT(v);
  if (!n) return false;
  const arts = q.art === "any" ? ["the ", "a ", "an "] : q.art === "def" ? ["the "] : [];
  return q.acc.some((x) => {
    const b = normT(x), forms = [b];
    if (q.to) forms.push(b.startsWith("to ") ? b.slice(3) : "to " + b);
    return forms.some((f) => n === f || arts.some((a) => n === a + f));
  });
}
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (_) { return d; } };
const clean = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);

/* ---------- heure de Paris ---------- */
function tzOffset(ms) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Paris", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}
function parisMs(d, t) {
  const [y, m, da] = d.split("-").map(Number), [h, mi] = t.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, da, h, mi);
  let ms = guess - tzOffset(guess);
  const o2 = tzOffset(ms);
  if (guess - o2 !== ms) ms = guess - o2;
  return ms;
}
function slotOf(cfg) {
  const s = cfg.slot;
  if (!s || !s.date || !s.open || !s.close) return { state: "tbd" };
  const o = parisMs(s.date, s.open), c = parisMs(s.date, s.close), now = Date.now();
  return { state: now < o ? "before" : now >= c ? "closed" : "open", date: s.date, open: s.open, close: s.close, openMs: o, closeMs: c };
}

/* ---------- tables (créées au premier appel : rien à lancer à la main) ---------- */
let READY = false;
async function ensure(env) {
  if (READY) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS tests (id TEXT PRIMARY KEY, titre TEXT NOT NULL, classes TEXT NOT NULL, cfg_json TEXT NOT NULL, code TEXT, stopped_at INTEGER, published_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, prof_hash TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS test_attempts (test_id TEXT NOT NULL, student_id INTEGER NOT NULL, nom TEXT NOT NULL, classe TEXT NOT NULL, started_at INTEGER NOT NULL, deadline INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'progress', order_json TEXT, answers_json TEXT, scores_json TEXT, overrides_json TEXT, incidents_json TEXT, attest_at INTEGER, submit_kind TEXT, submitted_at INTEGER, last_seen INTEGER, PRIMARY KEY (test_id, student_id))"),
  ]);
  READY = true;
}

export async function testProfHash(env, id) {
  await ensure(env);
  const r = await env.DB.prepare("SELECT prof_hash FROM tests WHERE id = ?").bind(id).first();
  return (r && r.prof_hash) || null;
}
async function loadTest(env, id) {
  const r = await env.DB.prepare("SELECT * FROM tests WHERE id = ?").bind(clean(id, 60)).first();
  if (!r) return null;
  const cfg = parse(r.cfg_json, null);
  if (!cfg || !Array.isArray(cfg.questions)) return null;
  return { id: r.id, titre: r.titre, classes: parse(r.classes, []), cfg, code: r.code || null, stopped_at: r.stopped_at || null, published_at: r.published_at || null,
    nq: cfg.questions.length, maxpts: cfg.questions.reduce((a, q) => a + q.pts, 0) };
}

/* ---------- questions : ordre propre à l'élève, vue publique, notation ---------- */
function makeOrder(q) {
  if (q.kind === "text") return {};
  if (q.kind === "mcq") return { s: q.subs.map((s) => perm(s.options.length)) };
  if (q.kind === "tf") return { i: q.items.map((it) => perm(it.jopts.length)) };
  const groups = {};
  return { f: q.fields.map((f, fi) => {
    if (f.kind !== "select") return null;
    const key = f.group || ("f" + fi);
    return groups[key] || (groups[key] = perm(f.opts.length));
  }) };
}
/* vocabulaire : ordre des questions tiré au sort pour chaque élève (order._q) ; ailleurs, ordre d'origine */
function ordered(T, att) {
  const o = att && parse(att.order_json, {})._q;
  return Array.isArray(o) && o.length === T.nq ? o.map((i) => T.cfg.questions[i]) : T.cfg.questions;
}
function publicQ(q, ord) {
  const o = { id: q.id, pts: q.pts, kind: q.kind };
  if (q.prompt) o.prompt = q.prompt;
  if (q.kind === "mcq") o.subs = q.subs.map((s, si) => ({ prompt: s.prompt || null, max: s.max || 1, options: ord.s[si].map((i) => ({ id: i, t: s.options[i].t })) }));
  if (q.kind === "tf") o.items = q.items.map((it, ii) => ({ t: it.t, options: ord.i[ii].map((i) => ({ id: i, t: it.jopts[i].t })) }));
  if (q.kind === "fields") {
    o.tpl = q.tpl;
    o.fields = q.fields.map((f, fi) => f.kind === "select"
      ? { kind: "select", options: ord.f[fi].map((i) => ({ id: i, t: f.opts[i] })) }
      : { kind: "input", ph: f.ph || "", wide: !!f.wide, size: f.size || null, inputmode: f.inputmode || null });
  }
  return o;
}
function scoreQ(q, a) {
  if (!Array.isArray(a)) return 0;
  if (q.kind === "text") return textOk(q, a[0]) ? q.pts : 0;
  let tot = 0;
  if (q.kind === "mcq") {
    const per = q.pts / q.subs.length;
    q.subs.forEach((s, si) => {
      const max = s.max || 1;
      const sel = [...new Set((Array.isArray(a[si]) ? a[si] : []).filter(Number.isInteger))].filter((i) => i >= 0 && i < s.options.length).slice(0, max);
      const nok = s.options.filter((o) => o.ok).length;
      tot += per * sel.filter((i) => s.options[i].ok).length / nok;
    });
  } else if (q.kind === "fields") {
    const per = q.pts / q.fields.length;
    q.fields.forEach((f, fi) => {
      const v = a[fi];
      if (f.kind === "select") { if (Number.isInteger(v) && f.opts[v] === f.ans) tot += per; }
      else if ((Array.isArray(f.ans) ? f.ans : [f.ans]).some((x) => norm(x) === norm(v))) tot += per;
    });
  } else if (q.kind === "tf") {
    const per = q.pts / q.items.length;
    q.items.forEach((it, ii) => {
      const x = a[ii] || {};
      if (Number.isInteger(x.v) && x.v === (it.ans ? 1 : 0)) {
        tot += per / 2;
        if (Number.isInteger(x.j) && it.jopts[x.j] && it.jopts[x.j].ok) tot += per / 2;   // justification comptée si le verdict est juste
      }
    });
  }
  return r4(tot);
}
const scoreAll = (T, answers) => { const o = {}; T.cfg.questions.forEach((q) => { o[q.id] = scoreQ(q, answers && answers[q.id]); }); return o; };
function effective(T, att) {
  const sc = parse(att.scores_json, {}), ov = parse(att.overrides_json, {});
  let tot = 0; const per = {};
  T.cfg.questions.forEach((q) => { const v = ov[q.id] !== undefined && ov[q.id] !== null ? Number(ov[q.id]) : (sc[q.id] || 0); per[q.id] = r4(v); tot += v; });
  const total20 = r4(tot * 20 / T.maxpts);
  return { per, total: r4(tot), max: T.maxpts, total20, half20: half(total20) };
}
function answerText(q, a) {
  if (!Array.isArray(a)) return "";
  if (q.kind === "text") return String(a[0] == null ? "" : a[0]).trim();
  if (q.kind === "mcq") return q.subs.map((s, si) => (Array.isArray(a[si]) ? a[si] : []).map((i) => s.options[Number(i)] && s.options[Number(i)].t).filter(Boolean).join(" | ")).join(" // ");
  if (q.kind === "fields") return q.fields.map((f, fi) => f.kind === "select" ? (a[fi] === null || a[fi] === undefined || a[fi] === "" ? "—" : f.opts[Number(a[fi])] || "—") : String(a[fi] == null ? "—" : a[fi])).join(" ; ");
  return q.items.map((it, ii) => { const x = a[ii] || {}; return String.fromCharCode(97 + ii) + ") " + (x.v === null || x.v === undefined ? "—" : x.v ? "True" : "False") + " — " + ((it.jopts[Number(x.j)] || {}).t || "—"); }).join(" ; ");
}
const expectedText = (q) => q.kind === "text" ? q.ans || q.acc.join(" / ") : String(q.ans || "").replace(/<[^>]+>/g, "");
function review(q, a, pts, withNote) {
  const r = { id: q.id, kind: q.kind, pts: q.pts, got: pts, prompt: q.prompt || null, ans: expectedText(q) };
  if (withNote) r.note = q.note;
  if (q.kind === "text") { r.given = answerText(q, a) || null; return r; }
  if (q.kind === "mcq") r.subs = q.subs.map((s, si) => ({
    prompt: s.prompt || null, max: s.max || 1,
    options: s.options.map((o, i) => ({ t: o.t, ok: !!o.ok, why: o.ok ? null : (o.why || null), picked: (Array.isArray(a && a[si]) ? a[si] : []).includes(i) })),
  }));
  if (q.kind === "fields") {
    r.tpl = q.tpl;
    r.fields = q.fields.map((f, fi) => {
      const v = Array.isArray(a) ? a[fi] : null;
      if (f.kind === "select") { const g = Number.isInteger(v) ? (f.opts[v] == null ? null : f.opts[v]) : null; return { given: g, expected: f.ans, ok: g === f.ans }; }
      const exp = Array.isArray(f.ans) ? f.ans[0] : f.ans;
      return { given: v == null || v === "" ? null : String(v), expected: exp, ok: (Array.isArray(f.ans) ? f.ans : [f.ans]).some((x) => norm(x) === norm(v)) };
    });
  }
  if (q.kind === "tf") r.items = q.items.map((it, ii) => {
    const x = (Array.isArray(a) && a[ii]) || {};
    const ex = it.jopts.find((o) => o.ok);
    const gj = Number.isInteger(x.j) ? it.jopts[x.j] : null;
    return {
      t: it.t, expectedV: it.ans ? 1 : 0, givenV: x.v === undefined ? null : x.v, expectedJ: ex.t, givenJ: gj ? gj.t : null,
      okV: Number.isInteger(x.v) && x.v === (it.ans ? 1 : 0), okJ: !!(gj && gj.ok),
      whys: it.jopts.filter((o) => !o.ok && o.why).map((o) => ({ t: o.t, why: o.why })),
    };
  });
  return r;
}

/* ---------- incidents (surveillance renforcée) ---------- */
function cleanIncidents(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-200).map((x) => {
    const t = Number(x && x.t), d = x && x.d !== null && x.d !== undefined ? Number(x.d) : null;
    return {
      t: Number.isFinite(t) ? Math.round(t) : Date.now(),
      d: d !== null && Number.isFinite(d) ? Math.max(0, Math.min(6 * 3600, Math.round(d))) : null,
      k: KINDS.includes(x && x.k) ? x.k : "hidden",
    };
  });
}
function incStats(T, att) {
  const list = parse(att.incidents_json, []), byKind = {};
  let sec = 0, live = null;
  list.forEach((x) => { byKind[x.k] = (byKind[x.k] || 0) + 1; sec += x.d || 0; });
  const last = list[list.length - 1];
  if (last && last.d === null && att.status === "progress") live = last.k;
  const max = T.cfg.leave_alert == null ? 2 : T.cfg.leave_alert;
  return { list, n: list.length, sec, byKind, live, alert: list.length > max };
}

/* ---------- cycle de vie d'une copie ---------- */
async function finalize(env, T, att, answers, kind) {
  const ans = answers || parse(att.answers_json, {});
  const scores = scoreAll(T, ans);
  const tot = Object.values(scores).reduce((a, b) => a + b, 0);
  // une incident encore « en cours » à l'envoi est clos à cet instant
  const inc = parse(att.incidents_json, []);
  const last = inc[inc.length - 1];
  if (last && last.d === null) last.d = Math.max(0, Math.round((Date.now() - last.t) / 1000));
  await env.DB.prepare("UPDATE test_attempts SET status='done', submitted_at=?, submit_kind=?, answers_json=?, scores_json=?, incidents_json=? WHERE test_id=? AND student_id=? AND status='progress'")
    .bind(Date.now(), kind, JSON.stringify(ans), JSON.stringify(scores), JSON.stringify(inc), T.id, att.student_id).run();
  return r4(tot);
}
async function sweep(env, T) {
  const { results } = await env.DB.prepare("SELECT * FROM test_attempts WHERE test_id=? AND status='progress'").bind(T.id).all();
  const now = Date.now();
  for (const a of results || []) {
    if (T.stopped_at) await finalize(env, T, a, null, "stopped");
    else if (now > a.deadline + GRACE_MS) await finalize(env, T, a, null, "auto");
  }
}
function sanitizeAnswers(T, raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  T.cfg.questions.forEach((q) => { if (!Array.isArray(raw[q.id])) return; out[q.id] = q.kind === "text" ? [String(raw[q.id][0] == null ? "" : raw[q.id][0]).slice(0, 120)] : JSON.parse(JSON.stringify(raw[q.id])).slice(0, 12); });
  return out;
}
const getAttempt = (env, T, sid) => env.DB.prepare("SELECT * FROM test_attempts WHERE test_id=? AND student_id=?").bind(T.id, sid).first();

/* ---------- validation d'un test déposé depuis la console ---------- */
function validateTest(cfg, classes) {
  const e = [];
  if (!cfg || typeof cfg !== "object") return ["Configuration absente."];
  if (!clean(cfg.title, 120)) e.push("Titre manquant.");
  if (!Array.isArray(classes) || !classes.length) e.push("Choisir au moins une classe.");
  const d = Number(cfg.duree_min); if (!(d >= 5 && d <= 240)) e.push("Durée : entre 5 et 240 minutes.");
  const v = cfg.video || {};
  if (!isVocab(cfg) && !(v.direct || (v.host && v.id))) e.push("Vidéo : URL directe OU hôte + identifiant PeerTube.");
  if (v.host && !/^https:\/\/[a-z0-9.-]+$/i.test(v.host)) e.push("Hôte PeerTube : https://nom-de-domaine, sans chemin.");
  const s = cfg.slot || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date || "") || !/^\d{1,2}:\d{2}$/.test(s.open || "") || !/^\d{1,2}:\d{2}$/.test(s.close || "")) e.push("Créneau : date AAAA-MM-JJ, ouverture et fermeture HH:MM.");
  const qs = cfg.questions;
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > 60) { e.push("Questions : entre 1 et 60."); return e; }
  const ids = new Set();
  let tot = 0;
  qs.forEach((q) => {
    const id = q && q.id;
    if (!Number.isInteger(id) || ids.has(id)) e.push("Question : identifiant absent ou en double (" + id + ").");
    ids.add(id);
    if (!(q.pts > 0)) e.push("Q" + id + " : points invalides.");
    tot += Number(q.pts) || 0;
    if (q.kind === "mcq") {
      if (!Array.isArray(q.subs) || !q.subs.length) e.push("Q" + id + " : sous-questions absentes.");
      else q.subs.forEach((s) => { if (!Array.isArray(s.options) || s.options.length < 2 || !s.options.some((o) => o.ok)) e.push("Q" + id + " : propositions ou bonne réponse manquantes."); });
    } else if (q.kind === "fields") {
      if (typeof q.tpl !== "string" || !Array.isArray(q.fields) || !q.fields.length) e.push("Q" + id + " : texte à trous ou champs manquants.");
      else q.fields.forEach((f, i) => { if (f.kind === "select" && !(Array.isArray(f.opts) && f.opts.includes(f.ans))) e.push("Q" + id + " champ " + (i + 1) + " : la bonne réponse n'est pas dans la liste."); if (q.tpl.indexOf("[[" + i + "]]") < 0) e.push("Q" + id + " : [[" + i + "]] absent du texte."); });
    } else if (q.kind === "tf") {
      if (!Array.isArray(q.items) || !q.items.length) e.push("Q" + id + " : affirmations absentes.");
      else q.items.forEach((it) => { if (!Array.isArray(it.jopts) || it.jopts.filter((o) => o.ok).length !== 1) e.push("Q" + id + " : une seule bonne justification par affirmation."); });
    } else if (q.kind === "text") {
      if (!clean(q.prompt, 300) || !Array.isArray(q.acc) || !q.acc.length || q.acc.some((x) => !normT(x))) e.push("Q" + id + " : énoncé ou réponses acceptées manquants.");
    } else e.push("Q" + id + " : type inconnu.");
    if (isVocab(cfg) && q.kind !== "text") e.push("Q" + id + " : un test de vocabulaire ne contient que des questions à saisir.");
  });
  if (!isVocab(cfg) && Math.abs(tot - 20) > 1e-9) e.push("Le barème doit faire 20 points (actuellement " + r4(tot) + ").");
  return e;
}

/* ---------- demi-groupes : liste restreinte (cfg.seulement) ou exclusion (cfg.sauf), par noms ---------- */
function allowed(T, nom) {
  const k = norm(nom), has = (l) => Array.isArray(l) && l.some((x) => norm(x) === k);
  if (Array.isArray(T.cfg.seulement) && T.cfg.seulement.length) return has(T.cfg.seulement);
  if (Array.isArray(T.cfg.sauf) && T.cfg.sauf.length) return !has(T.cfg.sauf);
  return true;
}

/* ---------- roster d'un test (élèves des classes visées) ---------- */
async function roster(env, T) {
  const ph = T.classes.map(() => "?").join(",");
  const { results } = await env.DB.prepare("SELECT id, nom, classe FROM students WHERE classe IN (" + ph + ") ORDER BY classe, nom").bind(...T.classes).all();
  const cnt = {}; (results || []).filter((s) => allowed(T, s.nom)).forEach((s) => { cnt[s.nom] = (cnt[s.nom] || 0) + 1; });
  const col = new Intl.Collator("fr", { ignorePunctuation: true, sensitivity: "base" });
  return (results || []).filter((s) => allowed(T, s.nom)).map((s) => ({ id: s.id, key: cnt[s.nom] > 1 ? s.nom + " (" + s.classe + ")" : s.nom, nom: s.nom, classe: s.classe }))
    .sort((a, b) => col.compare(a.key, b.key));
}

/* =====================================================================
   ROUTES ÉLÈVE : /api/test/*   (s = session élève vérifiée par le Worker)
   ===================================================================== */
export async function testsStudent(env, p, b, s) {
  await ensure(env);
  if (p === "/api/test/liste") {
    const { results } = await env.DB.prepare("SELECT id FROM tests").all();
    const out = [];
    for (const r of results || []) {
      const T = await loadTest(env, r.id);
      if (!T || !T.classes.includes(s.classe) || !allowed(T, s.nom)) continue;
      const a = await getAttempt(env, T, s.studentId), sl = slotOf(T.cfg);
      out.push({ id: T.id, title: T.cfg.title, subtitle: T.cfg.subtitle || "", slot: sl.state === "tbd" ? { state: "tbd" } : { state: sl.state, date: sl.date, open: sl.open, close: sl.close }, started: !!a, done: !!a && a.status === "done", published: !!T.published_at });
    }
    return json({ tests: out });
  }
  const T = await loadTest(env, b.id);
  if (!T || !T.classes.includes(s.classe) || !allowed(T, s.nom)) return fail(404, "unknown_test", "Ce test n'est pas prévu pour votre classe ou votre groupe.");
  await sweep(env, T);
  const T2 = await loadTest(env, T.id);          // état à jour (arrêt éventuel)
  const sl = slotOf(T2.cfg);
  let att = await getAttempt(env, T2, s.studentId);

  if (p === "/api/test/statut") {
    return json({
      id: T2.id, title: T2.cfg.title, subtitle: T2.cfg.subtitle || "", nom: s.nom, duree: T2.cfg.duree_min, nq: T2.nq, maxPts: T2.maxpts, type: T2.cfg.type || "co",
      attestation: T2.cfg.attestation || ATTESTATION,
      slot: sl.state === "tbd" ? { state: "tbd" } : { state: sl.state, date: sl.date, open: sl.open, close: sl.close },
      started: !!att, done: !!att && att.status === "done", stopped: !!T2.stopped_at, published: !!T2.published_at,
    });
  }

  if (p === "/api/test/start") {
    if (!T2.code) return fail(503, "code_not_set", "Le code d'accès n'est pas encore défini.");
    if (!safeEq(normCode(b.code), normCode(T2.code))) return fail(401, "bad_code", "Code d'accès incorrect.");
    if (att && att.status === "done") return fail(409, "already_done", "Votre copie est déjà rendue.");
    if (T2.stopped_at) return fail(403, "stopped", "Le test a été arrêté par l'enseignant.");
    const now = Date.now();
    if (att) {                                       // reprise après rechargement : même ordre, même échéance
      if (now > att.deadline + GRACE_MS) { await finalize(env, T2, att, null, "auto"); return fail(409, "already_done", "Le temps est écoulé : votre copie a été envoyée."); }
    } else {
      if (sl.state === "tbd") return fail(403, "slot_tbd", "Le créneau du test n'est pas encore fixé.");
      if (sl.state === "before") return fail(403, "not_open", "Le test n'est pas encore ouvert.");
      if (sl.state === "closed") return fail(403, "closed", "Le créneau du test est terminé.");
      if (b.attest !== true) return fail(400, "attest_required", "L'attestation est obligatoire pour commencer.");
      const deadline = Math.min(now + T2.cfg.duree_min * 60000, sl.closeMs);
      const order = {}; T2.cfg.questions.forEach((q) => { order[q.id] = makeOrder(q); });
      if (isVocab(T2.cfg)) order._q = perm(T2.nq);
      await env.DB.prepare("INSERT OR IGNORE INTO test_attempts (test_id, student_id, nom, classe, started_at, deadline, status, order_json, answers_json, incidents_json, attest_at, last_seen) VALUES (?,?,?,?,?,?,'progress',?,?,?,?,?)")
        .bind(T2.id, s.studentId, s.nom, s.classe, now, deadline, JSON.stringify(order), "{}", "[]", now, now).run();
      att = await getAttempt(env, T2, s.studentId);
    }
    const order = parse(att.order_json, {});
    return json({
      deadline: att.deadline, serverNow: now,
      questions: ordered(T2, att).map((q) => publicQ(q, order[q.id])),
      answers: parse(att.answers_json, {}), incidents: parse(att.incidents_json, []),
      video: T2.cfg.video || null,            // adresse de la vidéo : envoyée seulement ici (élève identifié, bon code, créneau ouvert, copie démarrée)
    });
  }

  if (p === "/api/test/save" || p === "/api/test/incidents" || p === "/api/test/submit") {
    if (!att) return fail(404, "no_attempt", "Aucune copie en cours.");
    if (att.status === "done") return json({ done: true });
    const now = Date.now();
    if (p === "/api/test/incidents") {
      const list = cleanIncidents(b.leaves);
      await env.DB.prepare("UPDATE test_attempts SET incidents_json=?, last_seen=? WHERE test_id=? AND student_id=?").bind(JSON.stringify(list), now, T2.id, s.studentId).run();
      return json({ ok: true, n: list.length, alert: list.length > (T2.cfg.leave_alert == null ? 2 : T2.cfg.leave_alert) });
    }
    if (p === "/api/test/save") {
      const sets = ["answers_json=?", "last_seen=?"], args = [JSON.stringify(sanitizeAnswers(T2, b.answers)), now];
      if (Array.isArray(b.leaves)) { sets.push("incidents_json=?"); args.push(JSON.stringify(cleanIncidents(b.leaves))); }
      await env.DB.prepare("UPDATE test_attempts SET " + sets.join(",") + " WHERE test_id=? AND student_id=?").bind(...args, T2.id, s.studentId).run();
      return json({ ok: true, remaining: att.deadline - now });
    }
    // submit : accepté jusqu'à l'échéance + marge ; au-delà, on retient les réponses déjà enregistrées
    if (Array.isArray(b.leaves)) { att.incidents_json = JSON.stringify(cleanIncidents(b.leaves)); }
    const answers = now <= att.deadline + GRACE_MS ? sanitizeAnswers(T2, b.answers) : null;
    await finalize(env, T2, att, answers, b.auto ? "auto" : "student");
    const e = effective(T2, await getAttempt(env, T2, s.studentId));
    return json({ done: true, half20: e.half20, total: e.total, max: e.max });
  }

  if (p === "/api/test/resultat") {                  // note et, après publication, corrigé : directement, sans nom ni code
    if (!att) return fail(404, "no_copy", "Aucune copie rendue.");
    if (att.status !== "done") return json({ inProgress: true });
    const e = effective(T2, att);
    const out = { half20: e.half20, total: e.total, max: e.max, published: !!T2.published_at };
    if (T2.published_at) {
      const ans = parse(att.answers_json, {});
      out.correction = ordered(T2, att).map((q) => review(q, ans[q.id], e.per[q.id], false));
    }
    return json(out);
  }
  return fail(404, "not_found", "Introuvable.");
}

/* =====================================================================
   ROUTES ENSEIGNANT : /api/prof/tests  et  /api/prof/test/*
   (la session enseignant est déjà vérifiée par le Worker)
   ===================================================================== */
export async function testsProf(env, req, url, p, b) {
  await ensure(env);
  if (p === "/api/prof/tests") {
    const { results } = await env.DB.prepare("SELECT id FROM tests ORDER BY created_at DESC").all();
    const out = [];
    for (const r of results || []) {
      const T = await loadTest(env, r.id); if (!T) continue;
      const c = await env.DB.prepare("SELECT COUNT(*) AS n, SUM(status='done') AS d FROM test_attempts WHERE test_id=?").bind(T.id).first();
      const sl = slotOf(T.cfg);
      out.push({ id: T.id, title: T.cfg.title, classes: T.classes, nq: T.nq, slot: sl.state === "tbd" ? { state: "tbd" } : { state: sl.state, date: sl.date, open: sl.open, close: sl.close },
        started: (c && c.n) || 0, done: (c && c.d) || 0, stopped: !!T.stopped_at, published: !!T.published_at, hasCode: !!T.code });
    }
    const cl = await env.DB.prepare("SELECT id FROM classes ORDER BY position, id").all();
    return json({ tests: out, classes: (cl.results || []).map((x) => x.id) });
  }

  if (p === "/api/prof/test/save") {                 // création ou modification (modification des questions refusée si des copies existent)
    const id = clean(b.id, 40).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(id)) return fail(400, "bad_id", "Identifiant : 3 à 40 caractères (lettres minuscules, chiffres, tirets).");
    const classes = (Array.isArray(b.classes) ? b.classes : []).map((c) => clean(c, 30)).filter(Boolean);
    const cfg = b.cfg;
    const errs = validateTest(cfg, classes);
    if (errs.length) return json({ error: "invalid", message: errs.join(" "), errors: errs }, 400);
    cfg.title = clean(cfg.title, 120); cfg.subtitle = clean(cfg.subtitle, 160);
    cfg.duree_min = Math.round(Number(cfg.duree_min));
    cfg.leave_alert = Number.isInteger(cfg.leave_alert) ? cfg.leave_alert : 2;
    delete cfg.attestation;                          // texte d'attestation unique, fixé par le serveur
    const old = await loadTest(env, id), now = Date.now();
    const code = clean(b.code, 12), pc = String(b.prof_code || "").trim().slice(0, 40);
    const ph = pc ? await sha("proftest:" + id + ":" + pc) : null;
    if (old) {
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM test_attempts WHERE test_id=?").bind(id).first();
      if (n && n.n && JSON.stringify(old.cfg.questions) !== JSON.stringify(cfg.questions)) return fail(409, "has_attempts", "Des élèves ont déjà commencé : les questions ne peuvent plus être modifiées.");
    }
    if (code && !/^[A-Za-z0-9]{3,12}$/.test(code)) return fail(400, "bad_code", "Code d'accès : 3 à 12 lettres ou chiffres.");
    if (old) {
      await env.DB.prepare("UPDATE tests SET titre=?, classes=?, cfg_json=?, code=COALESCE(?, code), prof_hash=COALESCE(?, prof_hash), updated_at=? WHERE id=?")
        .bind(cfg.title, JSON.stringify(classes), JSON.stringify(cfg), code || null, ph, now, id).run();
    } else {
      await env.DB.prepare("INSERT INTO tests (id, titre, classes, cfg_json, code, prof_hash, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(id, cfg.title, JSON.stringify(classes), JSON.stringify(cfg), code || null, ph, now, now).run();
    }
    return json({ ok: true, id, created: !old });
  }

  const id = clean(url.searchParams.get("id") || b.id, 60);
  const T = await loadTest(env, id);
  if (!T) return fail(404, "unknown_test", "Test introuvable.");

  if (p === "/api/prof/test/config") {               // configuration modifiable (sans les questions détaillées ici : lecture complète)
    return json({ id: T.id, classes: T.classes, cfg: T.cfg, code: T.code });
  }
  if (p === "/api/prof/test/delete") {
    if (b.confirmation !== "SUPPRIMER") return fail(400, "confirmation", "Confirmation requise.");
    await env.DB.batch([env.DB.prepare("DELETE FROM test_attempts WHERE test_id=?").bind(T.id), env.DB.prepare("DELETE FROM tests WHERE id=?").bind(T.id)]);
    return json({ ok: true });
  }

  await sweep(env, T);
  const T2 = await loadTest(env, T.id);
  const R = await roster(env, T2);
  const { results } = await env.DB.prepare("SELECT * FROM test_attempts WHERE test_id=?").bind(T2.id).all();
  const bySid = {}; (results || []).forEach((a) => { bySid[a.student_id] = a; });
  const byKey = (k) => R.find((r) => r.key === k);

  if (p === "/api/prof/test/overview") {
    const students = R.map((r) => {
      const a = bySid[r.id];
      if (!a) return { n: r.key, classe: r.classe, status: "absent" };
      const e = effective(T2, a), x = incStats(T2, a);
      return { n: r.key, classe: r.classe, status: a.status === "done" ? "rendu" : "en cours", kind: a.submit_kind || null, started: a.started_at, submitted: a.submitted_at,
        total: a.status === "done" ? e.total : null, total20: a.status === "done" ? e.total20 : null, half20: a.status === "done" ? e.half20 : null,
        exits: x.n, exitSec: x.sec, byKind: x.byKind, live: x.live, alert: x.alert, attest: a.attest_at };
    });
    const done = students.filter((s) => s.status === "rendu");
    return json({
      code: T2.code || null,
      title: T2.cfg.title, type: T2.cfg.type || "co", maxPts: T2.maxpts, now: Date.now(), nq: T2.nq, exitsMax: T2.cfg.leave_alert == null ? 2 : T2.cfg.leave_alert, duree: T2.cfg.duree_min,
      stopped: !!T2.stopped_at, published: !!T2.published_at, stopped_at: T2.stopped_at, published_at: T2.published_at, slot: slotOf(T2.cfg), classes: T2.classes,
      counts: { total: students.length, rendu: done.length, enCours: students.filter((s) => s.status === "en cours").length, absent: students.filter((s) => s.status === "absent").length,
        alertes: students.filter((s) => s.alert).length, live: students.filter((s) => s.live).length, moyenne: done.length ? r4(done.reduce((a, s) => a + s.total20, 0) / done.length) : null,
        moyenneBrute: done.length ? r4(done.reduce((a, s) => a + s.total, 0) / done.length) : null },
      students,
    });
  }

  if (p === "/api/prof/test/attempt") {
    const r = byKey(clean(url.searchParams.get("name"), 120)), a = r && bySid[r.id];
    if (!a) return fail(404, "no_copy", "Pas de copie.");
    const ans = parse(a.answers_json, {}), e = effective(T2, a), sc = parse(a.scores_json, {}), ov = parse(a.overrides_json, {});
    return json({
      name: r.key, status: a.status, kind: a.submit_kind, started: a.started_at, submitted: a.submitted_at, attest: a.attest_at,
      incidents: incStats(T2, a).list, total20: e.total20, half20: e.half20, total: e.total, max: e.max,
      questions: ordered(T2, a).map((q, i) => ({ pos: i + 1, ...review(q, ans[q.id], e.per[q.id], true), auto: sc[q.id] === undefined ? null : sc[q.id], override: ov[q.id] === undefined ? null : ov[q.id], text: answerText(q, ans[q.id]) })),
    });
  }

  if (p === "/api/prof/test/key") return json({ title: T2.cfg.title, subtitle: T2.cfg.subtitle || "", questions: T2.cfg.questions.map((q) => review(q, null, 0, true)), full: T2.cfg.questions });

  if (p === "/api/prof/test/export") {
    return json({
      title: T2.cfg.title, type: T2.cfg.type || "co", maxPts: T2.maxpts, exitsMax: T2.cfg.leave_alert == null ? 2 : T2.cfg.leave_alert,
      questions: T2.cfg.questions.map((q) => ({ id: q.id, kind: q.kind, pts: q.pts, prompt: q.prompt || "", expected: expectedText(q) })),
      rows: R.map((r) => {
        const a = bySid[r.id];
        if (!a) return { n: r.key, classe: r.classe, status: "absent" };
        const e = effective(T2, a), x = incStats(T2, a), ans = parse(a.answers_json, {}), ok = {};
        T2.cfg.questions.forEach((q) => { ok[q.id] = e.per[q.id] >= q.pts - 0.0001; });
        return {
          n: r.key, classe: r.classe, status: a.status === "done" ? "rendu" : "en cours", kind: a.submit_kind || "", started: a.started_at, submitted: a.submitted_at,
          dureeMin: a.submitted_at ? Math.round((a.submitted_at - a.started_at) / 600) / 100 : null,
          per: e.per, ok, total: e.total, total20: e.total20, half20: e.half20, exits: x.n, exitSec: x.sec, alert: x.alert,
          exitDetail: x.list.map((z) => new Date(z.t).toISOString() + " " + z.k + " (" + (z.d == null ? "en cours" : z.d + " s") + ")").join(" ; "), attest: a.attest_at,
          answers: Object.fromEntries(T2.cfg.questions.map((q) => [q.id, answerText(q, ans[q.id])])),
        };
      }),
    });
  }

  if (req.method !== "POST") return fail(404, "not_found", "Introuvable.");

  if (p === "/api/prof/test/stop" || p === "/api/prof/test/publish") {
    const now = Date.now();
    if (!T2.stopped_at) await env.DB.prepare("UPDATE tests SET stopped_at=? WHERE id=?").bind(now, T2.id).run();
    if (p.endsWith("publish") && !T2.published_at) await env.DB.prepare("UPDATE tests SET published_at=? WHERE id=?").bind(now, T2.id).run();
    await sweep(env, await loadTest(env, T2.id));
    return json({ ok: true });
  }
  if (p === "/api/prof/test/override") {             // correction manuelle d'une question ; pts = null pour rétablir
    const r = byKey(clean(b.name, 120)), a = r && bySid[r.id], q = T2.cfg.questions.find((x) => x.id === Number(b.q));
    if (!a || !q) return fail(404, "not_found", "Introuvable.");
    const ov = parse(a.overrides_json, {});
    if (b.pts === null || b.pts === undefined || b.pts === "") delete ov[q.id];
    else { const v = Number(b.pts); if (!Number.isFinite(v) || v < 0 || v > q.pts) return fail(400, "bad_pts", "Points invalides."); ov[q.id] = v; }
    await env.DB.prepare("UPDATE test_attempts SET overrides_json=? WHERE test_id=? AND student_id=?").bind(JSON.stringify(ov), T2.id, a.student_id).run();
    return json({ ok: true });
  }
  return fail(404, "not_found", "Introuvable.");
}
