const standalone = require('./identity.standalone');

// 整合模式：微信身份仍由本服务按 openid 锚定，儿童档案与家长手机号以 momme 主数据为准。
// 以下方法保留覆盖点，对接 momme 的 /api/v1/admin/children 与家长查询接口。
async function fetchMomme(apiBase, token, path, timeoutMs = 8000, method = 'GET', body = null, absolute = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = absolute ? path : apiBase.replace(/\/$/, '') + path;
    const resp = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Referral-Integration': 'momme' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    return await resp.json();
  } finally { clearTimeout(timer); }
}

async function upsertWxUser(db, payload, cfg) {
  return standalone.upsertWxUser(db, payload);
}

async function getUser(db, uid) {
  return standalone.getUser(db, uid);
}

async function getUserByOpenid(db, openid) {
  return standalone.getUserByOpenid(db, openid);
}

async function updateProfile(db, uid, payload, cfg) {
  if (payload.mommeChildId && cfg.momme.apiBase && cfg.momme.adminToken) {
    const detail = await fetchMomme(cfg.momme.apiBase, cfg.momme.adminToken,
      cfg.momme.childDetailPath.replace(':id', payload.mommeChildId), cfg.momme.timeoutMs);
    if (detail && detail.code !== 0) {
      const err = new Error('momme 儿童档案校验失败'); err.code = 41007; throw err;
    }
  }
  return standalone.updateProfile(db, uid, payload);
}

async function findDuplicate(db, payload) {
  return standalone.findDuplicate(db, payload);
}

module.exports = { upsertWxUser, getUser, getUserByOpenid, updateProfile, findDuplicate, fetchMomme };
