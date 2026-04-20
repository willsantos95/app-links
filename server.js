require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const crypto = require('crypto');
const path = require('path');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

const PORT = Number(process.env.PORT || 3000);
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const ADMIN_KEY = process.env.ADMIN_KEY || '';

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false
});

function isValidUrl(url) {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function normalizeCode(input) {
  return String(input || '').trim();
}

function generateCode(size = 6) {
  return crypto.randomBytes(size).toString('base64url').slice(0, size);
}

async function generateUniqueCode() {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const code = generateCode(6);
    const query = await pool.query('SELECT 1 FROM short_links WHERE code = $1 LIMIT 1', [code]);
    if (query.rowCount === 0) return code;
  }
  throw new Error('Não foi possível gerar um código único.');
}

function buildShortUrl(code) {
  return `${BASE_URL}/${code}`;
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || null;
}

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) {
    return res.status(500).json({ error: 'ADMIN_KEY não configurada no ambiente.' });
  }

  const providedKey = req.headers['x-admin-key'] || req.query.adminKey;
  if (providedKey !== ADMIN_KEY) {
    return res.status(401).json({ error: 'Não autorizado.' });
  }

  next();
}

function mapLinkRow(row) {
  return {
    ...row,
    short_url: buildShortUrl(row.code)
  };
}

