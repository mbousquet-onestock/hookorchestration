# Hook d'orchestration — Sourcing Extensibility OneStock

API appelée par OneStock pendant l'orchestration (**Sourcing Extensibility**) pour choisir le ou les meilleurs
points de stock d'une commande, et extension du back-office qui trace chaque appel (payloads, réponse, temps de
réponse) et porte la configuration du hook.

Première stratégie : **premier point de stock disponible**.

## Le hook

`POST /v1/sourcing_candidates` (réécrit vers `api/hook.ts` par `vercel.json`).

| | |
|---|---|
| Hook URL (prod) | `https://<déploiement>/prod` |
| Test URL (hors prod) | `https://<déploiement>/qualif` |
| Chemin | OneStock ajoute `/v1/sourcing_candidates` à l'URL saisie (constaté sur un appel réel) ; l'environnement est donc le premier segment du chemin. Les anciennes formes (`?env=`) restent acceptées |
| Site | lu dans le payload (`context.site_id` ou `site_id`), sinon `?site_id=` |
| Signature | `Onestock-Signature: t=…,h0=…[,h1,h2]` = HMAC-SHA256 hex de `"<t>.<corps brut>"` avec la clé de hachage du hook ; vérifiée dès qu'un secret est enregistré pour le site ; horodatage de plus de 6 h refusé |
| Réponse | `{ "sourcing_candidates": [ … ] }` : le candidat retenu, tel que reçu ; `[]` → OneStock passe à la règle suivante |
| Délai | OneStock attend 1 s au plus : aucun appel à OneStock, configuration en cache 30 s, trace écrite après la réponse (`waitUntil`) |

### Stratégie « premier point de stock disponible »

Les candidats sont parcourus dans l'ordre envoyé par OneStock (ordre de la règle). Est retenu le premier qui couvre
**tous les articles** des candidats dans la **quantité commandée** (lue dans `additional_data.order.order_items`,
1 par défaut ; disponible = somme des `availabilities[].quantity`). Option : premier point de stock ayant au moins
un article disponible.

Réglages (onglet **Configuration**, `settings.hook`) :

| Réglage | Valeurs |
|---|---|
| `requireAllItems` | `true` (défaut) / `false` |
| `noMatch` | `empty` (défaut, aucun candidat → règle suivante) / `unchanged` (candidats renvoyés tels quels) |
| `onError` | `open` (défaut, candidats renvoyés tels quels) / `closed` (aucun candidat) |
| `retentionDays` | durée de conservation des appels tracés, 30 j par défaut (purge par `api/cron.ts`) |

Pour ajouter une stratégie : `STRATEGIES` et `selectCandidates` dans `api/_lib/sourcing.ts`, option dans
`components/HookTab.tsx`.

### Traçage (`api/calls.ts`, table `hook_calls`)

Chaque appel est enregistré : date, source (OneStock / test), nom du hook, commande, ruleset / règle, statut HTTP,
résultat, signature, durée de traitement, candidats reçus / renvoyés, point de stock retenu, en-têtes, corps de la
requête et de la réponse, détail de la décision. L'onglet **Appels** affiche les indicateurs (volume, erreurs,
durée moyenne, 95e centile, appels > 1 s), la liste filtrable et le détail ; l'onglet **Configuration** permet
de tester le hook sur un payload.

### Tester en local

```bash
npm run dev:api                                   # avec DATABASE_URL et CREDENTIALS_KEY dans .env.local
npm run hook:send -- --site c00                   # appel non signé (aucun secret enregistré)
npm run hook:send -- --site c00 --secret <clé>    # appel signé comme OneStock
npm test                                          # tests de la stratégie et de la signature
```

---

*Socle : template d'extension OneStock (ci-dessous).*

# Template d'extension OneStock

Socle pour développer des extensions du back-office OneStock (UI extensions) : sécurité, hébergement, appels à l'API
OneStock, paramétrage, stockage de données, tâches planifiées, design system et traduction. Il reprend ce qui a été
mis au point et vérifié sur les extensions Flaschenpost et warechristofle, sans leur logique métier.


---

## 1. Démarrage rapide

```bash
npm install
npm run dev        # interface sur http://localhost:3000
npm run dev:api    # fonctions /api sur http://localhost:3001 (Vite y redirige /api)
```

