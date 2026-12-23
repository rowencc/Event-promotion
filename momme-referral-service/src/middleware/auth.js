const { CODES } = require('../core/errors');

function bearer(req, key = 'Authorization') {
  const raw = req.headers[key.toLowerCase()] || '';
  if (raw.startsWith('Bearer ')) return raw.slice(7).trim();
  return raw.trim();
}

function makeAuth(db, cfg, adapters) {
  async function requireAdmin(req, res, next) {
    const token = bearer(req);
    if (!token) return res.json({ code: CODES.UNAUTHORIZED, msg: '登录已过期或未登录', data: null });
    try {
      const admin = await adapters.auth.verifyAdminToken(db, cfg, token);
      if (!admin) return res.json({ code: CODES.UNAUTHORIZED, msg: '登录已过期或未登录', data: null });
      req.admin = admin;
      next();
    } catch (err) { next(err); }
  }

  function requirePerm(code) {
    return (req, res, next) => {
      if (!req.admin) return res.json({ code: CODES.UNAUTHORIZED, msg: '登录已过期或未登录', data: null });
      if (!adapters.auth.hasPermission(req.admin, code)) {
        return res.json({ code: CODES.FORBIDDEN, msg: '无权限执行此操作', data: { required: code } });
      }
      next();
    };
  }

  async function requireUser(req, res, next) {
    const token = bearer(req, 'X-Referral-Token') || bearer(req, 'Authorization');
    const payload = await adapters.auth.verifyUserToken(db, cfg, token);
    if (!payload) return res.json({ code: CODES.UNAUTHORIZED, msg: '请先微信授权登录', data: null });
    req.user = payload;
    next();
  }

  return { requireAdmin, requirePerm, requireUser };
}

module.exports = { makeAuth };