async function ensureDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS short_links (
      id SERIAL PRIMARY KEY,
      code VARCHAR(30) UNIQUE NOT NULL,
      original_url TEXT NOT NULL,
      clicks INTEGER NOT NULL DEFAULT 0,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS short_link_clicks (
      id BIGSERIAL PRIMARY KEY,
      short_link_id INTEGER NOT NULL REFERENCES short_links(id) ON DELETE CASCADE,
      clicked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ip_address VARCHAR(100),
      user_agent TEXT,
      referer TEXT
    )
  `);
}

app.use('/static', express.static(path.join(__dirname, 'public')));

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok', database: 'connected' });
  } catch (error) {
    console.error('Erro no healthcheck:', error);
    return res.status(500).json({ status: 'error', database: 'disconnected' });
  }
});

app.get('/admin', (req, res) => {
  return res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/', (req, res) => {
  return res.json({
    app: 'Link Redirector V2',
    status: 'online',
    endpoints: {
      health: 'GET /health',
      admin: 'GET /admin',
      shorten: 'POST /shorten',
      list: 'GET /links',
      toggle: 'PATCH /links/:code/toggle',
      delete: 'DELETE /links/:code',
      clicks: 'GET /links/:code/clicks',
      redirect: 'GET /:code'
    }
  });
});

app.post('/shorten', async (req, res) => {
  try {
    const { url, customCode } = req.body;

    if (!url) {
      return res.status(400).json({ error: 'O campo url é obrigatório.' });
    }

    if (!isValidUrl(url)) {
      return res.status(400).json({ error: 'Informe uma URL válida com http ou https.' });
    }

    let code = normalizeCode(customCode);

    if (code) {
      if (!/^[a-zA-Z0-9_-]{3,30}$/.test(code)) {
        return res.status(400).json({ error: 'O customCode deve ter entre 3 e 30 caracteres e usar apenas letras, números, _ ou -.' });
      }

      const exists = await pool.query('SELECT 1 FROM short_links WHERE code = $1 LIMIT 1', [code]);
      if (exists.rowCount > 0) {
        return res.status(409).json({ error: 'Esse código personalizado já está em uso.' });
      }
    } else {
      code = await generateUniqueCode();
    }

    const insert = await pool.query(
      `INSERT INTO short_links (code, original_url)
       VALUES ($1, $2)
       RETURNING id, code, original_url, clicks, active, created_at, updated_at`,
      [code, url]
    );

    return res.status(201).json({
      message: 'Link encurtado com sucesso.',
      data: mapLinkRow(insert.rows[0])
    });
  } catch (error) {
    console.error('Erro ao encurtar link:', error);
    return res.status(500).json({ error: 'Erro interno ao encurtar link.' });
  }
});

app.get('/links', requireAdmin, async (req, res) => {
  try {
    const { startDate, endDate, active, search, limit = '100' } = req.query;
    const values = [];
    const filters = [];

    if (startDate) {
      values.push(startDate);
      filters.push(`created_at >= $${values.length}::timestamp`);
    }

    if (endDate) {
      values.push(`${endDate} 23:59:59`);
      filters.push(`created_at <= $${values.length}::timestamp`);
    }

    if (active === 'true' || active === 'false') {
      values.push(active === 'true');
      filters.push(`active = $${values.length}`);
    }

    if (search) {
      values.push(`%${String(search).trim()}%`);
      filters.push(`(code ILIKE $${values.length} OR original_url ILIKE $${values.length})`);
    }

    const parsedLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    values.push(parsedLimit);

    const whereClause = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';

    const result = await pool.query(
      `SELECT id, code, original_url, clicks, active, created_at, updated_at
       FROM short_links
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT $${values.length}`,
      values
    );

    return res.json({ data: result.rows.map(mapLinkRow) });
  } catch (error) {
    console.error('Erro ao listar links:', error);
    return res.status(500).json({ error: 'Erro interno ao listar links.' });
  }
});

app.get('/stats/summary', requireAdmin, async (req, res) => {
  try {
    const summary = await pool.query(`
      SELECT
        COUNT(*)::int AS total_links,
        COUNT(*) FILTER (WHERE active = TRUE)::int AS active_links,
        COUNT(*) FILTER (WHERE active = FALSE)::int AS inactive_links,
        COALESCE(SUM(clicks), 0)::int AS total_clicks
      FROM short_links
    `);

    const todayClicks = await pool.query(`
      SELECT COUNT(*)::int AS today_clicks
      FROM short_link_clicks
      WHERE clicked_at::date = CURRENT_DATE
    `);

    return res.json({
      data: {
        ...summary.rows[0],
        ...todayClicks.rows[0]
      }
    });
  } catch (error) {
    console.error('Erro ao buscar resumo:', error);
    return res.status(500).json({ error: 'Erro interno ao buscar resumo.' });
  }
});

app.patch('/links/:code/toggle', requireAdmin, async (req, res) => {
  try {
    const { code } = req.params;

    const result = await pool.query(
      `UPDATE short_links
       SET active = NOT active,
           updated_at = CURRENT_TIMESTAMP
       WHERE code = $1
       RETURNING id, code, original_url, clicks, active, created_at, updated_at`,
      [code]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Link não encontrado.' });
    }

    return res.json({
      message: 'Status do link atualizado com sucesso.',
      data: mapLinkRow(result.rows[0])
    });
  } catch (error) {
    console.error('Erro ao alterar status do link:', error);
    return res.status(500).json({ error: 'Erro interno ao alterar status do link.' });
  }
});

app.delete('/links/:code', requireAdmin, async (req, res) => {
  try {
    const { code } = req.params;

    const result = await pool.query(
      `DELETE FROM short_links
       WHERE code = $1
       RETURNING id, code, original_url, clicks, active, created_at, updated_at`,
      [code]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Link não encontrado.' });
    }

    return res.json({
      message: 'Link removido com sucesso.',
      data: mapLinkRow(result.rows[0])
    });
  } catch (error) {
    console.error('Erro ao excluir link:', error);
    return res.status(500).json({ error: 'Erro interno ao excluir link.' });
  }
});

app.get('/links/:code/clicks', requireAdmin, async (req, res) => {
  try {
    const { code } = req.params;
    const { startDate, endDate, limit = '100' } = req.query;

    const link = await pool.query(
      'SELECT id, code, original_url, clicks, active, created_at, updated_at FROM short_links WHERE code = $1 LIMIT 1',
      [code]
    );

    if (link.rowCount === 0) {
      return res.status(404).json({ error: 'Link não encontrado.' });
    }

    const values = [link.rows[0].id];
    const filters = ['short_link_id = $1'];

    if (startDate) {
      values.push(startDate);
      filters.push(`clicked_at >= $${values.length}::timestamp`);
    }

    if (endDate) {
      values.push(`${endDate} 23:59:59`);
      filters.push(`clicked_at <= $${values.length}::timestamp`);
    }

    const parsedLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    values.push(parsedLimit);

    const clicks = await pool.query(
      `SELECT id, clicked_at, ip_address, user_agent, referer
       FROM short_link_clicks
       WHERE ${filters.join(' AND ')}
       ORDER BY clicked_at DESC
       LIMIT $${values.length}`,
      values
    );

    return res.json({
      data: {
        link: mapLinkRow(link.rows[0]),
        clicks: clicks.rows
      }
    });
  } catch (error) {
    console.error('Erro ao listar cliques:', error);
    return res.status(500).json({ error: 'Erro interno ao listar cliques.' });
  }
});

app.get('/:code', async (req, res, next) => {
  const reserved = ['health', 'admin', 'shorten', 'links', 'stats', 'static'];
  if (reserved.includes(req.params.code)) return next();

  try {
    const { code } = req.params;

    const result = await pool.query(
      `SELECT id, original_url, active
       FROM short_links
       WHERE code = $1
       LIMIT 1`,
      [code]
    );

    if (result.rowCount === 0) {
      return res.status(404).send('Link não encontrado.');
    }

    const link = result.rows[0];

    if (!link.active) {
      return res.status(410).send('Este link está inativo.');
    }

    await pool.query('BEGIN');
    await pool.query('UPDATE short_links SET clicks = clicks + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [link.id]);
    await pool.query(
      `INSERT INTO short_link_clicks (short_link_id, ip_address, user_agent, referer)
       VALUES ($1, $2, $3, $4)`,
      [link.id, getClientIp(req), req.get('user-agent') || null, req.get('referer') || null]
    );
    await pool.query('COMMIT');

    return res.redirect(302, link.original_url);
  } catch (error) {
    try { await pool.query('ROLLBACK'); } catch {}
    console.error('Erro ao redirecionar link:', error);
    return res.status(500).send('Erro interno no servidor.');
  }
});

app.use((req, res) => {
  return res.status(404).json({ error: 'Rota não encontrada.' });
});

ensureDatabase()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Servidor rodando na porta ${PORT}`);
    });
  })
  .catch((error) => {
    console.error('Erro ao iniciar aplicação:', error);
    process.exit(1);
  });
