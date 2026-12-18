# Testeur IA

Petit site pour tester les réponses de modèles d'IA via OpenRouter.

- On choisit un modèle, on pose une question, la réponse s'affiche en direct.
- La conversation garde le contexte tant que la page reste ouverte.
- Aucune mémoire : rafraîchir la page efface tout (rien n'est enregistré côté serveur).
- Sélecteur de modèles : tous les modèles texte utilisables avec la clé (OpenRouter applique les réglages de confidentialité du compte), avec recherche, prix par million de tokens, section « Réputés peu bridés » (familles définies dans `api/models.js`).
- Favoris (★) et archives enregistrés dans le navigateur (localStorage) ; un champ permet de saisir n'importe quel ID OpenRouter.

- Onglet « Lecture » : synthèse vocale d'un texte collé (modèles et voix d'OpenRouter). Premier morceau court pour un démarrage rapide, morceaux suivants préparés pendant la lecture, temps avant le premier son affiché, téléchargement MP3/WAV. Le texte n'est jamais enregistré ; modèle, voix et vitesse sont mémorisés dans le navigateur.

- Onglet « Business » : 6 modèles (un par laboratoire, avec recherche sur internet) analysent une idée en forces / faiblesses / risques ; le modèle 1 (« secrétaire ») fusionne les doublons ; chaque modèle note chaque point de 0 à 10 (problème : 10 = très grave ; force ou solution : 10 = excellente) ; moyennes ; puis recherche de solutions problème par problème, du plus grave au moins grave, avec la même mécanique. Coût affiché en direct, rapport téléchargeable en Markdown, rien n'est enregistré.

## Variables Vercel

| Nom | Rôle |
| --- | --- |
| `OPENROUTER_API_KEY` | Clé OpenRouter (obligatoire) |
| `ACCESS_PASSWORD` | Mot de passe d'accès au chat (fortement conseillé, sinon n'importe qui peut utiliser ta clé) |

## Fichiers

- `index.html` : la page
- `api/chat.js` : relais vers OpenRouter (la clé ne quitte jamais le serveur ; option recherche web)
- `business.js` : logique de l'onglet Business (tout se passe dans le navigateur)
- `api/models.js` : liste des modèles texte (mise en cache 10 min)
- `api/voices.js` : modèles de lecture et leurs voix
- `api/speech.js` : relais de synthèse vocale vers OpenRouter
