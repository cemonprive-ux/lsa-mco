# Module « Tests en ligne » du Worker lsa-mco-acces

Un test est une DONNÉE (tables D1 `tests` et `test_attempts`, créées automatiquement au premier appel) : créer un test ne demande ni nouveau Worker, ni nouvelle base, ni redéploiement.

## Pour l'enseignant
1. Ouvrir `/prof`, se connecter, puis « Tests en ligne → » (page `/prof/tests`).
2. « Nouveau test » : identifiant, classes, code d'accès (3 à 12 lettres ou chiffres, saisi ici, jamais dans un fichier), réglages (titre, durée, vidéo, créneau) et questions (JSON, barème = 20 points).
3. Adresse élève : `https://cemonprive-ux.github.io/lsa-mco/test.html?id=<identifiant>` (fiche à ajouter dans `index.html` seulement sur instruction).
4. Le jour J : la console du test affiche le code en haut, le suivi en direct, les incidents (alerte sonore), « Arrêter », « Clôturer et publier la correction », exports et PDF.

## Tests de vocabulaire (`"type": "vocab"`)
- Réglages : `type`, `title`, `subtitle`, `duree_min`, `leave_alert`, `slot` ; pas de vidéo ; 1 point par question, note convertie sur 20 au demi-point.
- Question : `{"id":1,"pts":1,"kind":"text","prompt":"Traduire en anglais : …","acc":["…"],"art":"any"}`. `art` : `any` (the / a / an ou rien, singulier), `def` (the ou rien, pluriel) ; `to: true` : base verbale ou to + base verbale ; `ans` (facultatif) : texte affiché au corrigé.
- Comparaison : casse, accents et ponctuation ignorés, tiret = espace. Questions tirées au sort pour chaque élève.
- Console : note brute en bleu, note sur 20 en rouge ; « Compter juste / faux » par question ; test papier, corrigé, copie et résultats en PDF d'une page.

## Code enseignant propre à un test
Facultatif, saisi dans les réglages (`prof_hash`, empreinte seule en base). Il ouvre `/prof/tests?id=<identifiant>` pour 12 h et uniquement ce test : ni comptes, ni autres tests, ni réglages, ni suppression. Verrouillage de 15 min après 5 essais. Le mot de passe de la console MCO-Prof ouvre toujours tout.

## Règles appliquées
- Élève identifié par sa session : pas de liste de noms ; sa note et, après publication, son corrigé s'affichent directement sur la page du test.
- Réponses attendues uniquement côté serveur ; adresse de la vidéo envoyée seulement au démarrage (code exact, créneau ouvert, attestation cochée).
- Propositions mélangées différemment pour chaque élève, ordre stable en cas de reprise.
- Surveillance renforcée (`assets/surveillance.js`) : incidents `hidden`, `focus`, `window`, `fullscreen`, envoyés aussitôt au serveur.
- Questions verrouillées dès qu'un élève a commencé ; réglages (durée, créneau, code) toujours modifiables.
- PDF du corrigé construits par la console : ni en-tête, ni pied de page, ni adresse du Worker, ni jour ni heure d'impression.

## Déploiement
Le Worker importe maintenant `tests.js` et `tests-console.html` en plus de `console.html`. Déploiement par Wrangler ou l'intégration GitHub de Cloudflare. Pour obtenir un fichier unique (collage dans le tableau de bord) :
`esbuild index.js --bundle --format=esm --loader:.html=text --outfile=dist/worker.js`

## Tests locaux (jamais de Cloudflare)
`cd worker-acces/tests && ./build-test.sh && node --no-warnings tests.mjs` (62 vérifications, questions fictives).
