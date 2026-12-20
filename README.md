# MADINTY

> **Your City. Your Voice. Our Future.**

Plateforme web collaborative de signalement et de suivi des problèmes urbains (voirie, éclairage, propreté, eau…).
Un citoyen signale un problème sur la carte, l'organisme responsable le traite, une équipe intervient, et le citoyen confirme ou conteste la résolution.

Projet Web – Sup'Com, Groupe 4 (Haj Said Ahmed, Laouini Rawand), encadré par Dr. Maroua Nouioua.

---

## Sommaire

1. [Fonctionnalités](#fonctionnalités)
2. [Choix techniques](#choix-techniques)
3. [Architecture](#architecture)
4. [Structure du projet](#structure-du-projet)
5. [Lancer le projet sur votre PC](#lancer-le-projet-sur-votre-pc)
6. [Comptes de démonstration](#comptes-de-démonstration)
7. [Tests](#tests)
8. [Commandes utiles](#commandes-utiles)
9. [Dépannage](#dépannage)

---

## Fonctionnalités

| Espace | Fonctionnalités développées |
|---|---|
| **Public** | Accueil avec carte interactive (filtres, vue de concentration), fiche d'un signalement, organismes partenaires, « Comment ça marche », contact. Les doublons regroupés et les contenus masqués n'apparaissent ni sur la carte ni dans les statistiques |
| **Authentification** | Inscription citoyen, connexion, mot de passe oublié / réinitialisation (lien à usage unique), rôles |
| **Citoyen** | Tableau de bord, nouveau signalement (photos, géolocalisation, détection de doublons), soutien d'un signalement, suivi (« Mes signalements », avec lien vers le dossier principal si le signalement a été regroupé), confirmation ou contestation de la résolution |
| **Organisme** | Tableau de bord, signalements reçus, acceptation / rejet motivé, priorité, **regroupement des doublons** (« Regrouper » / « Ce n’est pas un doublon », annulation), affectation d’interventions, contestations, **page Équipes** (charge, missions, création / modification), **page Indicateurs** (filtres période / catégorie / zone / statut, carte de concentration), lien vers la page publique |
| **Terrain** | Missions affectées, démarrage, avancement, compte rendu, photos avant / après, soumission à validation |
| **Compte (tous les rôles)** | Notifications (cloche avec compteur de non lues, rappel « Le problème est-il bien réglé ? »), profil (nom, changement de mot de passe) |
| **Administration** | Tableau de bord, utilisateurs et rôles, **organismes (création, modification, suppression contrôlée)**, catégories, **modération** des signalements et photos (masquer / rétablir avec motif), paramètres (délai de contestation), contestations escaladées, journaux d'audit |

### Pages et routes principales

| Page (frontend) | Rôle | API utilisée |
|---|---|---|
| `/organisme` (`?tab=reports`, `interventions`, `contests`) | Organisme | `GET /api/organisme/reports` (`merged=only` pour les doublons regroupés), `GET /api/organisme/reports/:id` (`possible_duplicates`, `merged_into`, `merged_reports`), `POST …/reports/:id/merge` `{ target_id, comment? }`, `POST …/reports/:id/unmerge`, `POST …/reports/:id/not-duplicate` `{ other_id }` |
| `/organisme/equipes` | Organisme | `GET/POST /api/organisme/teams`, `PATCH/DELETE /api/organisme/teams/:id`, `GET /api/organisme/team-leads`, `GET /api/organisme/interventions?team_id=` |
| `/organisme/indicateurs` | Organisme | `GET /api/organisme/indicators?months=` ou `from=&to=`, `category_id=`, `status=`, `zone=` |
| `/admin` › Organismes & équipes | Administrateur | `GET/POST /api/admin/organizations`, `PATCH/DELETE /api/admin/organizations/:id` |
| `/admin` › Modération | Administrateur | `GET /api/admin/moderation?visibility=all\|visible\|hidden&type=all\|reports\|images&limit=&offset=`, `POST /api/admin/moderation/reports/:id` et `…/images/:id` `{ action: 'hide'\|'restore', reason }` |

Règles appliquées :
- **Regroupement (RG-16, RG-17)** : toujours décidé par un humain. Le doublon garde son statut d'origine et c'est `duplicate_of_id` qui le marque comme regroupé. Il est exclu de la carte, des listes de travail, des indicateurs et des statistiques. Ses soutiens et son auteur rejoignent le dossier principal, et ce transfert reste acquis en cas d'annulation.
- **Score de priorité (F-21)** : la gravité et le risque se règlent par catégorie ; le poids des soutiens et de l'ancienneté se règle dans Administration → Paramètres. Chaque changement recalcule le score des dossiers ouverts.
- **Pièces justificatives (F-26)** : le responsable d'équipe joint des PDF (devis, procès-verbal, facture ; 3 fichiers, 10 Mo au plus) à sa mission. Ils ne sont visibles que par l'équipe, l'organisme et l'administration, jamais sur la fiche publique.
- **Notifications par e-mail (F-32)** : activables dans Administration → Paramètres. L'envoi passe par le serveur SMTP du backend (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) ; sans `SMTP_HOST`, l'e-mail est écrit dans le journal du backend.
- **Modération (F-37, §11)** : un contenu masqué disparaît de toutes les vues publiques (carte, fiche, statistiques, `GET /api/images/:id`). Il reste visible pour son auteur, l'organisme concerné et l'administration. L'auteur est notifié et l'action est inscrite au journal d'audit.
- **Organismes** : le slug est généré depuis le nom (minuscules, sans accents) et régénéré si le nom change. La suppression est refusée (409) tant qu'il reste des catégories, des comptes, des équipes ou des interventions ; aucune cascade n'a lieu.

## Choix techniques

| Couche | Technologie | Pourquoi |
|---|---|---|
| Frontend | Angular 22 (composants standalone, signals) + TypeScript, Leaflet / OpenStreetMap | Structure imposée adaptée à plusieurs espaces par rôle, routes protégées, carte gratuite sans clé d'API |
| Graphiques et concentration | Barres en CSS, cercles Leaflet proportionnels | Aucune dépendance (ni Chart.js ni leaflet.heat), thèmes clair et sombre natifs, texte accessible : voir [`docs/choix-techniques.md`](docs/choix-techniques.md) |
| Backend | Node.js + Express (API REST) | Un seul langage du navigateur au serveur, léger, simple à maintenir |
| Base de données | PostgreSQL 16 + PostGIS | Données très relationnelles, PostGIS pour la détection de doublons par proximité et le rattachement des signalements aux zones d'analyse |
| Environnement | Docker Compose | Même environnement pour toute l'équipe, une seule commande pour tout lancer |

Sécurité : mots de passe hachés (bcrypt), JWT, contrôle d'accès par rôle, validation côté serveur, limitation de débit, `helmet`, vérification du type réel des fichiers envoyés.

## Architecture

```mermaid
flowchart LR
    U[Navigateur] -->|HTTP| F[Frontend Angular<br/>:4200]
    F -->|API REST JSON| B[Backend Express<br/>:3000]
    B -->|SQL| D[(PostgreSQL + PostGIS<br/>:5432)]
    B -->|fichiers| UP[backend/uploads]
    F -.->|tuiles| OSM[OpenStreetMap]
    B -.->|e-mails optionnels| SMTP[Serveur SMTP]
```

Trois conteneurs Docker, orchestrés par `docker-compose.yml` :

| Service | Port | Rôle |
|---|---|---|
| `frontend` | 4200 | Interface Angular (rechargement automatique) |
| `backend` | 3000 | API REST : authentification, règles métier, workflow des signalements |
| `db` | 5432 | PostgreSQL + PostGIS, initialisé automatiquement au premier démarrage |

## Structure du projet

```
madinty/
├── docker-compose.yml          Orchestration des 3 services
├── .env.example                Modèle des variables d'environnement
├── README.md
├── docs/choix-techniques.md    Justification des barres CSS et des cercles Leaflet
│
├── frontend/                   Application Angular
│   ├── Dockerfile · nginx.conf
│   └── src/
│       ├── index.html · main.ts · styles.scss
│       ├── environments/       URL de l'API : développement (localhost:3000) et production (/api)
│       ├── assets/             Favicon et ressources statiques
│       └── app/
│           ├── app.routes.ts · app.config.ts · app.component.ts
│           ├── core/           Socle technique (sans interface)
│           │   ├── config/        URL de l'API (lue depuis src/environments/)
│           │   ├── guards/        Protection des routes (connexion, rôle)
│           │   ├── interceptors/  Jeton JWT sur les requêtes
│           │   ├── models/        Types et modèles (auth, signalements)
│           │   ├── services/      Appels API (auth, signalements, public, organisme, équipe, admin, notifications)
│           │   └── utils/         Validateurs, mots de passe, erreurs
│           ├── shared/         Composants réutilisables
│           │   ├── icon · map · site-header · site-footer
│           │   ├── password-field · password-strength · support-button
│           │   └── styles/        Styles partagés
│           └── features/       Une page ou un espace = un dossier
│               ├── home/ · organismes/ · info/ · signalement/
│               ├── citoyen/       Tableau de bord, nouveau signalement, mes signalements
│               ├── organisme/ · terrain/ · admin/   Espaces protégés par rôle
│               ├── compte/        Notifications et profil
│               └── auth/          Fenêtre de connexion / inscription
│
├── backend/                    API Node.js / Express
│   ├── Dockerfile
│   ├── tests/                  Tests automatisés (Node.js)
│   │   ├── app.test.js         API testée en mémoire
│   │   ├── smoke.js            Scénario réel de bout en bout
│   │   ├── smoke_workflow.js   Parcours complet d'un signalement
│   │   ├── smoke_gaps.js       Doublons, modération, organismes, équipes, indicateurs
│   │   └── smoke_completude.js Poids du score, pièces justificatives PDF, e-mails
│   ├── uploads/                Photos envoyées (non versionnées)
│   └── src/
│       ├── index.js            Point d'entrée
│       ├── app.js              Configuration Express et montage des routes
│       ├── config/db.js        Pool PostgreSQL et transactions
│       ├── middleware/         Authentification, rôles, validation
│       ├── routes/             Un fichier par espace (auth, citizen, organisme, equipe, admin, public…)
│       └── lib/                Logique métier (workflow, priorité, notifications, upload, tâches planifiées)
│
└── db/init/                    Scripts SQL exécutés dans l'ordre au premier démarrage
    ├── 01-extensions.sql       Activation de PostGIS
    ├── 02-schema.sql           Schéma relationnel (18 tables, dont ZONES et DUPLICATE_DISMISSALS)
    └── 03-seed-data.sql        Jeu de données de démonstration
```

**Principe :** `core/` ne dépend d'aucune page, `shared/` ne dépend que de `core/`, et chaque dossier de `features/` est indépendant des autres (chargement à la demande). Côté backend, les routes appellent `lib/` pour la logique métier et `config/db.js` pour la base.

## Lancer le projet sur votre PC

### Prérequis

- [Git](https://git-scm.com/)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (inclut Docker Compose)

Il n'est **pas** nécessaire d'installer Node.js, Angular ou PostgreSQL : tout tourne dans Docker.

### Étapes

**1. Cloner le dépôt**

```bash
git clone https://github.com/ahmed-hjs/madinty
cd madinty
```

**2. Créer votre fichier d'environnement**

Le fichier `.env` contient vos mots de passe et secrets : il n'est jamais envoyé sur GitHub. Créez-le à partir du modèle :

```bash
cp .env.example .env
```

**3. Renseigner les secrets dans `.env`** (Facultative)

Remplacez au minimum `DB_PASSWORD` et `JWT_SECRET`.


**4. Démarrer l'application**

```bash
docker compose up --build
```

(avec une ancienne version de Docker : `docker-compose up --build`)

L'adresse de l'API dépend de l'environnement de build : `http://localhost:3000/api` en développement (`ng serve`), `/api` en production (image `prod`, où nginx redirige `/api` vers le backend). Elle se règle dans `frontend/src/environments/`.

Le premier démarrage prend quelques minutes (téléchargement des images, installation des dépendances). La base est créée et remplie automatiquement.

**5. Ouvrir l'application**

| Adresse | Contenu |
|---|---|
| http://localhost:4200 | Application web |
| http://localhost:3000/api/health | Vérification de l'API et de la base (`{"status":"ok","db":"ok"}`) |

**6. Arrêter**

```bash
docker compose down          # arrête les conteneurs (les données sont conservées)
docker compose down -v       # arrête et supprime aussi la base de données
```


## Comptes de démonstration

Créés par `db/init/03-seed-data.sql` (données fictives).

**Compte citoyen à utiliser pour tester l'application :**

| | |
|---|---|
| Nom | Amel Sassi |
| E-mail | `amel.sassi@example.com` |
| Mot de passe | `Test1234!` |

Une fois connectée, Amel accède à l'espace citoyen : nouveau signalement, mes signalements, soutiens, confirmation ou contestation d'une résolution.

Autres comptes du jeu de données (même mot de passe `Test1234!`) ; chacun est redirigé vers l'espace de son rôle après connexion :

| Rôle | E-mail |
|---|---|
| Administrateur | `ahmed.hajsaid@supcom.tn` |
| Organisme (Municipalité) | `contact.citoyen@commune-tunis.gov.tn` |
| Responsable d'équipe | `s.benamor@commune-tunis.gov.tn` |

Autres citoyens : `youssef.ayari@example.com` et `ines.mansour@example.com`. Responsables d’équipe : `r.jaziri@commune-tunis.gov.tn` (Municipalité) et `m.gharbi@sonede.com.tn` (SONEDE). Organisme SONEDE : `support@sonede.com.tn`.

Le jeu de données contient aussi :
- des **doublons à examiner** : MD-0017 / MD-0001, MD-0018 / MD-0009 et MD-0019 / MD-0003 ;
- un **doublon déjà regroupé** : MD-0020 avec MD-0006 ;
- un **contenu masqué** par la modération : MD-0021 (plaque d’immatriculation) ;
- quatre **zones d’analyse** : Centre-ville, Lafayette – Belvédère, El Khadra, Ennasr.

Vous pouvez aussi créer un compte citoyen depuis le bouton **S'inscrire**.

## Tests

Les tests du backend sont dans `backend/tests/` et se lancent depuis le dossier `backend`.

```bash
cd backend
npm install
npm test              # tests de l'API, sans base de données
npm run test:smoke    # scénarios de bout en bout, application lancée
```

| Fichier | Contenu | Prérequis |
|---|---|---|
| `tests/app.test.js` | Tests de l'API : routes inconnues (404), routes protégées (401), JSON invalide (400), inscription refusée (mot de passe faible, consentement manquant), en-têtes de sécurité, CORS | Aucun : la base de données n'est pas nécessaire |
| `tests/smoke.js` | Scénario réel : santé de l'API, catégories, connexion, signalements | Application lancée avec `docker compose up` |
| `tests/smoke_workflow.js` | Parcours complet : signalement, acceptation, intervention, détail côté organisme, validation, confirmation | Application lancée avec `docker compose up` |
| `tests/smoke_gaps.js` | Assertions : regroupement accepté puis refusé (cible close, autre organisme, chaîne) et annulé, « pas un doublon », masquer et rétablir (absent de `/api/public/*`), CRUD organisme avec suppression refusée (409), filtres des indicateurs, équipe avec responsable d’un autre organisme (refusée) | Application lancée, base réinitialisée |
| `tests/smoke_completude.js` | Poids du score réglables et recalcul, pièce justificative PDF (faux PDF refusé, accès réservé, absente de la fiche publique), activation des e-mails | Application lancée avec `docker compose up` |

`tests/app.test.js` couvre aussi, sans base de données, les fonctions pures : génération des slugs, formule de charge des équipes et période des indicateurs.

> La connexion est limitée à 30 tentatives par fenêtre. Si `test:smoke` est relancé plusieurs fois de suite, redémarrez le backend (`docker compose restart backend`) pour remettre le compteur à zéro.

Avec Docker (sans rien installer) :

```bash
docker compose exec backend npm test
docker compose exec backend npm run test:smoke
```

> Les tests du frontend (Angular) ne sont pas encore écrits.


## Dépannage

| Problème | Solution |
|---|---|
| `JWT_SECRET manquant dans .env` | Vérifiez que `.env` existe (`cp .env.example .env`) et que `JWT_SECRET` est renseigné |
| Port déjà utilisé (3000, 4200, 5432) | Arrêtez le programme qui l'utilise ou changez le port dans `docker-compose.yml` |
| La base ne contient pas les données de démonstration, ou le schéma a changé (nouvelles tables, colonnes) | `db/init` n'est exécuté qu'au **premier** démarrage : réinitialisez la base avec `docker compose down -v && docker compose up --build` (les données locales sont effacées) |
| `unknown flag: --build` | Utilisez `docker-compose` (avec un tiret) ou mettez Docker à jour |
| Installation npm très lente | Augmentez la mémoire allouée à Docker Desktop |
