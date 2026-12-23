const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { DatabaseSync } = require('node:sqlite');

function now() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function parseJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

function stringifyJson(value) {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function createSqliteDb(cfg, schemaPath) {
  const dbPath = cfg.dbPath;
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec(fs.readFileSync(schemaPath, 'utf8'));
  const actCols = raw.prepare('PRAGMA table_info(referral_activity)').all();
  if (!actCols.some(c => c.name === 'poster_config')) {
    raw.exec('ALTER TABLE referral_activity ADD COLUMN poster_config TEXT DEFAULT NULL');
  }

  const wrap = (sql, params = [], method) => Promise.resolve().then(() => {
    const stmt = raw.prepare(sql);
    if (method === 'run') {
      const r = stmt.run(...params);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    }
    if (method === 'get') return stmt.get(...params) || null;
    return stmt.all(...params);
  });

  return Promise.resolve({
    raw,
    engine: 'sqlite',
    now, parseJson, stringifyJson,
    all(sql, params = []) { return wrap(sql, params, 'all'); },
    get(sql, params = []) { return wrap(sql, params, 'get'); },
    run(sql, params = []) { return wrap(sql, params, 'run'); },
    exec(sql) { return Promise.resolve().then(() => raw.exec(sql)); },
    async transaction(fn) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn();
        raw.exec('COMMIT');
        return result;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    },
    close() { raw.close(); }
  });
}

async function createMysqlDb(cfg, schemaPath) {
  const mysql = require('mysql2/promise');
  const m = cfg.mysql || {};
  const pool = mysql.createPool({
    host: m.host || '127.0.0.1',
    port: Number(m.port || 3306),
    user: m.user || 'root',
    password: m.password || '',
    database: m.database || 'event_referral',
    waitForConnections: true,
    connectionLimit: Number(m.connectionLimit || 10),
    multipleStatements: false,
    charset: 'utf8mb4',
    timezone: 'Z',
    dateStrings: true
  });
  const als = new AsyncLocalStorage();
  const boot = await pool.getConnection();
  try {
    await boot.query('SELECT 1');
    if (schemaPath && fs.existsSync(schemaPath)) {
      const sqlText = fs.readFileSync(schemaPath, 'utf8')
        .split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
      for (const stmt of sqlText.split(/;\s*\n/)) {
        if (stmt.trim()) await boot.query(stmt);
      }
    }
    const [cols] = await boot.query(
      "SELECT COUNT(*) AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='referral_activity' AND COLUMN_NAME='poster_config'",
      [m.database || 'event_referral']
    );
    if (!cols[0] || Number(cols[0].c) === 0) {
      await boot.query("ALTER TABLE referral_activity ADD COLUMN poster_config JSON NULL COMMENT '活动分享海报配置'");
    }
  } finally {
    boot.release();
  }

  const query = async (sql, params = [], mode) => {
    const conn = als.getStore() || await pool.getConnection();
    const owns = !als.getStore();
    try {
      const [result] = await conn.query(sql, params);
      if (mode === 'run') return { changes: Number(result && result.affectedRows || 0), lastInsertRowid: Number(result && result.insertId || 0) };
      if (mode === 'get') return Array.isArray(result) ? (result[0] || null) : (result || null);
      return Array.isArray(result) ? result : [];
    } finally {
      if (owns) conn.release();
    }
  };

  return {
    raw: pool,
    engine: 'mysql',
    now, parseJson, stringifyJson,
    all(sql, params = []) { return query(sql, params, 'all'); },
    get(sql, params = []) { return query(sql, params, 'get'); },
    run(sql, params = []) { return query(sql, params, 'run'); },
    async exec(sql) {
      const conn = als.getStore() || await pool.getConnection();
      const owns = !als.getStore();
      try { await conn.query(sql); } finally { if (owns) conn.release(); }
    },
    async transaction(fn) {
      const conn = await pool.getConnection();
      try {
        await conn.query('START TRANSACTION');
        const result = await als.run(conn, () => fn());
        await conn.query('COMMIT');
        return result;
      } catch (err) {
        try { await conn.query('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      } finally {
        conn.release();
      }
    },
    close() { return pool.end(); }
  };
}

async function createDb(cfg, schemaPath) {
  if (cfg.dbEngine === 'mysql') return createMysqlDb(cfg, schemaPath);
  return createSqliteDb(cfg, schemaPath);
}

module.exports = { createDb, now, parseJson, stringifyJson };
