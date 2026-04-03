require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

// Connexion Supabase ou local
const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : new Pool({
      host: process.env.PG_HOST || 'localhost',
      port: parseInt(process.env.PG_PORT || '5432'),
      database: process.env.PG_DB || 'ledaakar',
      user: process.env.PG_USER || 'postgres',
      password: process.env.PG_PASSWORD || '',
      ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
    });

pool.connect()
  .then(c => { console.log('✅ Supabase / PostgreSQL connecté'); c.release(); })
  .catch(e => console.error('❌ Erreur connexion:', e.message));

async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS tables_def (
        num INTEGER PRIMARY KEY, nom TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(), updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS tables_open (
        num INTEGER PRIMARY KEY, covers INTEGER NOT NULL DEFAULT 2,
        serveur TEXT DEFAULT '', cart JSONB DEFAULT '[]',
        opened_at TIMESTAMP DEFAULT NOW(), updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS commandes (
        id BIGINT PRIMARY KEY, table_num INTEGER, table_name TEXT DEFAULT '',
        covers INTEGER DEFAULT 0, serveur TEXT DEFAULT '',
        items JSONB NOT NULL DEFAULT '[]', note TEXT DEFAULT '',
        heure_str TEXT DEFAULT '', total NUMERIC(10,2) DEFAULT 0,
        statut TEXT DEFAULT 'en_cours', archived BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT NOW(), updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS dispos (
        item_id TEXT PRIMARY KEY, dispo BOOLEAN DEFAULT TRUE,
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS journees (
        id SERIAL PRIMARY KEY, date DATE UNIQUE NOT NULL,
        nb_commandes INTEGER DEFAULT 0, ca_total NUMERIC(10,2) DEFAULT 0,
        nb_tables INTEGER DEFAULT 0, orders_ids JSONB DEFAULT '[]',
        closed_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_commandes_date ON commandes (created_at);
      CREATE INDEX IF NOT EXISTS idx_commandes_statut ON commandes (statut);
      CREATE INDEX IF NOT EXISTS idx_commandes_table ON commandes (table_num);
    `);
    const res = await client.query('SELECT COUNT(*) AS c FROM tables_def');
    if (res.rows[0].c === '0') {
      for (let n = 1; n <= 20; n++) {
        await client.query('INSERT INTO tables_def (num,nom) VALUES ($1,$2) ON CONFLICT DO NOTHING', [n, '']);
      }
      console.log('✅ 20 tables par défaut créées');
    }
    console.log('✅ Base initialisée');
  } catch(e) { console.error('Erreur init DB:', e.message); }
  finally { client.release(); }
}

// STATE
app.get('/api/state', async (req, res) => {
  try {
    const [d, o, c] = await Promise.all([
      pool.query('SELECT num, nom FROM tables_def ORDER BY num'),
      pool.query('SELECT num, covers, serveur, cart, opened_at FROM tables_open'),
      pool.query(`SELECT id, table_num AS "table", table_name AS "tableName", covers, serveur, items, note, heure_str AS "heureStr", total, statut, archived, created_at AS timestamp FROM commandes WHERE archived=FALSE ORDER BY created_at DESC`),
    ]);
    const tablesOpen = {};
    o.rows.forEach(r => { tablesOpen[r.num] = { covers: r.covers, serveur: r.serveur, cart: r.cart||[], openedAt: r.opened_at }; });
    res.json({
      tablesDef: d.rows,
      tablesOpen,
      journeeOrders: c.rows.map(o => ({ ...o, id: parseInt(o.id), total: parseFloat(o.total), timestamp: o.timestamp instanceof Date ? o.timestamp.toISOString() : o.timestamp })),
    });
  } catch(e) { res.status(500).json({error: e.message}); }
});

app.post('/api/state', async (req, res) => {
  const { tablesDef, tablesOpen } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (tablesDef?.length) {
      const nums = tablesDef.map(t => t.num);
      await client.query(`DELETE FROM tables_def WHERE num <> ALL($1::int[]) AND num NOT IN (SELECT num FROM tables_open)`, [nums]);
      for (const t of tablesDef) {
        await client.query('INSERT INTO tables_def (num,nom,updated_at) VALUES ($1,$2,NOW()) ON CONFLICT (num) DO UPDATE SET nom=$2,updated_at=NOW()', [t.num, t.nom||'']);
      }
    }
    if (tablesOpen) {
      const openNums = Object.keys(tablesOpen).map(Number);
      if (openNums.length > 0) {
        await client.query(`DELETE FROM tables_open WHERE num <> ALL($1::int[])`, [openNums]);
        for (const [numStr, data] of Object.entries(tablesOpen)) {
          await client.query(
            'INSERT INTO tables_open (num,covers,serveur,cart,opened_at,updated_at) VALUES ($1,$2,$3,$4,$5,NOW()) ON CONFLICT (num) DO UPDATE SET covers=$2,serveur=$3,cart=$4,updated_at=NOW()',
            [parseInt(numStr), data.covers, data.serveur||'', JSON.stringify(data.cart||[]), data.openedAt]
          );
        }
      } else { await client.query('DELETE FROM tables_open'); }
    }
    await client.query('COMMIT');
    res.json({ok: true});
  } catch(e) { await client.query('ROLLBACK'); res.status(500).json({error: e.message}); }
  finally { client.release(); }
});

// COMMANDES
app.post('/api/orders', async (req, res) => {
  const { id, table, tableName, covers, serveur, items, note, heureStr, timestamp, total, statut } = req.body;
  try {
    await pool.query(
      'INSERT INTO commandes (id,table_num,table_name,covers,serveur,items,note,heure_str,total,statut,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO UPDATE SET statut=EXCLUDED.statut,updated_at=NOW()',
      [id, table, tableName||'', covers||0, serveur||'', JSON.stringify(items), note||'', heureStr||'', total||0, statut||'en_cours', timestamp||new Date().toISOString()]
    );
    res.json({ok: true});
  } catch(e) { res.status(500).json({error: e.message}); }
});

app.get('/api/orders', async (req, res) => {
  const { date, statut, table } = req.query;
  try {
    let q = `SELECT id, table_num AS "table", table_name AS "tableName", covers, serveur, items, note, heure_str AS "heureStr", total, statut, archived, created_at AS timestamp FROM commandes WHERE 1=1`;
    const params = [];
    if (date)   { params.push(date);           q += ` AND DATE(created_at)=$${params.length}`; }
    if (statut) { params.push(statut);         q += ` AND statut=$${params.length}`; }
    if (table)  { params.push(parseInt(table)); q += ` AND table_num=$${params.length}`; }
    q += ' ORDER BY created_at DESC';
    const r = await pool.query(q, params);
    res.json(r.rows.map(o => ({ ...o, id: parseInt(o.id), total: parseFloat(o.total) })));
  } catch(e) { res.status(500).json({error: e.message}); }
});

app.patch('/api/orders/:id', async (req, res) => {
  try {
    await pool.query('UPDATE commandes SET statut=$1,updated_at=NOW() WHERE id=$2', [req.body.statut, req.params.id]);
    res.json({ok: true});
  } catch(e) { res.status(500).json({error: e.message}); }
});

// TABLES CRUD
app.get('/api/tables', async (req, res) => {
  try { res.json((await pool.query('SELECT num, nom FROM tables_def ORDER BY num')).rows); }
  catch(e) { res.status(500).json({error: e.message}); }
});

app.post('/api/tables', async (req, res) => {
  const { num, nom } = req.body;
  try {
    await pool.query('INSERT INTO tables_def (num,nom) VALUES ($1,$2) ON CONFLICT (num) DO UPDATE SET nom=$2', [num, nom||'']);
    res.json({ok: true});
  } catch(e) { res.status(500).json({error: e.message}); }
});

app.put('/api/tables/:num', async (req, res) => {
  const { new_num, nom } = req.body;
  const oldNum = parseInt(req.params.num);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (new_num && new_num !== oldNum) {
      await client.query('INSERT INTO tables_def (num,nom) VALUES ($1,$2)', [new_num, nom||'']);
      await client.query('UPDATE commandes SET table_num=$1 WHERE table_num=$2', [new_num, oldNum]);
      await client.query('DELETE FROM tables_def WHERE num=$1', [oldNum]);
    } else {
      await client.query('UPDATE tables_def SET nom=$1,updated_at=NOW() WHERE num=$2', [nom||'', oldNum]);
    }
    await client.query('COMMIT');
    res.json({ok: true});
  } catch(e) { await client.query('ROLLBACK'); res.status(500).json({error: e.message}); }
  finally { client.release(); }
});

app.delete('/api/tables/:num', async (req, res) => {
  const num = parseInt(req.params.num);
  try {
    const open = await pool.query('SELECT 1 FROM tables_open WHERE num=$1', [num]);
    if (open.rowCount > 0) return res.status(400).json({error: 'Table occupée'});
    await pool.query('DELETE FROM tables_def WHERE num=$1', [num]);
    res.json({ok: true});
  } catch(e) { res.status(500).json({error: e.message}); }
});

// DISPONIBILITÉS
app.get('/api/dispos', async (req, res) => {
  try { res.json((await pool.query('SELECT item_id, dispo FROM dispos')).rows); }
  catch(e) { res.status(500).json({error: e.message}); }
});

app.post('/api/dispos', async (req, res) => {
  const { item_id, dispo } = req.body;
  try {
    await pool.query('INSERT INTO dispos (item_id,dispo,updated_at) VALUES ($1,$2,NOW()) ON CONFLICT (item_id) DO UPDATE SET dispo=$2,updated_at=NOW()', [item_id, dispo]);
    res.json({ok: true});
  } catch(e) { res.status(500).json({error: e.message}); }
});

// JOURNÉES
app.post('/api/journees', async (req, res) => {
  const { date, nb_commandes, ca_total, nb_tables, orders_ids, closed_at } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO journees (date,nb_commandes,ca_total,nb_tables,orders_ids,closed_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (date) DO UPDATE SET nb_commandes=$2,ca_total=$3,nb_tables=$4,orders_ids=$5,closed_at=$6',
      [date, nb_commandes, ca_total, nb_tables, JSON.stringify(orders_ids||[]), closed_at]
    );
    await client.query('UPDATE commandes SET archived=TRUE,updated_at=NOW() WHERE DATE(created_at)=$1', [date]);
    await client.query('DELETE FROM tables_open');
    await client.query('COMMIT');
    res.json({ok: true, archived: nb_commandes});
  } catch(e) { await client.query('ROLLBACK'); res.status(500).json({error: e.message}); }
  finally { client.release(); }
});

app.get('/api/journees', async (req, res) => {
  try { res.json((await pool.query('SELECT * FROM journees ORDER BY date DESC LIMIT 90')).rows); }
  catch(e) { res.status(500).json({error: e.message}); }
});

app.get('/api/journees/:date', async (req, res) => {
  try {
    const j = await pool.query('SELECT * FROM journees WHERE date=$1', [req.params.date]);
    if (!j.rowCount) return res.status(404).json({error: 'Non trouvée'});
    const orders = await pool.query(
      'SELECT id, table_num AS "table", covers, serveur, items, note, heure_str AS "heureStr", total, statut, created_at AS timestamp FROM commandes WHERE DATE(created_at)=$1 ORDER BY created_at',
      [req.params.date]
    );
    res.json({ journee: j.rows[0], commandes: orders.rows.map(o => ({...o, id: parseInt(o.id), total: parseFloat(o.total)})) });
  } catch(e) { res.status(500).json({error: e.message}); }
});

app.get('/api/stats', async (req, res) => {
  const { from, to } = req.query;
  try {
    const r = await pool.query(
      `SELECT DATE(created_at) AS date, COUNT(*) AS nb_commandes, SUM(total) AS ca, AVG(total) AS ticket_moyen, COUNT(DISTINCT table_num) AS tables_servies FROM commandes WHERE ($1::date IS NULL OR DATE(created_at)>=$1) AND ($2::date IS NULL OR DATE(created_at)<=$2) GROUP BY DATE(created_at) ORDER BY date DESC`,
      [from||null, to||null]
    );
    res.json(r.rows);
  } catch(e) { res.status(500).json({error: e.message}); }
});

// STATIC
app.use(express.static(path.join(__dirname, '../frontend')));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '../frontend/index.html')));

// START
const PORT = process.env.PORT || 3001;
initDB().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🍽️  Le Daakar — Serveur démarré`);
    console.log(`📡 API      : http://localhost:${PORT}/api`);
    console.log(`🌐 App      : http://localhost:${PORT}`);
    console.log(`📱 Tablettes: http://[IP-du-PC]:${PORT}\n`);
  });
});
