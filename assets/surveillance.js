/* Surveillance renforcée des tests en ligne · module autonome, sans dépendance (Maxens Blanchet, déc. 2026).
   Même fichier pour toutes les web apps de tests (tests d'anglais, tests de compréhension orale).

   Détecte quatre incidents :
   - hidden     : page quittée (autre onglet ou application, écran verrouillé) ;
   - focus      : page plus active (autre fenêtre touchée : écran partagé, fenêtre flottante, volet de notifications) ;
   - window     : fenêtre réduite (écran partagé, fenêtre flottante, fenêtre redimensionnée) ;
   - fullscreen : sortie du plein écran (si le plein écran a pu être activé au démarrage).
   Pendant un incident, la question est masquée par l'écran « Test en pause ». Chaque incident affiche en rouge
   « … vient d'être signalé à votre enseignant » et est transmis aussitôt au serveur par l'application hôte.
   En plus : écran maintenu allumé (Wake Lock) et filigrane au nom de l'élève.

   Intégration (page élève) :
   1. Dans le gestionnaire du clic « Commencer le test » (geste de l'élève, AVANT tout await) : LSAGuard.requestFullscreen();
   2. Test démarré : LSAGuard.start({ name, now, onIncident(inc){ leaves.push(inc); envoi immédiat }, onEnd(inc){ sauvegarde },
      onChange(inc){ envoi } });  (onChange : l'incident en cours change de nature, ex. perte de focus puis page quittée)
      inc = { t: horodatage (ms), d: durée en s (null tant que l'incident dure), k: "hidden" | "focus" | "window" | "fullscreen" }.
      L'objet est modifié sur place (k, d) : le garder tel quel dans la liste envoyée au serveur.
   3. Copie envoyée : LSAGuard.stop();
   Côté serveur : conserver le champ k (liste blanche ci-dessus, « hidden » par défaut) ; console : LSAGuard.LABELS. */
