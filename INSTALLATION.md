# 🍽️ Le Daakar — Système de Commandes
## Guide d'installation complet

---

## STRUCTURE DES FICHIERS

```
ledaakar-v2/
├── frontend/
│   └── index.html          ← Application (tablette serveuse)
├── backend/
│   └── server.js           ← API Node.js + Express
├── package.json
├── .env.example
└── INSTALLATION.md
```

---

## PRÉREQUIS

- **Node.js** v18+ → https://nodejs.org
- **PostgreSQL** v14+ (local ou cloud)

---

## ÉTAPE 1 — PostgreSQL

### Option A : PostgreSQL local (sur votre ordinateur/serveur)
```bash
# Installer PostgreSQL sur Ubuntu/Debian
sudo apt install postgresql postgresql-client

# Créer la base de données
sudo -u postgres psql
CREATE DATABASE ledaakar;
CREATE USER daakar_user WITH PASSWORD 'mot_de_passe_fort';
GRANT ALL PRIVILEGES ON DATABASE ledaakar TO daakar_user;
\q
```

### Option B : Supabase (gratuit, cloud, recommandé)
1. Aller sur https://supabase.com → Créer un compte
2. New Project → Nommer "ledaakar"
3. Dans Settings → Database → copier la "Connection string"
4. Utiliser dans .env : `DATABASE_URL=postgresql://...`

### Option C : Railway / Render (cloud simple)
1. https://railway.app ou https://render.com
2. New → PostgreSQL → copier l'URL de connexion

---

## ÉTAPE 2 — Installation

```bash
# Cloner / déposer les fichiers
cd ledaakar-v2

# Installer les dépendances
npm install

# Copier et configurer l'environnement
cp .env.example .env
# Éditer .env avec vos identifiants PostgreSQL
nano .env
```

---

## ÉTAPE 3 — Configuration .env

```env
PG_HOST=localhost          # ou votre hôte cloud
PG_PORT=5432
PG_DB=ledaakar
PG_USER=daakar_user
PG_PASSWORD=mot_de_passe_fort
PG_SSL=false               # true si Supabase/Railway
PORT=3001
```

---

## ÉTAPE 4 — Démarrage

```bash
# Démarrage normal
npm start

# Ou en mode développement (redémarre automatiquement)
npm run dev
```

Le serveur démarre et **crée automatiquement toutes les tables PostgreSQL**.
Vous verrez dans la console :
```
✅ PostgreSQL connecté
✅ Base de données initialisée
✅ 20 tables par défaut créées
🍽️  Le Daakar — Serveur démarré
📡 API : http://localhost:3001/api
🌐 App : http://localhost:3001
```

---

## ÉTAPE 5 — Accès tablettes

### Sur le même réseau Wi-Fi :
1. Trouver l'IP du serveur : `ip addr` ou `ifconfig` → ex: `192.168.1.10`
2. Sur chaque tablette, ouvrir le navigateur :
   → `http://192.168.1.10:3001`

### Recommandation : utiliser Chrome ou Safari en mode plein écran.

---

## STRUCTURE BASE DE DONNÉES

```sql
tables_def      → Plan de salle (num, nom)
tables_open     → Tables actuellement occupées (cart, couverts, serveur)
commandes       → TOUTES les commandes (jamais supprimées, archivage par flag)
dispos          → Disponibilité de chaque plat
journees        → Journées clôturées (archivage quotidien)
```

### Principe clé : AUCUNE DONNÉE N'EST JAMAIS SUPPRIMÉE
- Clôturer une table → la commande reste avec statut "payee"
- Clôturer la journée → les commandes sont marquées `archived = true`
- L'historique est permanent et consultable par date

---

## API ENDPOINTS

| Méthode | Route | Description |
|---------|-------|-------------|
| GET | /api/state | État complet (sync tablettes) |
| POST | /api/state | Synchroniser depuis tablette |
| GET | /api/orders | Liste commandes (filtres: date, statut, table) |
| POST | /api/orders | Enregistrer une commande |
| PATCH | /api/orders/:id | Modifier statut commande |
| GET | /api/tables | Plan de salle |
| POST | /api/tables | Ajouter une table |
| PUT | /api/tables/:num | Modifier une table |
| DELETE | /api/tables/:num | Supprimer une table |
| GET | /api/dispos | Disponibilités plats |
| POST | /api/dispos | Modifier une disponibilité |
| POST | /api/journees | Clôturer une journée |
| GET | /api/journees | Historique journées archivées |
| GET | /api/journees/:date | Détail d'une journée |
| GET | /api/stats | Statistiques par période |

---

## DÉPLOIEMENT PRODUCTION (optionnel)

### Sur un VPS (Hostinger, OVH, DigitalOcean)
```bash
# Installer PM2 (gestionnaire de processus)
npm install -g pm2

# Démarrer l'app
pm2 start backend/server.js --name ledaakar

# Redémarrer au boot
pm2 startup && pm2 save
```

### Nginx (reverse proxy — accès port 80)
```nginx
server {
    listen 80;
    server_name votre-domaine.com;
    location / {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
    }
}
```

---

## SUPPORT

Restaurant Le Daakar
112 Rue Damrémont, 75018 Paris
Tél : 07 58 199 260
