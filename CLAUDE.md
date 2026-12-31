# Règles du dépôt lsa-mco

## Tests en ligne : surveillance renforcée (règle de l'auteur, 17/12/2026)

Tout test ou évaluation en ligne proposé aux élèves depuis cette application (carte de la rubrique Tests qui ouvre un
serveur de test Cloudflare, ou évaluation intégrée à une page du site) applique la surveillance renforcée, sans la redemander :

- module unique `surveillance.js` (référence : projet claude.ai « Web-app BTS SIO », `sio-server/src/surveillance.js`
  et `SURVEILLANCE.md` ; aussi dans les compétences « test-anglais-en-ligne-sio » et « test-co-en-ligne »,
  dossier `references/`), inclus avant le script de la page élève ;
- plein écran demandé au clic « Commencer le test » ;
- quatre incidents enregistrés (heure, durée, nature) et envoyés aussitôt à l'enseignant : page quittée, perte de focus
  (autre fenêtre ou application touchée), fenêtre réduite (écran partagé, fenêtre flottante), sortie du plein écran ;
- question masquée par l'écran « Test en pause » pendant l'incident ;
- à chaque incident, message **en rouge** : « … ce problème vient d'être signalé à votre enseignant », puis bandeau rouge
  permanent « Incident signalé à l'enseignant : <nature> · N incidents au total » ;
- écran maintenu allumé, filigrane au nom de l'élève ; console enseignant : natures, durées, incident en cours, alerte
  au-delà de 2 incidents ;
- console enseignant : alerte sonore à chaque nouvel incident (module `alerte-console.js`, même référence : trois bips,
  bandeau rouge « Nouvel incident : NOM (nature) », 🔔 dans le titre de l'onglet, bouton « Alerte sonore »,
  actualisation toutes les 5 s pendant le test) ; pas de sirène sur le téléphone de l'élève ;
- rappeler à l'enseignant l'essai réel avant un test noté (Android dont Samsung, iPhone, ordinateur).

Modifier ce fichier ne change pas le site : ne pas toucher à `version.json` pour cela.

## Écran d'accès (identification des étudiants, 24/12/2026)

Toutes les pages sauf `coach-grammaire.html` chargent `assets/auth-gate.js` avant `assets/app-nav.js`. Le script
interroge le Worker Cloudflare `lsa-mco-acces` (https://lsa-mco-acces.cemonprive.workers.dev, base D1 `lsa-mco-acces`,
classes « TS1MCO1 » et « TS1MCO2 »), sur le modèle de la web app DSCG.
Console enseignant « MCO-Prof » : https://lsa-mco-acces.cemonprive.workers.dev/prof (ajout, import, suppression,
réinitialisation des codes, journaux). Sources du Worker : dossier `worker-acces/` (ne change pas le site : pas de
`version.json` pour une modification limitée à ce dossier). Secrets `ADMIN_PASSWORD` et `HASH_SECRET` : uniquement dans
Cloudflare, jamais dans le dépôt. Toute nouvelle page HTML du site doit inclure
`<script src="assets/auth-gate.js?v=3"></script>` juste avant le script `app-nav.js`.

## Temps par rubrique (31/12/2026)

`auth-gate.js` envoie à `/api/session` la rubrique de chaque page (`rubrique`) : « Accueil » pour `index.html`, sinon la
catégorie (`ct`) de la ressource cliquée dans `ALL` de l'accueil, mémorisée dans `sessionStorage` (clé `lsa-rub`).
La base D1 a une colonne `consultations.rubrique` ; la console (onglet Journaux) affiche le temps par élève et par
rubrique et l'export Excel a une feuille « Temps par rubrique ».

## Tests en ligne : module du Worker d'accès (31/12/2026)

Les tests notés (vocabulaire, compréhension orale) des classes TS1MCO1 et TS1MCO2 ne créent plus de Worker ni de base : ce sont des données du
Worker `lsa-mco-acces` (`worker-acces/tests.js`, console `/prof/tests`, page élève `test.html?id=…`). Voir `worker-acces/TESTS.md`.
Ne jamais mettre de questions, réponses, codes ou listes d'étudiants dans ce dépôt public.

Fiches de la rubrique Tests (`TE` dans `index.html`) : toujours indiquer `cl:'TS1MCO1'` ou `cl:'TS1MCO2'` pour que seuls les étudiants de cette classe
voient la fiche (classe fournie par `auth-gate.js` dans `window.LSA_USER` ; l'enseignant voit tout), et `from` = 5 minutes avant le début.
