const express = require('express');
const { checkSignature, oauthUrl } = require('../core/wechat');
const { parseScene, activeActivity } = require('../core/binding');
const { emit } = require('../core/audit');
const { wrap } = require('../core/errors');
const { now } = require('../db');

function parseXml(xml) {
  const out = {};
  for (const m of String(xml || '').matchAll(/<([A-Za-z0-9_]+)>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>/g)) {
    out[m[1]] = m[2] !== undefined ? m[2] : m[3];
  }
  return out;
}

function textReply(content) {
  return `<xml><ToUserName><![CDATA[toUser]]></ToUserName><FromUserName><![CDATA[fromUser]]></FromUserName><CreateTime>${Math.floor(Date.now() / 1000)}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${content}]]></Content></xml>`;
}

function createWechatRouter({ db, cfg, adapters }) {
  const router = express.Router();

  router.get('/api/momme/wechat/callback', wrap(async (req, res) => {
    const { signature, timestamp, nonce, echostr } = req.query;
    if (!checkSignature(cfg, { signature, timestamp, nonce })) return res.status(403).send('signature error');
    res.send(echostr || 'success');
  }));

  router.post('/api/momme/wechat/callback', wrap(async (req, res) => {
    const { signature, timestamp, nonce } = req.query;
    if (!checkSignature(cfg, { signature, timestamp, nonce })) return res.status(403).send('signature error');
    const raw = typeof req.body === 'string' ? req.body : (req.body && req.body.xml ? xmlObjToStr(req.body.xml) : '');
    const msg = parseXml(raw);
    const event = msg.Event || '';
    const eventKey = msg.EventKey || '';
    if (['subscribe', 'SCAN'].includes(event) && eventKey) {
      const scene = eventKey.replace(/^qrscene_/, '');
      const parsed = parseScene(scene);
      const qr = await db.get('SELECT * FROM referral_qrcode WHERE scene_str=?', [scene]);
      if (qr) await db.run('UPDATE referral_qrcode SET scan_count=scan_count+1 WHERE id=?', [qr.id]);
      await emit(db, 'qr_scan', { openid: msg.FromUserName, scene, activityId: parsed.activityId, inviterUid: parsed.inviterUid, event });
      const activity = await activeActivity(db, parsed.activityId);
      const url = `${cfg.publicBaseUrl}/c.html?scene=${encodeURIComponent(scene)}`;
      res.type('text/xml').send(textReply(`欢迎来到 momme 托育${activity ? ' · ' + activity.name : ''}！\n点此打开活动页面查看礼遇：${url}\n在页面点「生成我的专属海报」，即可分享给好友并领取礼遇。`));
      return;
    }
    res.type('text/xml').send(textReply('欢迎关注 momme 托育，点活动链接进入页面，点「生成我的专属海报」即可参与邀请计划。'));
  }));

  return router;
}

function xmlObjToStr(obj) {
  if (typeof obj === 'string') return obj;
  if (!obj || typeof obj !== 'object') return '';
  return Object.entries(obj).map(([k, v]) => `<${k}>${typeof v === 'object' ? xmlObjToStr(v) : v}</${k}>`).join('');
}

module.exports = { createWechatRouter };
