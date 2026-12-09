# Suivi activité

Application web personnelle de suivi sportif et alimentaire, installable sur iPhone (PWA) et utilisable hors ligne.

Construite avec Vite, React et TypeScript. Hébergée sur GitHub Pages.

## Ce que fait l'app

- **Accueil** : minutes d'activité, calories brûlées (estimées), pas (Garmin ou saisie manuelle), semaine en pastilles, séance suggérée, résumé des repas.
- **Salle** : séance suggérée selon le temps disponible (45 / 60 / 75 min), saisie série par série, minuteur de repos, historique modifiable, création de ses propres exercices (aussi pendant une séance), exercices liés en superset / biset / triset (repos à la fin du tour), gestion des séances types.
- **Cardio** : course, vélo, natation ; dernière sortie, kilomètres par semaine, volume conseillé (+10 % maximum par semaine), objectif annuel, dénivelé positif (D+), import de fichiers FIT / GPX / CSV / ZIP.
- **Repas** : calories et macros du jour, idées de plats, ajout depuis tes aliments, les recettes, Open Food Facts (recherche ou code-barres) ou en saisie libre.
- **Stats** : totaux par jour, semaine, mois ou année, minutes par semaine, records personnels, courbe de poids.
- **Réglages** : thème, profil, objectifs, besoins estimés, sauvegarde et import d'un fichier JSON, compte et synchronisation, connexion Garmin.

Les règles de suggestion (double progression, semaine allégée, cardio, nutrition, idées de repas) sont dans `src/lib/rules/`. Elles tournent sur le téléphone, sans réseau.

## Où sont les données

**Tout est d'abord enregistré sur l'appareil** (base IndexedDB du navigateur, via Dexie) : l'app marche sans réseau. Une fois connecté dans **Réglages > Compte et synchronisation**, les données sont aussi sauvegardées sur Supabase et partagées entre tes appareils.

Chaque enregistrement a un `id` (UUID), une date `updated_at` et un champ `deleted` (suppression douce). En cas de conflit, à la synchronisation comme à l'import d'un fichier, la version la plus récente gagne.

La synchronisation (`src/sync/`) envoie les changements locaux, puis récupère ceux du serveur. Elle se lance à l'ouverture, au retour du réseau, quelques secondes après une modification et toutes les 5 minutes. Un appareil neuf qui se connecte à un compte existant remplace ses données de départ par celles du compte (pas de doublons).

## Configurer Supabase (une seule fois)

1. Crée un projet sur [supabase.com](https://supabase.com) (offre gratuite).
2. **SQL Editor > New query** : colle le contenu de `supabase/schema.sql`, puis **Run**. Le script crée la table `records`, les règles d'accès (chaque compte ne voit que ses lignes) et la fonction d'envoi.
3. **Authentication > URL Configuration** :
   - Site URL : `https://hurelmaelig.github.io/suivi-activite/`
   - Redirect URLs : ajoute `http://localhost:5173/**` et `http://localhost:4173/**`
4. Rien à changer dans les e-mails. Sur iPhone, l'app installée ne peut pas recevoir le lien de connexion (il s'ouvre dans Safari, qui a son propre stockage) : on **copie le lien** de l'e-mail (appui long) et on le **colle dans l'app**. Avec un service d'envoi externe (SMTP), on pourrait aussi mettre un code `{{ .Token }}` dans le modèle d'e-mail : l'app l'accepte. L'envoi intégré de Supabase est limité à environ 2 e-mails par heure pour tout le projet, et seulement vers l'adresse des membres du projet Supabase.
5. Récupère l'adresse du projet et la clé publique (**publishable** ou **anon**) :
   - en local, dans un fichier `.env.local` (jamais commité) :

     ```
     VITE_SUPABASE_URL=https://xxxx.supabase.co
     VITE_SUPABASE_KEY=sb_publishable_xxxx
     ```

   - pour le site en ligne, dans les variables du dépôt GitHub (`SUPABASE_URL` et `SUPABASE_KEY`) :

     ```bash
     gh variable set SUPABASE_URL --body "https://xxxx.supabase.co"
     ```

     ```bash
     gh variable set SUPABASE_KEY --body "sb_publishable_xxxx"
     ```

Ne mets **jamais** la clé `secret` / `service_role` ni le mot de passe de la base dans l'app ou dans Git.

