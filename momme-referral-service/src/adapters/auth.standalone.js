const crypto = require('node:crypto');
const { now } = require('../db');

async function getSecret(db) {
  let row = await db.get("SELECT value FROM referral_setting WHERE `key`='token_secret'");
  if (!row) {
    const secret = crypto.randomBytes(32).toString('hex');
    await db.run("INSERT INTO referral_setting (`key`, value, updated_at) VALUES ('token_secret', ?, ?)", [secret, now()]);
    return secret;
  }
  return row.value;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(crypto.scryptSync(password, salt, 32).toString('hex'), 'hex'));
}

async function ensureDefaultAdmin(db, cfg) {
  const username = cfg.security.defaultAdminUser;
  if (!await db.get('SELECT id FROM referral_admin_user WHERE username=?', [username])) {
    await db.run(
      `INSERT INTO referral_admin_user (username, password_hash, display_name, role, permissions, status, created_at)
       VALUES (?,?,?,?,?,?,?)`,
      [username, hashPassword(cfg.security.defaultAdminPassword), '园区管理员', 'admin', '*', 1, now()]
    );
  }
}

function signToken(payload, secret, ttlHours) {
  const data = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlHours * 3600 * 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}

async function adminLogin(db, cfg, username, password) {
  const admin = await db.get('SELECT * FROM referral_admin_user WHERE username=? AND status=1', [username]);
  if (!admin || !verifyPassword(password, admin.password_hash)) return null;
  const token = signToken({ type: 'admin', uid: admin.id, username: admin.username, role: admin.role, permissions: admin.permissions },
    await getSecret(db), cfg.security.adminTokenTtlHours);
  return { token, admin: { id: admin.id, username: admin.username, displayName: admin.display_name, role: admin.role, permissions: admin.permissions } };
}

async function verifyAdminToken(db, cfg, token) {
  const payload = verifyToken(token, await getSecret(db));
  if (!payload || payload.type !== 'admin') return null;
  return payload;
}

async function signUserToken(db, cfg, uid, openid) {
  return signToken({ type: 'user', uid, openid }, await getSecret(db), cfg.security.userTokenTtlDays * 24);
}

async function verifyUserToken(db, cfg, token) {
  const payload = verifyToken(token, await getSecret(db));
  if (!payload || payload.type !== 'user') return null;
  return payload;
}

function hasPermission(admin, code) {
  const perms = admin && admin.permissions;
  if (!perms) return false;
  if (perms === '*' || (Array.isArray(perms) && perms.includes('*'))) return true;
  const list = Array.isArray(perms) ? perms : String(perms).split(',');
  return list.includes(code) || list.includes(code.split(':')[0] + ':list');
}

module.exports = { getSecret, hashPassword, verifyPassword, ensureDefaultAdmin,
  adminLogin, verifyAdminToken, signUserToken, verifyUserToken, hasPermission };
