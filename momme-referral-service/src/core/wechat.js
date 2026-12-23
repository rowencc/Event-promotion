const crypto = require('node:crypto');
const { fail } = require('./errors');

let tokenCache = { token: '', expiresAt: 0 };

function checkSignature(cfg, { signature, timestamp, nonce }) {
  if (!cfg.wechat.token) return false;
  const arr = [cfg.wechat.token, timestamp || '', nonce || ''].sort().join('');
  const calc = crypto.createHash('sha1').update(arr).digest('hex');
  return calc === signature;
}

async function getAccessToken(cfg, force = false) {
  if (!force && tokenCache.token && tokenCache.expiresAt > Date.now() + 60000) return tokenCache.token;
  if (!cfg.wechat.appId || !cfg.wechat.appSecret) fail(41014, '未配置服务号 AppID / AppSecret');
  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(cfg.wechat.appId)}&secret=${encodeURIComponent(cfg.wechat.appSecret)}`;
  const resp = await fetch(url);
  const json = await resp.json();
  if (!json.access_token) fail(41011, `获取微信 access_token 失败: ${json.errmsg || json.errcode}`);
  tokenCache = { token: json.access_token, expiresAt: Date.now() + Number(json.expires_in || 7200) * 1000 };
  return tokenCache.token;
}

function oauthUrl(cfg, { scene = '', state = '', redirect = '' }) {
  const redirectUri = redirect || cfg.wechat.oauthRedirectUri || `${cfg.publicBaseUrl}/api/momme/referral/oauth/callback`;
  const mergedState = Buffer.from(JSON.stringify({ scene, state, redirect })).toString('base64url');
  const params = new URLSearchParams({
    appid: cfg.wechat.appId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'snsapi_userinfo',
    state: mergedState
  });
  return `https://open.weixin.qq.com/connect/oauth2/authorize?${params.toString()}#wechat_redirect`;
}

function decodeState(encoded) {
  try { return JSON.parse(Buffer.from(encoded || '', 'base64url').toString('utf8')); }
  catch { return {}; }
}

async function oauthCodeToUser(cfg, code) {
  if (cfg.wechat.mockMode) {
    return { openid: `mock_${code}`, unionid: `mock_union_${code}`, nickname: '微信家长', avatar: '' };
  }
  const token = await getAccessToken(cfg);
  const url = `https://api.weixin.qq.com/sns/oauth2/access_token?appid=${encodeURIComponent(cfg.wechat.appId)}&secret=${encodeURIComponent(cfg.wechat.appSecret)}&code=${encodeURIComponent(code)}&grant_type=authorization_code`;
  const tokenResp = await (await fetch(url)).json();
  if (!tokenResp.openid) fail(41011, `微信网页授权失败: ${tokenResp.errmsg || tokenResp.errcode}`);
  const infoResp = await (await fetch(`https://api.weixin.qq.com/sns/userinfo?access_token=${tokenResp.access_token}&openid=${tokenResp.openid}&lang=zh_CN`)).json();
  return {
    openid: tokenResp.openid,
    unionid: tokenResp.unionid || infoResp.unionid || null,
    nickname: infoResp.nickname || '微信家长',
    avatar: infoResp.headimgurl || ''
  };
}

async function createQrcode(cfg, sceneStr, expireSeconds = null) {
  if (cfg.wechat.mockMode) {
    return { ticket: `MOCK_TICKET_${sceneStr}`, url: `${cfg.publicBaseUrl}/c.html?scene=${encodeURIComponent(sceneStr)}` };
  }
  const token = await getAccessToken(cfg);
  const body = expireSeconds
    ? { expire_seconds: expireSeconds, action_name: 'QR_STR_SCENE', action_info: { scene: { scene_str: sceneStr } } }
    : { action_name: 'QR_LIMIT_STR_SCENE', action_info: { scene: { scene_str: sceneStr } } };
  const resp = await (await fetch(`https://api.weixin.qq.com/cgi-bin/qrcode/create?access_token=${token}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })).json();
  if (!resp.ticket) fail(41011, `创建带参二维码失败: ${resp.errmsg || resp.errcode}`);
  return { ticket: resp.ticket, url: resp.url || `https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=${encodeURIComponent(resp.ticket)}` };
}

module.exports = { checkSignature, getAccessToken, oauthUrl, decodeState, oauthCodeToUser, createQrcode };
