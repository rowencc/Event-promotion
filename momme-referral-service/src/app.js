const path = require('node:path');
const express = require('express');
const { loadConfig } = require('./config');
const { createDb } = require('./db');
const { createAdapters } = require('./adapters');
const { makeAuth } = require('./middleware/auth');
const { errorResponse } = require('./core/errors');
const { createWechatRouter } = require('./routes/wechat');
const { createCRouter } = require('./routes/c');
const { createAdminRouter } = require('./routes/admin');
const { seed } = require('../scripts/seed');

async function createApp(options = {}) {
  const cfg = loadConfig(options);
  const schemaFile = cfg.dbEngine === 'mysql' ? 'sql/schema.mysql.sql' : 'sql/schema.sqlite.sql';
  const db = await createDb(cfg, path.join(cfg.root, schemaFile));
  const adapters = createAdapters(cfg);
  await adapters.auth.ensureDefaultAdmin(db, cfg);
  if (cfg.demo.autoSeed) await seed(db, cfg, adapters);
  const auth = makeAuth(db, cfg, adapters);

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(express.text({ type: ['text/xml', 'application/xml'] }));
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, X-Referral-Token, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.get('/api/momme/referral/health', (req, res) => res.json({ code: 0, msg: 'ok', data: { mode: cfg.mode, mockMode: cfg.wechat.mockMode, time: new Date().toISOString() } }));

  app.use(createWechatRouter({ db, cfg, adapters }));
  app.use(createCRouter({ db, cfg, adapters, auth }));
  app.use(createAdminRouter({ db, cfg, adapters, auth }));
  app.use(express.static(path.join(cfg.root, 'public')));
  app.get('/', (req, res) => res.sendFile(path.join(cfg.root, 'public/index.html')));
  app.use((req, res) => res.status(404).json({ code: 404, msg: '接口不存在', data: null }));
  app.use((err, req, res, next) => {
    const { status, body } = errorResponse(err);
    res.status(status).json(body);
  });

  return { app, db, cfg, adapters, auth, close: () => db.close() };
}

module.exports = { createApp };
