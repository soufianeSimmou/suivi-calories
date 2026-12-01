# Suivi Calories

Web app iPhone (PWA) pour suivre un régime : aliments en grammes → calories, pas, sport en salle, poids, objectif de perte mensuel.

- Les données restent sur le téléphone (localStorage). Bouton Exporter/Importer dans Profil pour sauvegarder.
- Installation iPhone : ouvrir le lien dans **Safari** → bouton Partager → **Sur l'écran d'accueil**.
- Après une modification du code, augmenter `VERSION` dans `sw.js`.

## Plat en photo (IA Groq)

Sur l'écran **Jour**, « Photo du plat » ouvre l'appareil photo ; l'IA reconnaît le plat, ses ingrédients (grammes, kcal)
et l'app l'ajoute comme **une seule ligne** (miniature + nom + total kcal, détail dépliable).

- **Réglage** : Profil → « IA photo (Groq) » → colle ta clé API (créée sur https://console.groq.com/keys), puis « Tester ».
  Tape `demo` à la place d'une clé pour essayer sans réseau (résultat d'exemple).
- La clé est stockée à part (`suivi-calories-ai`) : elle reste sur le téléphone, n'est envoyée qu'à Groq et **n'est pas exportée**.
- Vérification avant ajout : nom modifiable, portion mangée (½, ¾, Tout, 1¼, 1½), ingrédients ajustables, précision + « Ré-analyser ».
- « Mes photos » choisit une photo déjà prise ; « Décrire » analyse un texte (sans photo) ; « Aliment par aliment » = saisie manuelle.
- **Mes plats** : les plats déjà mangés se ré-ajoutent en 1 tap, sans nouvelle analyse.
- Seule une miniature (~7 Ko) est gardée, jamais la photo entière (localStorage ≈ 5 Mo sur Safari).
- Fichiers : `ai.js` (appel Groq, `window.AI`), `app.js` (interface). Entrée plat :
  `{ type: "plat", n, photo, items: [{ n, g, k100 }], at }` — toutes les sommes passent par `kcalOf(entrée)`.

Calculs : Mifflin-St Jeor × facteur d'activité, 1 kg ≈ 7 700 kcal, déficit = objectif du mois × 7 700 / jours du mois.
