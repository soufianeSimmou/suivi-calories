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
- Avant l'analyse : jusqu'à **3 photos** du même repas (assiette + emballage / étiquette / code-barres) et un **texte de précision**
  envoyé avec la photo (« lasagnes Picard 300 g, j'en ai mangé la moitié »). Le modèle est fixé dans `ai.js` (pas de réglage).
- **Produits emballés** : l'IA lit la marque, le nom, le poids net, le tableau nutritionnel (badge « Étiquette ») et le code-barres.
  L'app cherche alors les vraies kcal/100 g sur **Open Food Facts** (badge « Open Food Facts ») : par code-barres (fiable, clé de
  contrôle vérifiée) ou par marque + nom (correspondance stricte, sinon l'estimation de l'IA est gardée).
- Vérification avant ajout : nom modifiable, portion mangée (½, ¾, Tout, 1¼, 1½), ingrédients ajustables, précision + « Ré-analyser ».
- « Mes photos » choisit une photo déjà prise ; « Décrire » analyse un texte (sans photo) ; « Aliment par aliment » = saisie manuelle.
- **Mes plats** : les plats déjà mangés se ré-ajoutent en 1 tap, sans nouvelle analyse.
- Seule une miniature (~7 Ko) est gardée, jamais la photo entière (localStorage ≈ 5 Mo sur Safari).
- Fichiers : `ai.js` (appel Groq, `window.AI`), `app.js` (interface). Entrée plat :
  `{ type: "plat", n, photo, items: [{ n, g, k100 }], at }` — toutes les sommes passent par `kcalOf(entrée)`.

## Prédiction : combien de grammes me servir ?

Sur **Jour**, « Prédiction : combien j'en prends ? » : **avant** de manger, montre le plat (photo facultative, jusqu'à 3)
et/ou décris-le (« lasagnes bolognaise maison », dictée possible), puis indique ton budget (« Il me reste … », 500, 800,
1 000 ou au choix ; « je veux pas dépasser 1000 cal » dans la description le remplit tout seul).

- L'IA (mode prédiction) chiffre le **plat entier** visible ; l'app en tire la densité (kcal / 100 g = kcal totales ÷ grammes)
  puis **portion max = budget ÷ densité**, arrondie à 5 g en dessous pour ne jamais dépasser.
- Résultat : grammes max, kcal de la portion, part du plat (« ≈ ⅓ (36 %) »), ou « tout tient dans ton budget » ;
  budget modifiable sans nouvel appel à l'IA ; détail par ingrédient ; marge conseillée (−15 %) si la confiance est basse.
- « Ajouter X g au repas » enregistre la portion comme un plat (ingrédients mis à l'échelle).
- Clé `demo` : renvoie un moule de lasagnes d'exemple.

Calculs : Mifflin-St Jeor × facteur d'activité, 1 kg ≈ 7 700 kcal, déficit = objectif du mois × 7 700 / jours du mois.

**Report des écarts** (Profil, activé par défaut), dans les deux sens, sur les jours suivants du même mois :
- **trop mangé** : ce qui dépasse la limite est retiré. Ex. limite 1 700, mangé 2 500 le 2 d'un mois de 30 jours → 800 ÷ 28 = −29 kcal/jour du 3 au 30 ;
- **pas assez mangé** : ce qui manque pour atteindre l'objectif est rendu (+), une fois la journée terminée, au plus 700 kcal par jour
  (au-delà c'est sûrement un repas oublié de noter).
La limite ne descend jamais sous 1 500 kcal (homme) / 1 200 kcal (femme) et ne monte jamais de plus de 500 kcal sur un jour ;
un jour sans rien de noté ne compte pas.

## Quand manger

Carte sur **Jour** (aujourd'hui) : note ta nuit (« endormi à », « réveillé à ») et choisis ton nombre de repas par jour (1 à 6).
- Coucher prévu = médiane de tes 14 dernières nuits (23:30 par défaut). 1er repas ≈ 45 min après le réveil, dernier repas 3 h avant
  de dormir, les autres à intervalles égaux ; plus aucun repas 2 h avant de dormir.
- Kcal : ce qui reste de l'objectif du jour est partagé entre les repas pas encore faits (3 repas : 30 / 40 / 30 % ; 4 et plus :
  avec collations). Chaque aliment noté a son heure (`at`) et compte pour le repas le plus proche ; un repas sauté ou léger
  redonne ses kcal aux suivants. Mise à jour chaque minute (« dans 1 h 20 », « en retard de… »).
- « Ce repas : X » est proposé comme budget dans la Prédiction et les Recettes.
- Données : `days[jour].sleep = { bed, wake }` (HH:MM), `sched = { n }`.

## Suivi du corps

- **Pesée du matin** : tant que tu ne t'es pas pesé, une carte en haut de « Jour » la demande (après les toilettes, avant de boire/manger).
- **Tendance** (Mois → Poids) : lissage de Holt (niveau + pente, α 0,25 / β 0,08) des pesées — sans retard quand on maigrit
  régulièrement ; c'est elle qu'il faut regarder, pas la pesée du jour. Rythme = pente des 3 dernières semaines (moindres carrés).
- **Vraie dépense / recalage** (Profil) : sur les 4 dernières semaines, dépense = moyenne mangée − pente du poids × 7 700.
  Conditions : ≥ 8 pesées, ≥ 14 jours, ≥ 10 repas notés, ≥ 70 % des jours notés ; proposé seulement si la précision est ≤ ± 300 kcal.
  L'écart avec la formule (limité à ± 500 kcal) s'ajoute à la dépense de maintien **à partir du jour où il est accepté**
  (les jours passés ne changent pas). Bouton « Revenir à la formule ».
- **Mesures du dimanche** : tour de taille (cm), masse grasse (%) et masse musculaire (kg) de la balance Basic-Fit ;
  rappel en haut de « Jour » le dimanche ; évolution dans Mois → Corps (dont kg de graisse = poids × %).

