const { emit } = require('../core/audit');

// 整合口子：四类适配器契约
// identity   : upsertWxUser / getUser / getUserByOpenid / updateProfile / findDuplicate
// fulfillment: issue(db, record, cfg) / revoke(db, record, cfg)   —— 返回 { proof, detail }
// auth       : await verifyAdminToken(db, cfg, token) / hasPermission / signUserToken / verifyUserToken
// notifier   : send(db, cfg, uid, message)
// 切换 REFERRAL_MODE=momme 即把身份、发券/课时、后台鉴权切换到 momme 现有服务。

function createNotifier(cfg) {
  return {
    async send(db, uid, message) {
      if (cfg.wechat.mockMode || !cfg.wechat.templateId) {
        await emit(db, 'notify.mock', { uid, ...message });
        return { mock: true };
      }
      const wechat = require('../core/wechat');
      try {
        const token = await wechat.getAccessToken(cfg);
        const user = await db.get('SELECT openid FROM referral_wx_user WHERE id=?', [uid]);
        if (!user) return { skipped: true };
        const resp = await fetch(`https://api.weixin.qq.com/cgi-bin/message/template/send?access_token=${token}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            touser: user.openid,
            template_id: cfg.wechat.templateId,
            data: {
              first: { value: message.title || 'momme 邀请奖励通知' },
              keyword1: { value: message.content || '' },
              keyword2: { value: message.time || new Date().toLocaleString('zh-CN') },
              remark: { value: message.remark || '感谢分享托育好课' }
            }
          })
        });
        const json = await resp.json();
        await emit(db, json.errcode ? 'notify.failed' : 'notify.sent', { uid, message, resp: json });
        return json;
      } catch (err) {
        await emit(db, 'notify.failed', { uid, message, error: err.message });
        return { error: err.message };
      }
    }
  };
}

function createEvents(cfg) {
  return {
    async emit(db, event, payload) {
      await emit(db, event, payload, cfg.mode === 'momme' ? 'momme' : 'local');
      if (cfg.mode === 'momme' && /^https?:\/\//.test(cfg.momme.webhookUrl || '')) {
        fetch(cfg.momme.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Referral-Event': event },
          body: JSON.stringify({ event, payload })
        }).catch(err => emit(db, 'webhook.failed', { event, error: err.message }).catch(() => {}));
      }
    }
  };
}

function createAdapters(cfg) {
  const momme = cfg.mode === 'momme';
  return {
    mode: cfg.mode,
    identity: momme ? require('./identity.momme') : require('./identity.standalone'),
    fulfillment: momme ? require('./fulfillment.momme') : require('./fulfillment.standalone'),
    auth: momme ? require('./auth.momme') : require('./auth.standalone'),
    notifier: createNotifier(cfg),
    events: createEvents(cfg)
  };
}

module.exports = { createAdapters };