**Pause du projet gratuit** : Supabase met en pause un projet gratuit peu actif pendant 7 jours. Le workflow `.github/workflows/keep-alive.yml` envoie quelques requêtes toutes les 6 heures pour **réduire ce risque, sans garantie** : Supabase ne définit pas précisément l'activité requise (un passage deux fois par semaine n'a pas suffi en novembre 2026). GitHub désactive aussi les workflows programmés d'un dépôt public après 60 jours sans activité : il faut alors les réactiver dans l'onglet Actions. Si le projet est quand même en pause, l'app l'indique et reste utilisable en local ; il suffit de le relancer depuis le tableau de bord Supabase (**Restore project**).

## Garmin (activités et pas)

L'app lit tes activités et tes pas quotidiens grâce à l'**API personnelle de Garmin Connect** (gratuite, pour ses propres données). Strava n'est plus utilisé : depuis juin 2026, son API demande un abonnement payant.

La clé Garmin n'est jamais dans l'app ni dans Git : elle est envoyée une fois à la fonction serveur `supabase/functions/garmin`, qui la garde dans la table `garmin_keys` (inaccessible depuis l'app).

Mise en place, une seule fois :

1. Supabase, **SQL Editor > New query** : colle `supabase/garmin.sql`, puis **Run**.
2. Ouvre une session Supabase sur le PC (une fenêtre du navigateur s'ouvre) :

   ```bash
   npx supabase login
   ```

3. Mets la fonction en ligne (à refaire après chaque modification de `supabase/functions/garmin/index.ts`) :

   ```bash
   npm run deploy:garmin
   ```

4. Sur le site Garmin Connect, crée une clé : [connect.garmin.com/app/settings/personalApiToken](https://connect.garmin.com/app/settings/personalApiToken) (durée au choix, un an au plus). Colle-la dans **Réglages > Garmin**.

Ensuite, l'import se fait tout seul après chaque synchronisation (au plus toutes les 30 minutes, les 30 derniers jours la première fois). Règles :

- course, vélo et natation vont dans **Cardio** ; la musculation dans **Salle** (durée seulement, sans les séries) ; marche, yoga, etc. sont ignorés ;
- une activité n'est jamais importée deux fois, même si tu la supprimes ; une sortie déjà saisie (même jour, même type, durée proche) n'est pas recréée ; une séance de salle n'est pas importée si une séance existe déjà ce jour-là ;
- une saisie manuelle des pas n'est jamais remplacée.

Quand la clé expire, Garmin prévient par e-mail ; il suffit d'en créer une nouvelle et de la coller dans l'app.

**Voie de secours, sans clé** : **Cardio > Importer un fichier** accepte un fichier FIT de la montre (ou le ZIP « Exporter l'original » de Garmin Connect), un GPX, ou un CSV (export « Activités » de Garmin Connect, ou colonnes `date;distance;duree;fc`).

## Tests

```bash
npm test
```

Les tests vérifient les règles de calcul, la lecture des saisies et la sauvegarde.

## Lancer l'app sur le PC

Il faut [Node.js](https://nodejs.org) (version LTS). Dans PowerShell, depuis ce dossier :

```bash
npm install
```

```bash
npm run dev
```

Ouvre ensuite l'adresse affichée dans le terminal (`http://localhost:5173`).

Le mode hors ligne ne fonctionne pas avec `npm run dev`. Pour le tester, utilise la version finale :

```bash
npm run build
```

```bash
npm run preview
```

À savoir : Open Food Facts refuse la **recherche par nom** depuis `localhost`. Elle ne fonctionne que sur l'adresse en ligne. La recherche par code-barres marche partout.

## Déployer

Chaque envoi sur la branche `main` lance `.github/workflows/deploy.yml`, qui construit l'app et la publie :

```bash
git push
```

Le suivi se trouve dans l'onglet **Actions** du dépôt GitHub. L'adresse de l'app est `https://<compte>.github.io/<depot>/`.

Réglage à faire une seule fois sur GitHub : **Settings > Pages > Source : GitHub Actions**.

## Installer sur iPhone

1. Ouvre l'adresse de l'app dans **Safari**.
2. Touche le bouton **Partager**, puis **Sur l'écran d'accueil**.
3. Lance l'app depuis son icône : elle s'ouvre en plein écran et fonctionne sans réseau.

## Régénérer les icônes

Après une modification de `public/favicon.svg` :

```bash
npx @vite-pwa/assets-generator --preset minimal-2023 public/favicon.svg
```

## Secrets

Aucun secret ne doit se trouver dans le code ni dans Git. Seule la clé publique de Supabase (publishable / anon) figure dans l'app construite, car elle est protégée par les règles d'accès (RLS).
