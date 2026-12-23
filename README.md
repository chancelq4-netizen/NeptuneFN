# NEPTUNE FN

Boutique spécialisée dans l'univers Fortnite (outils, logiciels, services, abonnements), avec panel administrateur RBAC, support par tickets et API publique de licences.

> Projet indépendant — non affilié à Epic Games ni à Fortnite. Aucun logo ou élément officiel n'est utilisé.

## Sommaire

- [Architecture](#architecture)
- [URLs](#urls)
- [Démarrage local](#démarrage-local)
- [Variables d'environnement](#variables-denvironnement)
- [Activer le compte OWNER](#activer-le-compte-owner)
- [Créer la première clé API OWNER](#créer-la-première-clé-api-owner)
- [Connecter une application externe](#connecter-une-application-externe)
- [Documentation API publique](#documentation-api-publique)
- [Stripe Webhook](#stripe-webhook)
- [Discord OAuth2](#discord-oauth2)
- [Rôles et permissions](#rôles-et-permissions)
- [Tests et vérifications](#tests-et-vérifications)
- [Déploiement](#déploiement)

## Architecture

- **Serveur** : Node.js (>= 22), Express 5, un seul processus sert le frontend construit (`dist/`) et l'API (`server/index.mjs`) sur `0.0.0.0:$PORT`.
- **Frontend** : React 19 + Vite + TypeScript (`src/`), buildé dans `dist/`.
- **Base de données** : PostgreSQL (`pg`) quand `DATABASE_URL` est définie (persistance durable), sinon SQLite local (`sql.js`) dans `DATA_DIR` (pratique pour les tests, non durable sur un hébergement éphémère).
- **Modules serveur** :
  - `server/auth.mjs` — sessions, OAuth2 Discord, contexte (`req.ctx` = utilisateur + rôle relu en base).
  - `server/rbac.mjs` — source de vérité des rôles et permissions.
  - `server/audit.mjs` — journal d'administration (admin, action, date, cible, ancienne/nouvelle valeur).
  - `server/routes/auth.mjs` — connexion, setup Owner, configuration publique.
  - `server/routes/shop.mjs` — boutique publique, checkout, webhook Stripe, maintenance.
  - `server/routes/client.mjs` — espace client (commandes, licences, tickets, téléchargements).
  - `server/routes/v1.mjs` — API publique `/v1` (licences).
  - `server/routes/adminCore.mjs` / `adminOps.mjs` — panel admin (toutes les rubriques).
  - `server/docs.mjs` — documentation API générée.

## URLs

- **Site + backend** : `https://<app>‑<id>.appjet.app` (voir l'URL de déploiement dans AppJet).
- **URL du backend (API interne du panel)** : `https://<app>‑<id>.appjet.app/api`
- **URL de l'API publique** : `https://<app>‑<id>.appjet.app/v1`
- **Documentation API** : `https://<app>‑<id>.appjet.app/developers` (et `GET /api/docs` en JSON).

## Démarrage local

```bash
npm install
npm run build          # frontend -> dist/
npm run dev:server     # serveur sur http://localhost:3000
npm run dev            # frontend Vite (développement, proxy vers le serveur)
```

Sans clés Stripe/Discord configurées, l'application démarre avec :

- paiements **simulés** (`POST /api/shop/checkout` génère la commande et la licence directement) ;
- OAuth Discord désactivé.

## Variables d'environnement

À définir dans AppJet : **Settings → Environment variables** (ou `.env` en local). Ne jamais écrire de secret dans le code ou le dépôt.

| Variable | Rôle | Obligatoire |
| --- | --- | --- |
| `PORT` | Port HTTP du serveur (défaut `3000`, fourni par AppJet) | non |
| `DATA_DIR` | Dossier SQLite local (défaut `data`) | non |
| `DATABASE_URL` | Connexion PostgreSQL (persistance durable). Sans elle, SQLite local éphémère. | recommandé |
| `APP_SECRET` | Clé de chiffrement des clés API stockées (générée automatiquement en base si absente) | recommandé |
| `OWNER_EMAIL` | E-mail du compte OWNER (défaut `quentin.chancel@icloud.com`) | oui (défaut ok) |
| `OWNER_SETUP_TOKEN` | Jeton secret à usage unique pour activer le premier OWNER | oui au démarrage du setup |
| `STRIPE_SECRET_KEY` | Clé secrète Stripe (`sk_...`) | pour paiements réels |
| `STRIPE_PUBLISHABLE_KEY` | Clé publiable Stripe (`pk_...`) | pour paiements réels |
| `STRIPE_WEBHOOK_SECRET` | Secret de signature du webhook Stripe (`whsec_...`) | pour webhooks réels |
| `DISCORD_CLIENT_ID` | Client ID de l'application Discord OAuth2 | pour OAuth Discord |
| `DISCORD_CLIENT_SECRET` | Client secret Discord OAuth2 | pour OAuth Discord |
| `DISCORD_REDIRECT_URI` | `https://<domaine>/api/auth/discord/callback` | pour OAuth Discord |
| `DISCORD_WEBHOOK_URL` | Webhook Discord (notifications au staff) | facultatif |
| `PUBLIC_APP_URL` | URL publique de l'app si différente de l'hôte de la requête | non |
| `ALLOW_SIMULATED_PAYMENTS` | `true` (défaut) autorise les paiements simulés quand Stripe n'est pas configuré | non |

## Activer le compte OWNER

1. Renseigner `OWNER_EMAIL` (ton e-mail Discord) et `OWNER_SETUP_TOKEN` (une longue chaîne aléatoire) dans Settings → Environment variables, puis redémarrer l'app.
2. Se connecter avec Discord (`/login`). L'utilisateur est créé à partir du profil Discord (adresse e-mail du profil).
3. Sur la page de connexion, un formulaire « Activation OWNER » apparaît tant que le setup n'est pas terminé : saisir `OWNER_SETUP_TOKEN`. Le compte associé à `OWNER_EMAIL` devient OWNER, une session est ouverte, et le setup est clôturé (impossible de rejouer le jeton).
4. Les personnes suivantes peuvent être ajoutées depuis **Admin → Admin Team** par identifiant Discord, avec un rôle (CO-OWNER / STAFF / HELP).

Tant qu'une connexion Discord réelle n'est pas configurée, la page de connexion explique la configuration manquante.

## Créer la première clé API OWNER

Lors de l'installation, le serveur génère une clé API d'installation (stockée chiffrée, jamais lisible dans le dépôt). Procédure :

1. Être connecté en OWNER.
2. Aller dans **Admin → API Management**.
3. Cliquer sur **Révéler** la « Clé d'installation Owner » (une seule fois : la clé en clair n'est plus jamais relisible ensuite ; elle est stockée hachée).
4. Copier la clé immédiatement — elle est de la forme `nf_live_...`.
5. Elle sert en en-tête `Authorization: Bearer <clé>` ou `X-API-Key: <clé>`.

Générer une nouvelle clé : **API Management → Générer une nouvelle clé** (la clé est affichée une seule fois). Rotation : **Renouveler** (conserve l'ancienne jusqu'à révocation manuelle). Le secret n'apparaît jamais dans le frontend ailleurs ni dans les réponses relues.

## Connecter une application externe

```
Base URL : https://<domaine>/v1
Auth     : Authorization: Bearer VOTRE_CLE   (ou X-API-Key: VOTRE_CLE)
```

Flux complet :

1. Achat → Stripe confirme (webhook) ou paiement simulé → licence générée `NEPTUNE-FN-XXXX-XXXX-XXXX`.
2. Licence associée à l'utilisateur Discord, visible dans son espace personnel.
3. L'application externe appelle `/v1/licenses/activate` avec `license_key` + `machine_id`.
4. `/v1/licenses/validate` confirme la validité (statut, expiration, révocation).
5. `/v1/licenses/status` retourne le détail, y compris l'état de la machine interrogée (`machine.activated`).

## Documentation API publique

Disponible en ligne sur `/developers` et en JSON sur `GET /api/docs`. Endpoints :

| Méthode | Endpoint | Description |
| --- | --- | --- |
| POST | `/v1/licenses/validate` | Vérifie une licence (`license_key`). |
| POST | `/v1/licenses/activate` | Active une licence sur une machine (`license_key`, `machine_id`). |
| POST | `/v1/licenses/deactivate` | Libère l'emplacement d'une machine. |
| GET | `/v1/licenses/status` | Statut détaillé (`license_key`, `machine_id` optionnel). |
| POST | `/v1/licenses/revoke` | Révoque une licence (motif). |

Exemple :

```bash
curl -X POST https://<domaine>/v1/licenses/validate \
  -H "Authorization: Bearer $NEPTUNE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"license_key":"NEPTUNE-FN-XXXX-XXXX-XXXX"}'
```

Protection anti-bruteforce : les échecs répétés pour une même licence/IP sont bloqués temporairement (`429`, `too_many_failed_attempts`).

## Stripe Webhook

- Endpoint : `POST https://<domaine>/api/shop/stripe/webhook`
- Signature : header `stripe-signature` validé avec `STRIPE_WEBHOOK_SECRET`.
- Événéments traités : `checkout.session.completed`, `payment_intent.succeeded` (idempotents).

Configurer dans Stripe Dashboard → Developers → Webhooks, puis renseigner `STRIPE_WEBHOOK_SECRET`.

## Discord OAuth2

- URL de redirection autorisée : `https://<domaine>/api/auth/discord/callback`
- Scopes utilisés : `identify`, `email`.
- Application Discord → OAuth2 → renseigner `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI`.

## Rôles et permissions

| Rôle | Périmètre |
| --- | --- |
| **OWNER** | Contrôle absolu, gestion des Owners, clés API, paramètres critiques, logs complets. |
| **CO-OWNER** | Produits, utilisateurs, tickets, bans, maintenance, stats, personnel inférieur à son niveau. Sans clés API ni réglages critiques. |
| **STAFF** | Utilisateurs (consultation), commandes, licences, tickets, support. |
| **HELP** | Tickets uniquement : réponse aux clients, fermeture/réouverture, escalade. |

Règles de sécurité vérifiées côté serveur : aucun utilisateur ne peut modifier son propre rôle ou s'attribuer un rôle ; on ne gère que des rôles strictement inférieurs ; le dernier OWNER et les OWNER sont protégés ; toute action sensible journalisée dans **Admin Logs** avec confirmation.

## Tests et vérifications

```bash
npm test           # 14 tests d'intégration (auth, RBAC, boutique, API /v1, tickets, audit, réglages)
npm run typecheck  # TypeScript strict
npm run build      # build Vite
npm run check      # typecheck + build + tests
```

## Déploiement

1. Pousser le code sur la branche `appjet` (fait automatiquement par AppJet ; `git push`).
2. AppJet construit l'image Docker (`Dockerfile` à la racine, `node:26-alpine`, utilisateur non-root, `PORT=3000`).
3. Configurer les variables d'environnement dans **Settings → Environment variables** (voir tableau ci-dessus).
4. Déployer l'application. L'URL est de la forme `https://<app>‑<id>.appjet.app`.

**Persistance** : sur l'offre Free d'AppJet, l'espace disque de conteneur est éphémère. Pour conserver les données (produits, licences, tickets, staff), connecter une base PostgreSQL via `DATABASE_URL` (Settings → Supabase → Verify database connection).