1. Copier `.env.example` en `.env.local` et renseigner `DATABASE_URL` et `CREDENTIALS_KEY` (16 caractères ou plus).
2. Ouvrir `http://localhost:3000/?env=qualif&site_id=<site>&settings`.
3. Dans l'onglet **Paramétrage** : utilisateur et mot de passe API, puis *Tester et enregistrer la connexion*,
   puis les statuts de lignes à récupérer.

Sans environnement OneStock, lancer le faux serveur (voir § 10).

Commandes utiles :

| Commande | Rôle |
|---|---|
| `npm run lint` | Vérification TypeScript (front et fonctions) |
| `npm run build` | Vérification + build de production |
| `npm run i18n:check` | Liste les textes sans traduction française |

---

## 2. Architecture

```
index.html                 Handshake UI extension (extension_ready / onestock_data), avant le bundle
App.tsx                    Coquille : contexte OneStock, onglets, onglet Paramétrage masqué
components/
  os/                      Composants du design system OneStock (OsButton, OsTabs, OsAlert, OsCheckbox…)
  Layout.tsx               Zone de contenu (OneStock fournit déjà le menu et la barre de navigation)
  SettingsTab.tsx          Paramétrage : clé, environnement, identifiants API
  CallsTab.tsx             Appels du hook : indicateurs, liste, détail
  HookTab.tsx              Configuration du hook : URL, secret, stratégie, test
  hook-ui.tsx              Badges, durées, blocs JSON, tableau de décision
services/
  context.ts               Contexte de l'extension : environnement + site ID
  api.ts                   Client des fonctions /api (en-têtes X-OneStock-Env / -Site / X-Admin-Key)
  site.ts                  Appels des écrans : config, login, commandes, catalogue, données
  i18n.ts, i18n.fr.ts      Traduction (clés = textes anglais)
  schedule.ts              Calcul des horaires (partagé navigateur / serveur)
api/                       Fonctions Vercel (une route par fichier)
  config.ts                GET/PUT paramétrage du site (mot de passe jamais renvoyé)
  login.ts                 POST test des identifiants (POST /login OneStock) et enregistrement chiffré
  hook.ts                  POST /v1/sourcing_candidates : le hook appelé par OneStock
  calls.ts                 Appels tracés : liste, détail, indicateurs, test, purge
  catalog.ts               Points de stock, règles, types de stock, canaux, libellés, stocks
  data.ts                  Documents de l'extension par site (collections)
  cron.ts                  Tâches planifiées (appelée par GitHub Actions)
  health.ts                État du déploiement (variables, base, connexion OneStock)
  _lib/                    Code serveur partagé (pas de route)
    http.ts                Erreurs, réponses JSON, contexte du site, clé de paramétrage
    crypto.ts              Chiffrement AES-256-GCM du mot de passe
    db.ts                  Postgres et tables
    onestock.ts            Appels OneStock : jeton, renouvellement, GET en POST, pagination
    onestock-api.ts        Helpers vérifiés sur la spec : articles, points de stock, stocks…
    sourcing.ts            Contrat du hook, stratégies, signature
    hook-run.ts            Traitement d'un appel (signature, stratégie, fail open/closed, trace)
    hook-log.ts            Table hook_calls, configuration en cache, purge
scripts/
  dev-api.ts               Serveur local des fonctions (découvre les routes de api/)
  fake-onestock.mjs        Faux OneStock pour les tests locaux
  check-i18n.ts            Contrôle des traductions
.github/workflows/scheduled-jobs.yml   Appel de /api/cron toutes les 15 minutes
vercel.json                Réécritures et durées maximales des fonctions
```

---

## 3. Sécurité

### Ce que fait le template

- **Identifiants OneStock côté serveur uniquement.** Le navigateur n'envoie l'utilisateur et le mot de passe API
  qu'une fois, au test de connexion. Ils ne sont jamais renvoyés : `GET /api/config` indique seulement
  `hasPassword` et `connected`.
- **Mot de passe chiffré** en AES-256-GCM (`api/_lib/crypto.ts`) avec la clé `CREDENTIALS_KEY`. Ne jamais changer
  cette clé une fois des mots de passe enregistrés (ils devraient être ressaisis).
- **Jeton OneStock** demandé par `POST /login`, gardé en base, redemandé automatiquement quand OneStock répond 401.
  Il est effacé dès que l'utilisateur ou le mot de passe change.
- **Clé de paramétrage** (`SETTINGS_ADMIN_KEY`) : si elle est définie, toute modification du paramétrage (et des
  collections déclarées dans `ADMIN_COLLECTIONS` de `api/data.ts`) exige l'en-tête `X-Admin-Key`. L'onglet
  Paramétrage la demande et la garde pour la session du navigateur.
