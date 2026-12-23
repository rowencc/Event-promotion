const { fetchMomme } = require('./identity.momme');

// 整合模式：后台 token 直接交由 momme 校验，权限码沿用 momme RBAC；C 端用户 token 仍由本服务签发。
const standalone = require('./auth.standalone');

async function verifyAdminToken(db, cfg, token) {
  if (!cfg.momme.adminToken && !token) return null;
  const resp = await fetchMomme(cfg.momme.apiBase, token, cfg.momme.authVerifyPath, cfg.momme.timeoutMs);
  if (!resp || resp.code !== 0 || !resp.data) return null;
  const info = resp.data;
  return {
    type: 'admin',
    uid: info.id || info.admin_id || 0,
    username: info.username || info.name || 'momme-admin',
    role: info.role || 'momme',
    permissions: info.permissions || info.perm_codes || '*'
  };
}

function hasPermission(admin, code) {
  return standalone.hasPermission(admin, code);
}

module.exports = {
  verifyAdminToken,
  hasPermission,
  signUserToken: standalone.signUserToken,
  verifyUserToken: standalone.verifyUserToken,
  ensureDefaultAdmin: () => {},
  adminLogin: () => null
};
