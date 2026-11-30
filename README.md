# Suivi Calories

Web app iPhone (PWA) pour suivre un régime : aliments en grammes → calories, pas, sport en salle, poids, objectif de perte mensuel.

- Les données restent sur le téléphone (localStorage). Bouton Exporter/Importer dans Profil pour sauvegarder.
- Installation iPhone : ouvrir le lien dans **Safari** → bouton Partager → **Sur l'écran d'accueil**.
- Après une modification du code, augmenter `VERSION` dans `sw.js`.

Calculs : Mifflin-St Jeor × facteur d'activité, 1 kg ≈ 7 700 kcal, déficit = objectif du mois × 7 700 / jours du mois.