- **Données isolées par site** : chaque appel porte l'environnement et le site ID (`X-OneStock-Env`,
  `X-OneStock-Site`), validés par expression régulière (`tenantOf`) ; toutes les requêtes SQL filtrent dessus.
- **Requêtes SQL paramétrées** (bibliothèque `postgres`, gabarits) : pas de concaténation de valeurs.
- **Validation des entrées** de chaque route (types, tailles, identifiants) ; erreurs internes masquées
  (`Internal error`), détail dans les journaux Vercel.
- **Handshake UI extension** : `index.html` envoie `extension_ready` à l'origine de `parent_url` et n'accepte
  `onestock_data` que de `window.parent` avec cette origine.
- **Tâches planifiées** : `/api/cron` refuse tout appel sans `Authorization: Bearer <CRON_SECRET>`.
- **Onglet Paramétrage masqué** (visible au survol ou avec `?settings`) : ce n'est pas une protection, la clé de
  paramétrage l'est.

### Limites à connaître

- La **signature de l'extension** (`extension_signature`, envoyée par OneStock) n'est pas vérifiée côté serveur.
  Toute personne qui connaît l'URL du déploiement, un environnement et un site ID peut donc appeler les routes de
  lecture et `api/data.ts`. Pour une extension sensible, vérifier cette signature dans `tenantOf` avant tout appel
  (chapitre 3 de la documentation OneStock des UI extensions).
- Définir **toujours** `SETTINGS_ADMIN_KEY` en production.
- Utiliser un **utilisateur API OneStock dédié**, avec les seuls droits nécessaires à l'extension.

---

## 4. Hébergement (Vercel + Postgres)

1. Créer un projet Vercel sur le dépôt (framework : Vite).
2. Storage → ajouter une base Postgres (Neon) au projet : elle définit `DATABASE_URL`. Les tables sont créées au
   premier appel.
3. Variables d'environnement :

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Base Postgres (définie par l'intégration Neon) |
| `CREDENTIALS_KEY` | Chiffrement des mots de passe API (16 caractères ou plus, ne plus la changer) |
| `SETTINGS_ADMIN_KEY` | Clé exigée pour modifier le paramétrage (recommandée) |
| `CRON_SECRET` | Secret des tâches planifiées |

4. Déployer, puis ouvrir `https://<déploiement>/api/health` : chaque contrôle doit être à `true`.
5. Déclarer l'URL dans OneStock (`url` / `test_url` de l'extension) : le handshake échoue si l'origine diffère.

### Contraintes du plan Hobby de Vercel

- **Pas de Vercel Cron plus d'une fois par jour** : un cron plus fréquent dans `vercel.json` fait **échouer le
  déploiement**. Le template planifie donc avec GitHub Actions (§ 9).
- **Nombre de fonctions limité** (12 par déploiement) : une fonction par fichier de `api/` (hors `_lib`). Regrouper
  les routes proches comme `api/catalog.ts` (paramètre `resource`). Le template en compte 7.
- **Durée maximale** : 60 s par fonction (`vercel.json`). Les traitements longs doivent être découpés.

Le statut de chaque déploiement est visible sur les commits GitHub (contexte *Vercel*).

---

## 5. API OneStock

### Appeler OneStock

```ts
import { call, paginate, pool } from './_lib/onestock.js';

const r = await call(t, '/orders', { fields: ['id'], pagination: { limit: 50, start: 0 } });       // GET
await call(t, `/line_item_groups/${id}`, { line_item_group: { from: 'new', to: 'released' } }, 'PATCH');
const { items } = await paginate(t, '/endpoints', { fields: ['_id', 'name'] }, (r) => r.endpoints); // pages
await pool(ids, async (id) => { /* une requête par élément, 6 en parallèle */ });
```

- `t` est le site (`tenantOf(req)`). `site_id` et le jeton sont ajoutés par `call`.
- Les routes GET sont envoyées en `POST` avec `X-HTTP-Method-Override: GET` (corps JSON autorisé).
- URL : `https://<site>.api.<env>.onestock-retail.com/v3` (`prod` → `https://<site>.api.onestock-retail.com/v3`).

### Helpers fournis (`api/_lib/onestock-api.ts`, `api/_lib/orders.ts`)

