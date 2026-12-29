# Suivi Calories

Web app iPhone (PWA) pour suivre un régime : aliments en grammes → calories, pas, sport en salle, poids, objectif de perte mensuel.

- Les données restent sur le téléphone (localStorage). Bouton Exporter/Importer dans Profil pour sauvegarder.
- Installation iPhone : ouvrir le lien dans **Safari** → bouton Partager → **Sur l'écran d'accueil**.
- Après une modification du code, augmenter `VERSION` dans `sw.js` et `APP_VERSION` dans `app.js` (affichée en bas du Profil).

## Analyse avec ChatGPT (par défaut)

« Analyser avec ChatGPT » (photo, Décrire, Prédiction) : la consigne complète (même prompt que l'IA intégrée, `AI.gptPrompt`)
est copiée et la **feuille de partage** iOS s'ouvre avec la photo d'origine + la consigne → choisir l'app ChatGPT et envoyer.
ChatGPT termine par un bloc de code JSON ; « Copier » dans ChatGPT puis **Coller la réponse** dans l'app (ou coller dans le champ) :
`AI.parseReply` lit le JSON (même nettoyage + recalage sur la balance). Les valeurs de ChatGPT sont gardées (seules tes corrections
`S.alias` s'appliquent, pas la base d'aliments). Si l'iPhone ferme l'app pendant qu'on est dans ChatGPT, la demande est gardée 3 h
(`suivi-calories-gpt` : texte, miniature, consigne) et l'écran « Coller la réponse » se rouvre au retour.
Sans feuille de partage (ordinateur) : consigne copiée et chatgpt.com ouvert (texte envoyé via `?q=`).
« IA intégrée (Gemini) » reste disponible en second bouton.

## Plat en photo (IA Gemini, Groq en secours)

- **Modèles** : Google Gemini (offre gratuite, clé intégrée dans `ai.js`, brouillée) — `gemini-3.8-flash` en réflexion maximale
  (`reasoning_effort: high`, 100 s max), puis `gemini-3.6-flash` et `gemini-3.5-flash` s'il est saturé ; Groq (`qwen/qwen3.8-27b`)
  en dernier secours si une clé Groq est enregistrée dans Profil.
- **Pleine qualité** : Gemini reçoit la photo en pleine résolution (jusqu'à 4096 px, JPEG 0,92, ≈ 5 Mo max) pour lire étiquettes et
  écran de balance ; Groq reçoit une version 1280 px (sa limite). Analyse : 10 à 60 s.
- **Balance** : l'IA lit l'écran de la balance (`balance` dans la réponse) ; l'app recale les grammes pour que leur somme soit égale
  à ce poids (`applyScale`, note « Poids lu sur ta balance »). Une photo = souvent un seul aliment pesé.
- **Étiquettes** : kcal de la colonne « pour 100 g » (jamais « par portion » ni kJ), contrôle de cohérence par type de produit.
- **Vérification sur internet** (badge « Internet » + nom du site) : après l'analyse, les 3 aliments les plus caloriques encore
  estimés (pas d'étiquette, pas trouvés sur Open Food Facts, absents de la base locale) sont cherchés sur le web :
  `gemini-3.1-flash-lite` lit une page de résultats DuckDuckGo avec l'outil `url_context` (API Gemini native `generateContent`)
  et renvoie les kcal/100 g de la source la plus fiable. Refusé si la page n'a pas été lue ou si la valeur est 2,5× plus haute ou
  basse que l'estimation. La recherche Google intégrée (`google_search`) n'a pas de quota gratuit : non utilisée.
- **Quotas gratuits** : 20 requêtes par jour et par modèle Gemini ; la chaîne 3.8 → 3.7 → 3.6 → 3.5 → 3.1 Flash-Lite passe au
  suivant dès qu'un modèle est épuisé (remise à zéro à minuit heure du Pacifique, ≈ 9 h en France).
  Appel par l'API compatible OpenAI de Gemini (`generativelanguage.googleapis.com/v1beta/openai`), CORS autorisé.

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

## Précision des calories : base d'aliments, marques, code-barres

- **Base locale** (`foods.js`, ~315 aliments, hors ligne) : aliments de base (Ciqual), pizzas par type et par taille
  (part 1/8, 26 / 30 / 33 cm), fast-food (McDo, Burger King, KFC, kebab, tacos), plats maison, viennoiseries, desserts,
  marques courantes (Nutella, Kinder, Twix, Oreo, Prince…), boissons. Format :
  `[nom, kcal/100 g, portion g, nom de portion, [[g, autre portion]…], "mots-clés"]` (ex. « mcdo » trouve les produits McDonald's).
- **Aliment par aliment** : la recherche montre d'abord la base, puis les **produits de marque d'Open Food Facts** (en ligne,
  les plus scannés d'abord). Les portions s'affichent en boutons (« 1 part (1/8) · 55 g », « pizza entière (30 cm) · 450 g »).
- **Scanner** (icône à droite du champ de recherche) : code-barres lu à la caméra → produit exact sur Open Food Facts.
  Safari n'a pas de lecteur intégré : le lecteur ZXing (`barcode-detector` 3.0.8, WebAssembly) est chargé depuis jsDelivr au
  premier scan. Sans caméra, on tape les chiffres du code.
- Un produit de marque choisi ou scanné est **gardé dans tes aliments** (retrouvé hors ligne, en tête de recherche).
- **Résultat de l'IA** : quand l'IA nomme un aliment de la base (« Pizza reine », « Big Mac », « Riz blanc cuit »), la valeur
  de la base remplace son estimation (badge « Base d'aliments »). Touche un ingrédient pour choisir le bon aliment ou produit :
  la correction est **retenue** (`S.alias`) et appliquée aux analyses suivantes (badge « Ta correction »).
- Règle IA : une pizza individuelle est comptée **entière** et en une seule ligne (plus « une portion » d'un plat à partager).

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

## Nutriments et eau du corps

- **Nutriments** : protéines, glucides, sucres, lipides, saturés, fibres et sel de chaque aliment. Source, dans l'ordre : étiquette lue
  par l'IA, Open Food Facts, estimation de l'IA (jetée si elle ne colle pas aux kcal), table `nutri.js` d'après le nom, sinon repas moyen.
  Gardés dans `nu` = `[P, G, sucres, L, saturés, fibres, sel]` pour 100 g. Les anciens repas sont calculés aussi (par leur nom).
- **Eau** (`corps.js`) : modèle de K. Hall (Lancet 2011) — sel et glucides des jours précédents, comparés à tes habitudes (28 jours).
  Un coefficient personnel est appris sur tes pesées. Elles ne sont corrigées de l'eau (tendance, rythme, vraie dépense)
  que si la correction les rend vraiment plus régulières (≥ 10 écarts).
- **Poids expliqué** (après la pesée, Jour, Mois) : écart = graisse (kcal ÷ 7 700) + eau du sel + eau des glucides + reste (digestion, boisson).
- **Avant de manger** : un plat salé ou riche en glucides annonce la hausse d'eau attendue le lendemain ; le bilan du soir donne le
  poids attendu demain matin. Ce sont des estimations.

## Rappels (notifications)

Profil → **Rappels** : repas, pesée du matin, bilan du soir (`rappels.js`). Il faut iOS 16.4 ou plus et l'app ouverte depuis l'écran d'accueil.
- Le téléphone calcule les rappels des 7 prochains jours (heures et kcal de « Quand manger ») et les envoie au serveur
  (dépôt `hey-claude-relais`, `/notif/calories`), qui les fait partir à l'heure. La liste est renvoyée à chaque ouverture et à chaque
  modification : un repas noté, une pesée faite ou un objectif atteint n'est plus rappelé.
- Le serveur ne reçoit que l'heure et le texte des rappels, gardés en mémoire. S'il redémarre, rouvrir l'app suffit.

## Suivi du corps

- **Pesée du matin** : tant que tu ne t'es pas pesé, une carte en haut de « Jour » la demande (après les toilettes, avant de boire/manger).
- **Tendance** (Mois → Poids) : lissage de Holt (niveau + pente, α 0,25 / β 0,08) des pesées — sans retard quand on maigrit
  régulièrement ; c'est elle qu'il faut regarder, pas la pesée du jour. Rythme = pente des 3 dernières semaines (moindres carrés).
- **Prévision** (mois en cours) : la tendance est prolongée jusqu'à la fin du mois en pointillés épais, au rythme réel des
  3 dernières semaines (sinon au rythme de l'objectif du profil) ; « Fin du mois (prévision) » donne le poids attendu le dernier jour.
- **Vraie dépense / recalage** (Profil) : sur les 4 dernières semaines, dépense = moyenne mangée − pente du poids × 7 700.
  Conditions : ≥ 8 pesées, ≥ 14 jours, ≥ 10 repas notés, ≥ 70 % des jours notés ; proposé seulement si la précision est ≤ ± 300 kcal.
  L'écart avec la formule (limité à ± 500 kcal) s'ajoute à la dépense de maintien **à partir du jour où il est accepté**
  (les jours passés ne changent pas). Bouton « Revenir à la formule ».
- **Mesures du dimanche** : tour de taille (cm), masse grasse (%) et masse musculaire (kg) de la balance Basic-Fit ;
  rappel en haut de « Jour » le dimanche ; évolution dans Mois → Corps (dont kg de graisse = poids × %).

