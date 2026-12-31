// Vérifications locales du module « Tests » (vocabulaire ; SQLite en mémoire, aucun accès à Cloudflare).
// Questions fictives : ne jamais écrire ici les questions, réponses ou codes d'un vrai test (dépôt public).
import worker from './dist/worker.js';
import { makeDB } from './shim.mjs';
const Q = [
  { prompt: 'Traduire en anglais : un chat', acc: ['cat'], art: 'any' },
  { prompt: 'Traduire en anglais : les chiens', acc: ['dogs'], art: 'def' },
  { prompt: 'Traduire en anglais : courir', acc: ['to run', 'to jog'], to: true },
  { prompt: 'Traduire en anglais : un petit-déjeuner tardif', acc: ['late-morning meal'], art: 'any' },
  { prompt: 'Traduire en anglais : café (lieu)', acc: ['cafe'], art: 'any' },
  { prompt: 'Traduire en anglais : bleu', acc: ['blue'] },
  ...Array.from({ length: 34 }, (_, i) => ({ prompt: 'Écrire le mot : m' + i, acc: ['m' + i] })),
].map((q, i) => ({ id: i + 1, pts: 1, kind: 'text', ...q }));
const env = { DB: makeDB(), ADMIN_PASSWORD: 'prof-pw', HASH_SECRET: 'h', ALLOWED_ORIGINS: '*', APP_URL: 'https://x' };
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('ÉCHEC :', m); } };
async function call(method, path, body, tok, ip) {
  const headers = { 'content-type': 'application/json', 'CF-Connecting-IP': ip || '1.1.1.1' }; if (tok) headers.Authorization = 'Bearer ' + tok;
  const r = await worker.fetch(new Request('http://x' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (_) {}
  return { s: r.status, j, t };
}
const P = (p, b, t, ip) => call('POST', p, b, t, ip), G = (p, t) => call('GET', p, null, t);
const mk = async (nom, classe, code) => {
  await env.DB.prepare('INSERT OR IGNORE INTO classes (id, position) VALUES (?,0)').bind(classe).run();
  await env.DB.prepare('INSERT INTO students (nom, classe, created_at) VALUES (?,?,?)').bind(nom, classe, new Date().toISOString()).run();
  const st = await env.DB.prepare('SELECT id FROM students WHERE nom=? AND classe=?').bind(nom, classe).first();
  return (await P('/api/activation', { eleve_id: st.id, classe, code, confirmation: code })).j.token;
};
const tA = await mk('AAA Alice', 'C1', '7391'), tB = await mk('BBB Bob', 'C1', '5827'), tC = await mk('CCC Chloé', 'C1', '6194'), tD = await mk('DDD Dan', 'C2', '8253');
const pr = (await P('/api/prof/login', { password: 'prof-pw' })).j.token;
const T0 = Date.now(); let shift = 0; const real = Date.now; Date.now = () => real() + shift;
const paris = (ms) => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).reduce((o, x) => (o[x.type] = x.value, o), {});
// créneau fictif : demain, 9 h à 9 h 45 (évite tout passage de minuit)
const d1 = paris(T0 + 86400000), slot = { date: `${d1.year}-${d1.month}-${d1.day}`, open: '09:00', close: '09:45' };
const cfg = () => ({ type: 'vocab', title: 'Essai vocabulaire', subtitle: 'Vocabulaire', duree_min: 45, slot: { ...slot }, questions: JSON.parse(JSON.stringify(Q)) });
const ID = 'essai-voc', B = (o) => ({ id: ID, ...o });

let r = await P('/api/prof/test/save', B({ classes: ['C1'], cfg: cfg(), code: 'abcd', prof_code: 'PROFX' }), pr); ok(r.j.created, 'création sans vidéo ni barème de 20 : ' + r.t);
const bad = cfg(); bad.questions[0].acc = []; r = await P('/api/prof/test/save', { id: 'bad', classes: ['C1'], cfg: bad }, pr); ok(r.s === 400, 'question sans réponse refusée');
r = await P('/api/test/statut', B(), tD); ok(r.s === 404, 'autre classe refusée');
r = await P('/api/test/statut', B(), tA); ok(r.j.type === 'vocab' && r.j.nq === 40 && r.j.maxPts === 40 && r.j.slot.state === 'before', 'statut'); ok(!/"acc"|abcd|PROFX|prompt/.test(r.t), 'statut sans question, réponse ni code');
r = await P('/api/test/start', B({ code: 'abcd', attest: true }), tA); ok(r.s === 403 && r.j.error === 'not_open', 'avant 9 h : refusé');
// calage de l'horloge sur 9 h 02
let sl = (await P('/api/test/statut', B(), tA)).j.slot; const ovw = (await G('/api/prof/test/overview?id=' + ID, pr)).j; shift = ovw.slot.openMs + 120000 - real();
r = await P('/api/test/start', B({ code: 'faux', attest: true }), tA); ok(r.s === 401, 'mauvais code');
r = await P('/api/test/start', B({ code: 'abcd' }), tA); ok(r.s === 400, 'attestation obligatoire');
const sA = await P('/api/test/start', B({ code: ' ABCD ', attest: true }), tA), sB = await P('/api/test/start', B({ code: 'abcd', attest: true }), tB);
ok(sA.s === 200 && sA.j.questions.length === 40, 'démarrage'); ok(!/"acc"|"art"|"to"|"ans"/.test(sA.t), 'aucune réponse attendue transmise');
ok(sA.j.deadline === ovw.slot.closeMs, 'retardataire : échéance bornée à la fermeture');
const ids = (s) => s.j.questions.map((q) => q.id).join(); ok(ids(sA) !== ids(sB) && ids(sA) !== Q.map((q) => q.id).join(), 'ordre propre à chaque élève');
ok([...sA.j.questions].sort((a, b) => a.id - b.id).every((q, i) => q.id === i + 1), 'les 40 questions, une fois chacune');
const sA2 = await P('/api/test/start', B({ code: 'abcd' }), tA); ok(ids(sA2) === ids(sA) && sA2.j.deadline === sA.j.deadline, 'reprise : même ordre, même échéance');
// tolérances (vérifiées une à une sur des copies d'essai)
const grade = async (id, v) => {
  await env.DB.prepare("DELETE FROM test_attempts WHERE test_id=? AND nom='CCC Chloé'").bind(ID).run();
  await P('/api/test/start', B({ code: 'abcd', attest: true }), tC); return (await P('/api/test/submit', B({ answers: { [id]: [v] } }), tC)).j.total;
};
for (const [id, v, e] of [[1, 'cat', 1], [1, 'a cat', 1], [1, 'The  Cat.', 1], [1, 'an cat', 1], [1, 'cats', 0], [1, '', 0], [2, 'dogs', 1], [2, 'the dogs', 1], [2, 'a dogs', 0], [2, 'dog', 0], [3, 'run', 1], [3, 'to run', 1], [3, 'To Jog', 1], [3, 'running', 0], [3, 'a run', 0], [4, 'a late morning meal', 1], [4, 'late‑morning meal', 1], [4, 'latemorning meal', 0], [5, 'café', 1], [6, 'the blue', 0], [6, 'BLUE', 1]]) ok(await grade(id, v) === e, `tolérance : « ${v} » attendu ${e}`);
const all = (k) => Object.fromEntries(Q.slice(0, k).map((q) => [q.id, [q.acc[0]]]));
r = await P('/api/test/save', B({ answers: all(5), leaves: [{ t: Date.now(), d: null, k: 'window' }] }), tA); ok(r.j.ok, 'sauvegarde');
// code enseignant propre au test
r = await P('/api/prof/test/login', B({ password: 'nope' }), null, '2.2.2.2'); ok(r.s === 401, 'mauvais code enseignant');
const tp = (await P('/api/prof/test/login', B({ password: 'PROFX' }), null, '2.2.2.2')).j.token; ok(!!tp, 'code enseignant accepté');
r = await G('/api/prof/test/overview?id=' + ID, tp); ok(r.s === 200 && r.j.code === 'abcd' && r.j.counts.enCours === 2 && r.j.students.find((s) => s.n === 'AAA Alice').live === 'window', 'console du test : code, suivi, incident en direct');
await P('/api/prof/test/save', { id: 'autre', classes: ['C1'], cfg: cfg(), code: 'zzz1' }, pr);
for (const p of ['/api/prof/etat', '/api/prof/tests', '/api/prof/journal', '/api/prof/test/config?id=' + ID, '/api/prof/test/overview?id=autre']) { r = await G(p, tp); ok(r.s === 401, 'code de test sans accès à ' + p); }
r = await P('/api/prof/test/delete', B({ confirmation: 'SUPPRIMER' }), tp); ok(r.s === 401, 'code de test : pas de suppression');
r = await P('/api/prof/test/stop', { id: 'autre' }, tp); ok(r.s === 401, "code de test : pas d'action sur un autre test");
r = await P('/api/prof/ouvrir', {}, tp); ok(r.s === 401, "code de test : pas d'ouverture du site en enseignant");
r = await P('/api/session', { page: 'x' }, tp); ok(r.j.ok === false, "code de test : pas d'entrée sur le site");
r = await P('/api/prof/test/login', { id: 'autre', password: '' }, null, '3.3.3.3'); ok(r.s === 401, 'test sans code enseignant : connexion impossible');
for (let i = 0; i < 5; i++) r = await P('/api/prof/test/login', B({ password: 'x' + i }), null, '4.4.4.4'); ok(r.s === 423, 'verrouillage après 5 essais');
r = await P('/api/prof/test/login', B({ password: 'PROFX' }), null, '4.4.4.4'); ok(r.s === 423, 'verrouillé même avec le bon code');
r = await G('/api/prof/test/overview?id=' + ID, tA); ok(r.s === 401, 'console refusée à un élève');
// rendu, note, correction manuelle, publication
r = await P('/api/test/submit', B({ answers: all(25), leaves: [{ t: Date.now() - 4000, d: 4, k: 'window' }, { t: Date.now(), d: 1, k: 'zzz' }] }), tA); ok(r.j.total === 25 && r.j.max === 40 && r.j.half20 === 12.5, 'note 25/40 = 12,5/20');
r = await P('/api/test/resultat', B(), tA); ok(r.j.half20 === 12.5 && !r.j.correction, 'note seule avant publication');
r = await G('/api/prof/test/attempt?id=' + ID + '&name=' + encodeURIComponent('AAA Alice'), tp); ok(r.j.questions.map((q) => q.id).join() === ids(sA) && r.j.questions[0].pos === 1 && r.j.incidents[1].k === 'hidden', "copie dans l'ordre de l'élève, incidents");
r = await P('/api/prof/test/override', B({ name: 'AAA Alice', q: 40, pts: 1 }), tp); ok(r.j.ok, 'correction manuelle'); r = await P('/api/test/resultat', B(), tA); ok(r.j.total === 26 && r.j.half20 === 13, 'note mise à jour');
// fin du temps : rendu automatique
await P('/api/test/save', B({ answers: all(10) }), tB); shift = ovw.slot.closeMs + 20000 - real();
r = await P('/api/test/submit', B({ answers: all(40), auto: true }), tB); r = await P('/api/test/resultat', B(), tB); ok(r.j.total === 10, 'après échéance : seules les réponses enregistrées comptent');
r = await G('/api/prof/test/export?id=' + ID, tp); ok(r.j.rows.length === 3 && r.j.maxPts === 40 && r.j.questions[0].expected === 'cat', 'export');
r = await P('/api/prof/test/publish', B(), tp); r = await P('/api/test/resultat', B(), tA); ok(r.j.correction.length === 40 && r.j.correction.map((q) => q.id).join() === ids(sA) && r.j.correction[0].ans, "corrigé publié, dans l'ordre de l'élève");
r = await G('/api/classes'); ok(r.j.classes.length === 2, 'routes existantes intactes'); r = await G('/prof/tests'); ok(r.s === 200, 'page console des tests');
console.log(`${n - fails}/${n} vérifications`); process.exit(fails ? 1 : 0);