| Helper | Route OneStock | Remarques |
|---|---|---|
| `fetchOrderLines(t)` | `GET /orders` | Filtre `line_item_group.state.from` = statuts paramétrés ; 50 commandes par page, 2 000 max ; champs redemandés sans les optionnels si OneStock les refuse |
| `itemNames(t, ids, lang)` | `GET /items` | `{ item_ids, features: ["name"], lang, get_total, pagination }` par lots de 50, puis `filters.ids` ; cache 24 h |
| `endpoints(t, type?)` | `GET /endpoints` | `fields: ["_id", "name", "classification"]`, filtre `type` = classification `endpoint_type` |
| `stocks(t, skus, eps)` | `GET /stocks` | `{ item_ids, endpoint_ids }`, sans pagination (lots de 100 articles), somme par type de stock |
| `reservations(t, skus, eps)` | `GET /reserved_stocks` | `filter: { item_ids, endpoint_ids, global: false }` (réservations par point de stock) |
| `stockTypes(t)` | `GET /configurations` | `keys: ["stock"]` ; types cherchés sous `stock_types` / `types` |
| `rulesets(t)` | `GET /rulesets`, `GET /rulesets/{id}` | Règles : `filter`, `sort_criteria`, `min`, `max`, `stock_constraints` |
| `updateLineItemGroup(t, id, …)` | `PATCH /line_item_groups/{id}` | `line_item_group: { from, to }` et/ou `endpoint_id` |

Stock disponible = stock des types retenus (`on_hand` par défaut) − réservations des mêmes types.

### Pièges connus (vérifiés sur la spécification OpenAPI)

