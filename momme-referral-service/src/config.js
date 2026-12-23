const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function deepMerge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!extra || typeof extra !== 'object') return out;
  for (const [k, v] of Object.entries(extra)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function loadConfig(options = {}) {
  const defaultCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/default.json'), 'utf8'));
  let cfg = defaultCfg;
  if (options.configPath) {
    cfg = deepMerge(cfg, JSON.parse(fs.readFileSync(options.configPath, 'utf8')));
  } else if (options.config) {
    cfg = deepMerge(cfg, options.config);
  }
  const fileCfg = process.env.REFERRAL_CONFIG;
  if (fileCfg && !options.configPath) {
    cfg = deepMerge(cfg, JSON.parse(fs.readFileSync(path.resolve(ROOT, fileCfg), 'utf8')));
  }
  if (process.env.REFERRAL_MODE) cfg.mode = process.env.REFERRAL_MODE;
  if (process.env.PORT) cfg.port = Number(process.env.PORT);
  if (process.env.HOST) cfg.host = process.env.HOST;
  if (process.env.REFERRAL_DB_ENGINE) cfg.dbEngine = process.env.REFERRAL_DB_ENGINE;
  if (process.env.REFERRAL_DB_PATH) cfg.dbPath = process.env.REFERRAL_DB_PATH;
  if (process.env.MYSQL_HOST) cfg.mysql.host = process.env.MYSQL_HOST;
  if (process.env.MYSQL_PORT) cfg.mysql.port = Number(process.env.MYSQL_PORT);
  if (process.env.MYSQL_USER) cfg.mysql.user = process.env.MYSQL_USER;
  if (process.env.MYSQL_PASSWORD) cfg.mysql.password = process.env.MYSQL_PASSWORD;
  if (process.env.MYSQL_DATABASE) cfg.mysql.database = process.env.MYSQL_DATABASE;
  if (process.env.PUBLIC_BASE_URL) cfg.publicBaseUrl = process.env.PUBLIC_BASE_URL;
  if (process.env.WX_APP_ID) cfg.wechat.appId = process.env.WX_APP_ID;
  if (process.env.WX_APP_SECRET) cfg.wechat.appSecret = process.env.WX_APP_SECRET;
  if (process.env.WX_TOKEN) cfg.wechat.token = process.env.WX_TOKEN;
  if (process.env.MOMME_API_BASE) cfg.momme.apiBase = process.env.MOMME_API_BASE;
  if (process.env.MOMME_ADMIN_TOKEN) cfg.momme.adminToken = process.env.MOMME_ADMIN_TOKEN;

  cfg.root = ROOT;
  cfg.dbPath = cfg.dbPath === ':memory:' || path.isAbsolute(cfg.dbPath) ? cfg.dbPath : path.resolve(ROOT, cfg.dbPath);
  cfg.wechat.mockMode = !cfg.wechat.appId || !cfg.wechat.appSecret;
  return cfg;
}

module.exports = { loadConfig, deepMerge, ROOT };