(function () {
  "use strict";
  var REASONS = {
    hidden: "Vous avez quitté la page du test.",
    focus: "La page du test n’était plus active : une autre fenêtre ou application a été touchée.",
    window: "La fenêtre du test a été réduite (écran partagé ou fenêtre flottante).",
    fullscreen: "Vous êtes sorti du plein écran."
  };
  var LABELS = { hidden: "page quittée", focus: "focus perdu", window: "fenêtre réduite", fullscreen: "plein écran quitté" };
  var SHORT = { hidden: "Page quittée", focus: "Perte de focus", window: "Fenêtre réduite", fullscreen: "Sortie du plein écran" };
  var RANK = { focus: 1, fullscreen: 2, window: 3, hidden: 4 };
  var RED = "Ce problème vient d’être signalé à votre enseignant.";

  var CSS = "" +
    "#lsa-guard{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:24px;" +
    "padding-top:calc(24px + env(safe-area-inset-top,0px));padding-bottom:calc(24px + env(safe-area-inset-bottom,0px));" +
    "background:#F2F2F7;font:17px/1.4 -apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Helvetica Neue\",Roboto,Arial,sans-serif;color:#000;" +
    "-webkit-user-select:none;user-select:none}" +
    "#lsa-guard[hidden]{display:none}" +
    "#lsa-guard .g-card{max-width:420px;width:100%;background:#fff;border-radius:14px;padding:24px 20px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.08)}" +
    "#lsa-guard .g-ico{width:56px;height:56px;margin:0 auto 12px;border-radius:50%;background:#FF3B30;color:#fff;font:700 32px/56px -apple-system,Arial,sans-serif}" +
    "#lsa-guard h2{margin:0 0 8px;font-size:22px;font-weight:700;letter-spacing:-.02em}" +
    "#lsa-guard .g-why{margin:0 0 12px;color:#3C3C43}" +
    "#lsa-guard .g-red{margin:0 0 12px;color:#D70015;font-weight:700}" +
    "#lsa-guard .g-help{margin:0 0 18px;font-size:15px;color:#6C6C70}" +
    "#lsa-guard .g-btn{width:100%;min-height:50px;border:0;border-radius:12px;background:#007AFF;color:#fff;font:600 17px -apple-system,Arial,sans-serif}" +
    "#lsa-toast{position:fixed;left:12px;right:12px;top:calc(10px + env(safe-area-inset-top,0px));z-index:2147483647;margin:0 auto;max-width:560px;" +
    "padding:12px 16px;border-radius:12px;background:#D70015;color:#fff;font:600 15px/1.35 -apple-system,BlinkMacSystemFont,Roboto,Arial,sans-serif;" +
    "box-shadow:0 6px 20px rgba(0,0,0,.18);transition:opacity .25s}" +
    "#lsa-toast[hidden]{display:none}" +
    "#lsa-wm{position:fixed;inset:-50%;z-index:2147483000;pointer-events:none;display:flex;flex-wrap:wrap;align-content:center;gap:56px 72px;" +
    "transform:rotate(-28deg);opacity:.07;font:600 15px -apple-system,Arial,sans-serif;color:#000;white-space:nowrap;overflow:hidden;" +
    "-webkit-user-select:none;user-select:none}" +
    "@media (prefers-color-scheme:dark){#lsa-guard{background:#000;color:#fff}#lsa-guard .g-card{background:#1C1C1E}" +
    "#lsa-guard .g-why{color:#EBEBF5}#lsa-guard .g-red{color:#FF453A}#lsa-guard .g-help{color:#8E8E93}#lsa-wm{color:#fff;opacity:.09}}";

  var O = null, on = false, cur = null, t0 = 0;
  var cause = { hidden: false, focus: false, window: false, fullscreen: false };
  var fsWanted = false, base = 0, baseW = 0, kb = 0, prevReduced = false, lastTextFocus = 0;
  var winTimer = null, startTimer = null, toastTimer = null, poll = null, lock = null, els = {}, ls = [];

  var isAndroid = function () { return /Android/i.test(navigator.userAgent || ""); };
  var fsEl = function () { return document.fullscreenElement || document.webkitFullscreenElement || null; };
  var isText = function (el) {
    el = el || document.activeElement;
    return !!el && (el.tagName === "TEXTAREA" || el.isContentEditable ||
      (el.tagName === "INPUT" && !/^(button|checkbox|radio|submit|reset|range|color|file|image)$/i.test(el.type || "")));
  };
  /* dimensions de la fenêtre : Android = fenêtre du navigateur (insensible au clavier), ailleurs = zone d'affichage de la page */
  function dims() {
    var de = document.documentElement;
    if (isAndroid() && window.outerWidth > 0 && window.outerHeight > 0) return { w: window.outerWidth, h: window.outerHeight };
    return { w: (de && de.clientWidth) || 0, h: (de && de.clientHeight) || 0 };
  }
  function touch() {
    try { if (window.matchMedia && window.matchMedia("(pointer:coarse)").matches) return true; } catch (e) {}
    return (navigator.maxTouchPoints || 0) > 0;
  }
  function reducedNow() {
    var d = dims(), a = d.w * d.h;
    if (!a) return false;
    if (!fsEl()) { if (a > base) { base = a; baseW = d.w; } }
    var sa = (screen && screen.width > 0 && screen.height > 0) ? screen.width * screen.height : 0;
    var red = (base && a < 0.72 * base) || (touch() && sa && a / sa < 0.6);
    var sameW = baseW && Math.abs(d.w - baseW) <= baseW * 0.05;
    /* clavier qui réduit la page (anciens navigateurs) : réduction en hauteur seule, apparue juste après la mise au point d'un champ */
    if (red && sameW && isText()) {
      if (!kb && !prevReduced && Date.now() - lastTextFocus < 1500) kb = a;
      if (kb) red = a < 0.72 * kb;
    } else if (!red || !isText()) kb = 0;
    prevReduced = red || !!kb;
    return red;
  }
  function checkWindow() { if (!on) return; cause.window = reducedNow(); evaluate(); }
  function soonWindow() { clearTimeout(winTimer); winTimer = setTimeout(checkWindow, 700); }

  function kind() { var k = null; for (var c in cause) if (cause[c] && (!k || RANK[c] > RANK[k])) k = c; return k; }
  function build() {
    if (els.guard) return;
    var st = document.getElementById("lsa-guard-css");
    if (!st) { st = document.createElement("style"); st.id = "lsa-guard-css"; st.textContent = CSS; document.head.appendChild(st); }
    var g = document.createElement("div"); g.id = "lsa-guard"; g.hidden = true;
    g.setAttribute("role", "alertdialog"); g.setAttribute("aria-modal", "true"); g.setAttribute("aria-labelledby", "lsa-guard-t");
    g.innerHTML = '<div class="g-card"><div class="g-ico" aria-hidden="true">!</div><h2 id="lsa-guard-t">Test en pause</h2>' +
      '<p class="g-why"></p><p class="g-red"></p><p class="g-help">Revenez sur cette page, en plein écran, pour continuer. Le temps continue de s’écouler.</p>' +
      '<button type="button" class="g-btn">Reprendre le test</button></div>';
    document.body.appendChild(g);
    var t = document.createElement("div"); t.id = "lsa-toast"; t.hidden = true; t.setAttribute("role", "alert"); document.body.appendChild(t);
    g.querySelector(".g-btn").addEventListener("click", function () {
      if (fsWanted && !fsEl()) G.requestFullscreen();
      try { window.focus(); } catch (e) {}
      cause.focus = false; checkWindow();
    });
    els = { st: st, guard: g, toast: t, why: g.querySelector(".g-why"), red: g.querySelector(".g-red") };
  }
  function watermark(name) {
    if (!name || els.wm) return;
    var w = document.createElement("div"); w.id = "lsa-wm"; w.setAttribute("aria-hidden", "true");
    var s = ""; for (var i = 0; i < 160; i++) s += "<span>" + String(name).replace(/[&<>"']/g, "") + "</span>";
    w.innerHTML = s; document.body.appendChild(w); els.wm = w;
  }
  function toast(k) {
    if (!els.toast) return;
    els.toast.textContent = "⚠ " + SHORT[k] + " : " + RED.charAt(0).toLowerCase() + RED.slice(1);
    els.toast.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { if (els.toast) els.toast.hidden = true; }, 8000);
  }
  function show(k) {
    if (!els.guard) return;
    if (!k) { els.guard.hidden = true; return; }
    els.why.textContent = REASONS[k];
    els.red.textContent = cur ? RED : "";
    els.guard.hidden = false;
  }
  function begin() {
    var k = kind(); if (!k || cur) return;
    cur = { t: Math.round(O.now()), d: null, k: k }; t0 = Date.now();
    try { O.onIncident(cur); } catch (e) {}
    show(k); toast(k);
  }
  function finish() {
    var inc = cur; cur = null;
    inc.d = Math.max(0, Math.round((Date.now() - t0) / 1000));
    try { O.onEnd(inc); } catch (e) {}
    toast(inc.k);
  }
  function evaluate() {
    if (!on) return;
    var k = kind();
    if (k && !cur) {
      show(k);
      /* page quittée, fenêtre réduite (déjà confirmée après 0,7 s), plein écran quitté : incident immédiat ;
         perte de focus : confirmée après 0,35 s (évite les micro-coupures) */
      if (cause.hidden || cause.window || cause.fullscreen) { clearTimeout(startTimer); startTimer = null; begin(); }
      else if (!startTimer) startTimer = setTimeout(function () { startTimer = null; if (on && kind()) begin(); }, 350);
    } else if (k && cur) {
      if (RANK[k] > RANK[cur.k]) { cur.k = k; try { O.onChange(cur); } catch (e) {} }
      show(k);
    } else if (!k) {
      clearTimeout(startTimer); startTimer = null;
      show(null);
      if (cur) finish();
    }
  }
  function wake() {
    try { if (navigator.wakeLock && !lock && document.visibilityState === "visible") navigator.wakeLock.request("screen").then(function (l) { lock = l; l.addEventListener("release", function () { lock = null; }); }).catch(function () {}); } catch (e) {}
  }
  function listen(t, ev, f, o) { t.addEventListener(ev, f, o); ls.push([t, ev, f, o]); }

  var G = {
    REASONS: REASONS, LABELS: LABELS,
    label: function (k) { return LABELS[k] || LABELS.hidden; },
    /* à appeler dans le geste de l'élève (clic « Commencer le test »), avant tout await */
    requestFullscreen: function () {
      var el = document.documentElement, f = el && (el.requestFullscreen || el.webkitRequestFullscreen);
      if (!f) return Promise.resolve(false);
      try {
        var p = f.call(el, { navigationUI: "hide" });
        return Promise.resolve(p).then(function () { if (fsEl()) { fsWanted = true; cause.fullscreen = false; evaluate(); } return !!fsEl(); }, function () { return false; });
      } catch (e) { return Promise.resolve(false); }
    },
    start: function (opts) {
      if (on) return;
      var nop = function () {};
      O = { now: opts.now || Date.now, onIncident: opts.onIncident || nop, onEnd: opts.onEnd || nop, onChange: opts.onChange || opts.onEnd || nop };
      on = true; cur = null; base = 0; baseW = 0; kb = 0; prevReduced = false;
      cause = { hidden: document.visibilityState === "hidden", focus: false, window: false, fullscreen: false };
      build(); watermark(opts.name); wake();
      listen(document, "visibilitychange", function () { cause.hidden = document.visibilityState === "hidden"; if (!cause.hidden) { wake(); soonWindow(); } evaluate(); });
      listen(window, "pagehide", function () { cause.hidden = true; evaluate(); });
      listen(window, "pageshow", function () { cause.hidden = document.visibilityState === "hidden"; evaluate(); });
      listen(window, "blur", function (e) { if (e.target === window || e.target === document) { cause.focus = true; evaluate(); } });
      listen(window, "focus", function (e) { if (e.target === window || e.target === document) { cause.focus = false; evaluate(); soonWindow(); } });
      listen(window, "resize", soonWindow);
      listen(window, "orientationchange", soonWindow);
      if (window.visualViewport) listen(window.visualViewport, "resize", soonWindow);
      var tf = function (e) { if (isText(e.target)) lastTextFocus = Date.now(); };
      listen(document, "focusin", tf); listen(document, "pointerdown", tf, true); listen(document, "touchstart", tf, { capture: true, passive: true });
      var fc = function () { cause.fullscreen = fsWanted && !fsEl(); soonWindow(); evaluate(); };
      listen(document, "fullscreenchange", fc); listen(document, "webkitfullscreenchange", fc);
      poll = setInterval(function () {
        if (cause.focus && typeof document.hasFocus === "function" && document.hasFocus()) { cause.focus = false; evaluate(); }
        checkWindow();
      }, 1000);
      checkWindow();
      evaluate();
    },
    stop: function () {
      if (!on) return;
      if (cur) finish();
      on = false; clearInterval(poll); clearTimeout(winTimer); clearTimeout(startTimer); startTimer = null;
      ls.forEach(function (x) { x[0].removeEventListener(x[1], x[2], x[3]); }); ls = [];
      try { if (lock) lock.release(); } catch (e) {} lock = null;
      try { if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (e) {}
      fsWanted = false;
      ["guard", "wm"].forEach(function (k) { if (els[k]) els[k].remove(); });
      els = els.toast ? { toast: els.toast } : {};
    },
    active: function () { return on; },
    current: function () { return cur; }
  };
  window.LSAGuard = G;
})();