- **Clés inconnues refusées** : plusieurs routes (`GET /items`…) ont `additionalProperties: false` : une clé en trop
  fait échouer l'appel en 400. Exemple : `filter` n'existe pas sur `GET /items` (c'est `filters` ou `item_ids`).
- **Champs de `GET /orders`** : seuls les champs de la liste `fields` de la spec sont acceptés. Par exemple,
  `delivery_promise.original_delivery_option.eta_end` est refusé ; la date annoncée au client se lit dans
  `sent_delivery_option.eta_end`, le pays dans `delivery.destination.address`. Un champ refusé fait échouer toute la
  requête : regrouper les champs incertains dans un palier optionnel (voir `TIERS` dans `_lib/orders.ts`).
- **Routes inexistantes** : pas de `GET /items/{id}`.
- **Réponses non décrites** dans la spec : `GET /stocks`, `GET /rulesets`, `GET /configurations`. Lire ces réponses
  de façon tolérante et montrer à l'écran ce qui n'a pas pu être interprété.
- **Champs `[internal]`** (ex. `endpoint_id` du `PATCH /line_item_groups/{id}`) : documentés mais réservés ; ils
  peuvent être refusés selon les droits de l'utilisateur API. Afficher les échecs ligne par ligne.
- **`reservation_rank`** : chaîne triée par ordre alphabétique, la plus petite est la plus prioritaire.
- **Limite de débit** : 429 au-delà d'un seuil ; garder 6 requêtes parallèles au plus (`pool`).
- La spec complète (« API interne OneStock », OpenAPI 3.1) est le document de référence : vérifier chaque nouvelle
  route (paramètres requis, `additionalProperties`, liste des `fields`) avant de l'utiliser.

---

## 6. Contexte de l'extension

OneStock charge l'extension dans une iframe avec les paramètres `extension_id`, `user_id`, `site_id`, `lang`,
`timezone`, `locale`, `parent_url`, `injection_point_path`, `host_app`.

- `index.html` envoie `{ type: "extension_ready" }` dès le chargement (OneStock fait échouer l'extension sans ce
  message sous 20 s) et garde la réponse `onestock_data` (`api_url`, `extension_signature`…).
- `services/context.ts` déduit le site de `site_id` et l'environnement de `api_url`
  (`https://c00.api.qualif.onestock-retail.com` → `qualif`).
- Hors OneStock : `?env=qualif&site_id=c00` dans l'URL, ou l'environnement saisi dans le Paramétrage (gardé dans le
  navigateur). L'onglet Paramétrage s'ouvre seul tant qu'aucun environnement n'est connu.

---

## 7. Interface

- **Design system OneStock** : `styles/onestock.css` (couleurs, espacements, typographie Roboto) et les composants
  `components/os/`. Icônes officielles dans `public/icons/` (`<OsIcon icon="truck" />`) : ne pas utiliser d'autre jeu.
- **Onglet Paramétrage masqué** : onglet `discreet` d'`OsTabs`, visible au survol, ouvert directement avec `?settings`.
- **Traduction** : l'interface suit `lang` (envoyé par OneStock), `locale` règle les formats. Les clés sont les textes
  anglais : `t('Orders')`, `t('{count} order line(s)', { count })`. Ajouter la traduction dans `services/i18n.fr.ts` ;
  `npm run i18n:check` liste les manquantes. Un texte traduit via une variable (`t(label)`) se déclare dans `DYNAMIC`
  de `scripts/check-i18n.ts`.
- **Formats** : `money`, `num`, `date`, `dateTime` de `services/i18n.ts`.

---

## 8. Paramétrage et données de l'extension

- **Réglages du site** : `PUT /api/config { settings: { … } }` fusionne les réglages (une valeur `null` supprime la
  clé). Valider chaque nouveau réglage dans `checkSettings` d'`api/config.ts`. Côté serveur : `getConfig(t).settings`.
- **Documents** (stratégies, règles, historiques…) : `api/data.ts`, une collection par type de document.

```ts
const s = site(ctx);
await s.save('strategies', { id: 'ST-1', name: 'Vague du matin' });
const list = await s.list<{ id: string; name: string }>('strategies');
await s.remove('strategies', 'ST-1');
```

Ordre d'affichage : `PATCH /api/data?collection=x { order: [id, …] }`. Pour un volume important ou des requêtes
précises, créer une table dédiée dans `ready()` d'`api/_lib/db.ts`.

---

## 9. Tâches planifiées

- Une tâche est un document de la collection `jobs` d'un site :
  `{ id, name, action, schedule: { enabled, days, times, timezone }, params? }`.
- `api/cron.ts`, appelée toutes les 15 minutes, exécute chaque horaire des 20 dernières minutes **une seule fois**
  (table `schedule_runs`) et enregistre le résultat dans `lastRun`.
- Ajouter les actions dans `ACTIONS` d'`api/cron.ts` (exemple fourni : `count-orders`).
- Activation : dans GitHub, *Settings → Secrets and variables → Actions*, créer la **variable** `APP_URL` (URL du
  déploiement) et le **secret** `CRON_SECRET` (même valeur que sur Vercel). Le workflow *Scheduled jobs* ne part que
  depuis la branche par défaut ; il peut aussi être lancé à la main (*Run workflow*). GitHub peut retarder une
  exécution de quelques minutes : la fenêtre de 20 minutes la rattrape.
- `services/schedule.ts` donne la prochaine exécution (`nextRun`) pour l'afficher à l'écran, fuseaux et changements
  d'heure compris.

---

## 10. Tester sans environnement OneStock

```bash
node scripts/fake-onestock.mjs            # faux OneStock sur le port 4010 (mot de passe : pw)
ONESTOCK_BASE_URL_TEMPLATE=http://localhost:4010/{env}/{site_id} npm run dev:api
```

Le faux serveur refuse les clés et champs inconnus comme le vrai pour les routes qu'il connaît : une requête mal
formée se voit en local. `GET http://localhost:4010/qualif/c00/v3/__log` liste les appels reçus, `/__patches` les
corps des `PATCH`. Ajouter les routes de votre extension à ce fichier.

Postgres local : `DATABASE_URL=postgres://postgres@127.0.0.1:5432/ma_base` (SSL désactivé automatiquement en local).

---

## 11. Créer une nouvelle extension : check-list

1. Créer le dépôt à partir de ce template, renommer `name` dans `package.json` et le `<title>` d'`index.html`.
2. Remplacer `components/OrdersTab.tsx` par vos écrans ; garder `SettingsTab.tsx` et y ajouter vos réglages.
3. Pour chaque appel OneStock : vérifier la route dans la spec, ajouter un helper dans `_lib/onestock-api.ts`,
   l'exposer par une route `api/` (en regroupant si possible), puis l'ajouter au faux serveur.
4. Valider toutes les entrées des nouvelles routes ; protéger par `requireAdmin` ce qui modifie le paramétrage.
5. Traduire (`npm run i18n:check`), vérifier (`npm run lint`, `npm run build`).
6. Déployer sur Vercel, définir les variables, contrôler `/api/health`, déclarer l'URL dans OneStock.
7. Si besoin, activer les tâches planifiées (variable `APP_URL`, secret `CRON_SECRET`).
