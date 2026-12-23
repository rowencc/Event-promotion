const express = require('express');
const crypto = require('node:crypto');
const { wrap, ok, fail, CODES } = require('../core/errors');
const { oauthUrl, decodeState, oauthCodeToUser, createQrcode } = require('../core/wechat');
const { parseScene, bindRelation, getRelation, getInviter, activeActivity, getChildUserIdsByLevel } = require('../core/binding');
const { evaluate } = require('../core/validity');
const { triggerForRelation } = require('../core/rewards');
const { inviterSummary, maskPhone } = require('../core/stats');
const { emit } = require('../core/audit');
const { now, parseJson } = require('../db');
const { buildPoster } = require('../core/poster');

function createCRouter({ db, cfg, adapters, auth }) {
  const router = express.Router();

  async function completeOAuth({ openid, unionid, nickname, avatar, scene, source }) {
    const user = await adapters.identity.upsertWxUser(db, { openid, unionid, nickname, avatar });
    const parsed = parseScene(scene);
    let bindResult = null;
    let bindError = null;
    if (parsed.inviterUid) {
      try {
        bindResult = await bindRelation(db, cfg, adapters, {
          inviteeUid: user.id, inviterUid: parsed.inviterUid, activityId: parsed.activityId, scene
        });
      } catch (err) {
        bindError = { code: err.code, msg: err.message };
        await emit(db, 'bind.rejected', { uid: user.id, scene, code: err.code, reason: err.message });
      }
    }
    const qr = await db.get('SELECT id FROM referral_qrcode WHERE scene_str=?', [scene]);
    if (qr) await db.run('UPDATE referral_qrcode SET authorize_count=authorize_count+1 WHERE id=?', [qr.id]);
    await emit(db, 'oauth_success', { uid: user.id, openid, scene, source, bindMode: bindResult ? bindResult.activity.bind_mode : null });

    const result = await getRelation(db, user.id) ? await evaluate(db, cfg, adapters, user.id) : { valid: false, status: 'NONE', relation: null, missing: [] };
    let rewards = [];
    if (result.valid && result.relation) rewards = await triggerForRelation(db, cfg, adapters, result.relation);
    const token = await adapters.auth.signUserToken(db, cfg, user.id, user.openid);
    await adapters.notifier.send(db, user.id, { title: '欢迎加入 momme 托育', content: '微信授权成功，邀请关系已自动登记' });
    return {
      token,
      user: { id: user.id, nickname: user.nickname, avatar: user.avatar, phone: maskPhone(user.phone), mommeChildId: user.momme_child_id },
      relation: result.relation,
      validity: { valid: result.valid, status: result.status, missing: result.missing || [], reason: result.reason || null },
      rewards: rewards.map(r => ({ id: r.id, ruleId: r.rule_id, rewardType: r.reward_type, status: r.status })),
      bindResult: bindResult ? { bound: bindResult.bound, reason: bindResult.reason || null } : null,
      bindError
    };
  }

  router.get('/api/momme/referral/oauth', wrap(async (req, res) => {
    const { scene = '', redirect = '', state = '' } = req.query;
    if (cfg.wechat.mockMode) {
      return ok({ url: `${cfg.publicBaseUrl}/c.html?mock_oauth=1&scene=${encodeURIComponent(scene)}`, mock: true });
    }
    const url = oauthUrl(cfg, { scene, redirect, state });
    if (req.query.format === 'json') return ok({ url, mock: false });
    return res.redirect(302, url);
  }));

  router.get('/api/momme/referral/oauth/callback', wrap(async (req, res) => {
    const { code, state } = req.query;
    const decoded = decodeState(state);
    if (!code) fail(400, '缺少微信授权 code');
    const wx = await oauthCodeToUser(cfg, code);
    const result = await completeOAuth({ ...wx, scene: decoded.scene || '', source: 'wechat_oauth' });
    if (req.query.format === 'json' || (req.headers.accept || '').includes('application/json')) return ok(result);
    const back = `${cfg.publicBaseUrl}/c.html?oauth=1&token=${encodeURIComponent(result.token)}&scene=${encodeURIComponent(decoded.scene || '')}`;
    return res.redirect(302, back);
  }));

  router.post('/api/momme/referral/mock/oauth', wrap(async (req, res) => {
    if (!cfg.wechat.mockMode) fail(41013, '正式模式下不可使用模拟授权');
    const { openid, nickname = '微信家长', scene = '' } = req.body || {};
    const oid = openid || `wx_${crypto.randomBytes(4).toString('hex')}`;
    return ok(await completeOAuth({ openid: oid, unionid: `u_${oid}`, nickname, avatar: '', scene, source: 'mock' }));
  }));

  router.post('/api/momme/referral/profile', auth.requireUser, wrap(async (req, res) => {
    const { phone, mommeChildId } = req.body || {};
    if (phone && !/^1\d{10}$/.test(phone)) fail(400, '手机号格式不正确');
    const user = await adapters.identity.updateProfile(db, req.user.uid, { phone, mommeChildId }, cfg);
    const result = await evaluate(db, cfg, adapters, req.user.uid);
    let rewards = [];
    if (result.valid && result.relation) rewards = await triggerForRelation(db, cfg, adapters, result.relation);
    return ok({
      user: { id: user.id, nickname: user.nickname, phone: maskPhone(user.phone), mommeChildId: user.momme_child_id },
      validity: { valid: result.valid, status: result.status, missing: result.missing || [], reason: result.reason || null },
      rewards: rewards.map(r => ({ id: r.id, rewardType: r.reward_type, status: r.status }))
    });
  }));

  router.post('/api/momme/referral/visit', auth.requireUser, wrap(async (req, res) => {
    await emit(db, 'visit.checked_in', { uid: req.user.uid, at: now(), ...(req.body || {}) });
    const result = await evaluate(db, cfg, adapters, req.user.uid);
    let rewards = [];
    if (result.valid && result.relation) rewards = await triggerForRelation(db, cfg, adapters, result.relation);
    return ok({ validity: { valid: result.valid, status: result.status, missing: result.missing || [] }, rewards });
  }));

  router.get('/api/momme/referral/me', auth.requireUser, wrap(async (req, res) => {
    const uid = req.user.uid;
    const user = await adapters.identity.getUser(db, uid);
    const relation = await getRelation(db, uid);
    const inviter = await getInviter(db, uid);
    const activity = await activeActivity(db, relation ? relation.activity_id : null);
    return ok({
      user: { id: uid, nickname: user.nickname, avatar: user.avatar, phone: maskPhone(user.phone), mommeChildId: user.momme_child_id },
      inviter: inviter ? { id: inviter.id, nickname: inviter.nickname, phone: maskPhone(inviter.phone) } : null,
      relation: relation ? { validStatus: relation.valid_status, bindTime: relation.bind_time, validAt: relation.valid_at, invalidReason: relation.invalid_reason } : null,
      activity: activity ? { id: activity.id, name: activity.name, rulesText: activity.rules_text, startTime: activity.start_time, endTime: activity.end_time, validityRules: parseJson(activity.validity_rules, {}) } : null,
      summary: await inviterSummary(db, uid, activity ? activity.id : null)
    });
  }));

  // 公开活动落地页：任何人扫码打开链接即先看到活动页，无需授权
  router.get('/api/momme/referral/landing', wrap(async (req, res) => {
    const scene = String(req.query.scene || '');
    const parsed = parseScene(scene);
    const activity = await activeActivity(db, parsed.activityId);
    if (!activity) fail(41001);
    const inviter = parsed.inviterUid
      ? await db.get('SELECT id, nickname FROM referral_wx_user WHERE id=?', [parsed.inviterUid])
      : null;
    const rules = await db.all(
      'SELECT id, name, trigger_type, threshold, reward_type, reward_payload, issue_mode FROM referral_reward_rule WHERE activity_id=? AND status=1 ORDER BY id ASC',
      [activity.id]
    );
    if (scene) {
      const qr = await db.get('SELECT id FROM referral_qrcode WHERE scene_str=?', [scene]);
      if (qr) await db.run('UPDATE referral_qrcode SET scan_count=scan_count+1 WHERE id=?', [qr.id]);
      await emit(db, 'qr_scan', { scene, ...parsed, source: 'landing' });
    }
    const token = req.get('X-Referral-Token') || req.get('Authorization');
    const authorized = token ? Boolean(await adapters.auth.verifyUserToken(db, cfg, token)) : false;
    return ok({
      activity: {
        id: activity.id, name: activity.name, rulesText: activity.rules_text,
        startTime: activity.start_time, endTime: activity.end_time,
        validityRules: parseJson(activity.validity_rules, {})
      },
      inviter: inviter ? { id: inviter.id, nickname: inviter.nickname } : null,
      rewards: rules.map(r => ({ ...r, reward_payload: parseJson(r.reward_payload, {}) })),
      scene, parsed, authorized, mockMode: cfg.wechat.mockMode,
      publicBaseUrl: cfg.publicBaseUrl
    });
  }));

  // 点击分享时按需生成最新二维码与完整活动海报，每次生成都是新的 scene
  router.post('/api/momme/referral/poster', auth.requireUser, wrap(async (req, res) => {
    const uid = req.user.uid;
    const activity = await activeActivity(db, req.body && req.body.activityId ? Number(req.body.activityId) : null);
    if (!activity) fail(41001);
    const user = await adapters.identity.getUser(db, uid);
    const stamp = Date.now().toString(36);
    const rand = crypto.randomBytes(2).toString('hex');
    const sceneStr = `act_${activity.id}_inv_${uid}_v${stamp}${rand}`;
    const wx = await createQrcode(cfg, sceneStr, null);
    const inserted = await db.run(
      `INSERT INTO referral_qrcode (activity_id, inviter_uid, scene_str, wx_ticket, qrcode_url, status, created_at)
       VALUES (?,?,?,?,?,1,?)`, [activity.id, uid, sceneStr, wx.ticket, wx.url, now()]
    );
    const shareLink = `${cfg.publicBaseUrl}/c.html?scene=${encodeURIComponent(sceneStr)}`;
    let qrSvg = '';
    try {
      const QRCode = require('qrcode');
      qrSvg = await QRCode.toString(shareLink, { type: 'svg', margin: 2, width: 264, color: { dark: '#2C3A47', light: '#FFFFFF' } });
    } catch { /* qrcode 未安装时仅返回微信二维码地址 */ }
    const generatedAt = now();
    const rules = await db.all(
      'SELECT name, trigger_type, threshold, reward_type, reward_payload FROM referral_reward_rule WHERE activity_id=? AND status=1 ORDER BY id ASC',
      [activity.id]
    );
    const built = qrSvg ? buildPoster({ activity, user, qrSvg, root: cfg.root }) : null;
    await emit(db, 'poster_generated', { uid, scene: sceneStr, qrId: inserted.lastInsertRowid });
    return ok({
      id: inserted.lastInsertRowid, scene: sceneStr, qrSvg,
      posterSvg: built ? built.svg : '',
      posterWidth: built ? built.width : null,
      posterHeight: built ? built.height : null,
      posterLayout: built ? built.layout : null,
      qrcodeUrl: wx.url, shareLink, generatedAt,
      activity: { id: activity.id, name: activity.name, rulesText: activity.rules_text },
      inviter: { id: user.id, nickname: user.nickname }
    });
  }));

  router.post('/api/momme/referral/qrcode', auth.requireUser, wrap(async (req, res) => {
    const uid = req.user.uid;
    const activity = await activeActivity(db, req.body && req.body.activityId ? Number(req.body.activityId) : null);
    if (!activity) fail(41001);
    const suffix = crypto.createHash('md5').update(`${activity.id}:${uid}`).digest('hex').slice(0, 6);
    const sceneStr = `act_${activity.id}_inv_${uid}_${suffix}`;
    let qr = await db.get('SELECT * FROM referral_qrcode WHERE scene_str=?', [sceneStr]);
    if (!qr || qr.status !== 1) {
      const wx = await createQrcode(cfg, sceneStr, null);
      if (qr) {
        await db.run('UPDATE referral_qrcode SET wx_ticket=?, qrcode_url=?, status=1 WHERE id=?', [wx.ticket, wx.url, qr.id]);
      } else {
        await db.run(
          `INSERT INTO referral_qrcode (activity_id, inviter_uid, scene_str, wx_ticket, qrcode_url, status, created_at)
           VALUES (?,?,?,?,?,1,?)`, [activity.id, uid, sceneStr, wx.ticket, wx.url, now()]
        );
      }
      qr = await db.get('SELECT * FROM referral_qrcode WHERE scene_str=?', [sceneStr]);
    }
    let qrSvg = null;
    try {
      const QRCode = require('qrcode');
      const link = `${cfg.publicBaseUrl}/c.html?scene=${encodeURIComponent(sceneStr)}`;
      qrSvg = await QRCode.toString(link, { type: 'svg', margin: 1, width: 240, color: { dark: '#2C3A47', light: '#FFFFFF' } });
    } catch { /* qrcode 包未安装时回退到微信二维码地址 */ }
    return ok({
      id: qr.id, scene: qr.scene_str, qrcodeUrl: qr.qrcode_url, qrSvg,
      shareLink: `${cfg.publicBaseUrl}/c.html?scene=${encodeURIComponent(sceneStr)}`,
      activity: { id: activity.id, name: activity.name, rulesText: activity.rules_text },
      scanCount: qr.scan_count, authorizeCount: qr.authorize_count
    });
  }));

  router.get('/api/momme/referral/invitees', auth.requireUser, wrap(async (req, res) => {
    const page = Number(req.query.page || 1);
    const limit = Math.min(Number(req.query.limit || 20), 100);
    const ids = await getChildUserIdsByLevel(db, req.user.uid, 1);
    if (!ids.length) return ok({ list: [], total: 0 });
    const total = ids.length;
    const slice = ids.slice((page - 1) * limit, page * limit);
    const rows = (await db.all(`SELECT u.id, u.nickname, u.phone, r.valid_status, r.valid_at, r.bind_time
      FROM referral_relation r LEFT JOIN referral_wx_user u ON u.id=r.invitee_uid
      WHERE r.invitee_uid IN (${slice.map(() => '?').join(',')}) ORDER BY r.bind_time DESC`, slice))
      .map(r => ({ ...r, phone: maskPhone(r.phone) }));
    return ok({ list: rows, total });
  }));

  router.get('/api/momme/referral/rewards', auth.requireUser, wrap(async (req, res) => {
    const uid = req.user.uid;
    const records = (await db.all(
      `SELECT rr.*, r.name AS rule_name FROM referral_reward_record rr
       LEFT JOIN referral_reward_rule r ON r.id=rr.rule_id
       WHERE rr.inviter_uid=? ORDER BY rr.id DESC LIMIT 100`, [uid]
    )).map(r => ({ ...r, reward_payload: parseJson(r.reward_payload, {}), ruleName: r.rule_name }));
    const assets = await db.all("SELECT * FROM referral_wx_asset WHERE uid=? AND status='ACTIVE' ORDER BY id DESC LIMIT 100", [uid]);
    const points = await db.get('SELECT * FROM referral_points_account WHERE uid=?', [uid]);
    return ok({ records, assets, points: points || { balance: 0, frozen: 0 } });
  }));

  router.get('/api/momme/referral/activity', wrap(async (req, res) => {
    const a = await activeActivity(db, req.query.activityId ? Number(req.query.activityId) : null);
    if (!a) fail(41001);
    return ok({ ...a, validity_rules: parseJson(a.validity_rules, {}) });
  }));

  router.post('/api/momme/referral/mock/scan', wrap(async (req, res) => {
    if (!cfg.wechat.mockMode) fail(41013, '正式模式下不可使用模拟扫码');
    const { scene = '' } = req.body || {};
    const parsed = parseScene(scene);
    const qr = await db.get('SELECT id FROM referral_qrcode WHERE scene_str=?', [scene]);
    if (qr) await db.run('UPDATE referral_qrcode SET scan_count=scan_count+1 WHERE id=?', [qr.id]);
    await emit(db, 'qr_scan', { scene, ...parsed, source: 'mock' });
    return ok({ scene, ...parsed });
  }));

  return router;
}

module.exports = { createCRouter };
