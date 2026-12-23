const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const { wrap, ok, fail, AppError } = require('../core/errors');
const { DEFAULT_CONFIG, normalizePosterConfig, parsePosterConfig, imageSize } = require('../core/poster-config');
const { buildPoster, computeLayout } = require('../core/poster');
const { createQrcode } = require('../core/wechat');
const { willCreateLoop, activeActivity } = require('../core/binding');
const { review, revokeRecord, settleRankRewards, getRecord } = require('../core/rewards');
const { revokeValidity } = require('../core/validity');
const { overview, trend, rank, maskPhone } = require('../core/stats');
const { log, emit } = require('../core/audit');
const { now, parseJson, stringifyJson } = require('../db');

const REWARD_TYPES = ['COUPON', 'LESSON', 'POINTS', 'CASH', 'PHYSICAL', 'CUSTOM'];
const TRIGGER_TYPES = ['PER_VALID_INVITE', 'TIER_CUMULATIVE', 'ONE_TIME', 'RANK_REWARD'];
const ISSUE_MODES = ['AUTO', 'MANUAL', 'HYBRID'];
const BIND_MODES = ['FIRST_BIND', 'REGISTER_ONLY', 'OVERRIDE'];

function pager(query) {
  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit || 20)));
  return { page, limit, offset: (page - 1) * limit };
}

function createAdminRouter({ db, cfg, adapters, auth }) {
  const router = express.Router();
  const staticRoot = fs.existsSync(path.resolve(cfg.root, 'public/assets/poster-base.jpg'))
    ? path.resolve(cfg.root, 'public')
    : path.resolve(cfg.root, '..');
  const upload = multer({
    storage: multer.diskStorage({
      destination(req, file, cb) {
        const dir = path.join(staticRoot, 'uploads', 'activity');
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      },
      filename(req, file, cb) {
        const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[file.mimetype] || '.jpg';
        cb(null, `poster-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
      }
    }),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter(req, file, cb) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) return cb(new Error('仅支持 JPG / PNG / WebP 图片'));
      cb(null, true);
    }
  });

  router.post('/api/v1/admin/referral/login', wrap(async (req, res) => {
    if (cfg.mode === 'momme') fail(41013, '整合模式下请使用 momme 后台登录 token');
    const { username, password } = req.body || {};
    const result = await adapters.auth.adminLogin(db, cfg, username, password);
    if (!result) fail(-1, '账号或密码错误');
    return ok(result);
  }));

  router.use('/api/v1/admin/referral', auth.requireAdmin);
  router.get('/api/v1/admin/referral/me', wrap(async (req, res) => ok(req.admin)));

  // 活动管理
  router.get('/api/v1/admin/referral/activities', auth.requirePerm('referral:activity:list'), wrap(async (req, res) => {
    const { page, limit, offset } = pager(req.query);
    const conds = []; const params = [];
    if (req.query.status !== undefined && req.query.status !== '') { conds.push('status=?'); params.push(Number(req.query.status)); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const total = (await db.get(`SELECT COUNT(*) AS c FROM referral_activity ${where}`, params)).c;
    const list = await db.all(`SELECT * FROM referral_activity ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
    return ok({ list: list.map(a => ({ ...a, validity_rules: parseJson(a.validity_rules, {}), poster_config: parsePosterConfig(a.poster_config) })), total });
  }));

  // 活动分享图上传（JPG/PNG/WebP，≤5MB）
  router.post('/api/v1/admin/referral/activities/poster-upload',
    auth.requirePerm('referral:activity:edit'),
    (req, res, next) => upload.single('file')(req, res, err => err ? next(new AppError(400, err.message || '图片上传失败')) : next()),
    wrap(async (req, res) => {
      if (!req.file) fail(400, '请选择要上传的活动图片');
      const rel = '/uploads/activity/' + req.file.filename;
      const dim = imageSize(req.file.path);
      await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'ACTIVITY_POSTER_UPLOAD', targetType: 'activity', after: { url: rel, size: req.file.size, dim } });
      return ok({ url: rel, width: dim ? dim.width : null, height: dim ? dim.height : null, size: req.file.size });
    })
  );

  // 编辑弹窗实时预览（使用未保存的配置，所见即所得）
  router.post('/api/v1/admin/referral/activities/poster-preview',
    auth.requirePerm('referral:activity:edit'),
    wrap(async (req, res) => {
      const b = req.body || {};
      const QRCode = require('qrcode');
      const previewLink = `${cfg.publicBaseUrl}/c.html?scene=preview_demo`;
      const layout = computeLayout(normalizePosterConfig(b.poster_config), (b.width && Number(b.width)) || DEFAULT_CONFIG.width, (b.height && Number(b.height)) || DEFAULT_CONFIG.height);
      const qrSvg = await QRCode.toString(previewLink, { type: 'svg', margin: 2, width: layout.qr.size, color: { dark: '#2C3A47', light: '#FFFFFF' } });
      const built = buildPoster({ activity: { poster_config: b.poster_config }, user: { nickname: b.nickname || '安安妈妈' }, qrSvg, root: cfg.root });
      return ok({ posterSvg: built.svg, width: built.width, height: built.height, layout: built.layout, image: built.image });
    })
  );

  router.post('/api/v1/admin/referral/activities', auth.requirePerm('referral:activity:edit'), wrap(async (req, res) => {
    const b = req.body || {};
    if (!b.name || !b.start_time || !b.end_time) fail(400, '活动名称与起止时间必填');
    if (b.start_time >= b.end_time) fail(400, '结束时间必须晚于开始时间');
    const bindMode = b.bind_mode || cfg.security.defaultBindMode;
    if (!BIND_MODES.includes(bindMode)) fail(400, '绑定模式不合法');
    const posterConfig = b.poster_config ? normalizePosterConfig(b.poster_config) : null;
    const r = await db.run(
      `INSERT INTO referral_activity
       (name, start_time, end_time, status, bind_mode, validity_rules, valid_days, max_invites_per_day, max_reward_amount_fen, rank_reward_enabled, rules_text, poster_config, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [b.name, b.start_time, b.end_time, Number(b.status ?? 0), bindMode,
        stringifyJson(b.validity_rules || { phone: true }), Number(b.valid_days ?? 7),
        Number(b.max_invites_per_day ?? cfg.security.maxInvitesPerDay), b.max_reward_amount_fen ?? null,
        b.rank_reward_enabled ? 1 : 0, b.rules_text || null, stringifyJson(posterConfig),
        req.admin.uid || null, now(), now()]
    );
    await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'ACTIVITY_CREATE', targetType: 'activity', targetId: r.lastInsertRowid, after: b });
    return ok({ id: r.lastInsertRowid });
  }));

  router.put('/api/v1/admin/referral/activities/:id', auth.requirePerm('referral:activity:edit'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const before = await db.get('SELECT * FROM referral_activity WHERE id=?', [id]);
    if (!before) fail(41001);
    const b = req.body || {};
    const posterConfig = b.poster_config !== undefined
      ? (b.poster_config ? stringifyJson(normalizePosterConfig(b.poster_config)) : null)
      : stringifyJson(parsePosterConfig(before.poster_config));
    await db.run(
      `UPDATE referral_activity SET name=?, start_time=?, end_time=?, status=?, bind_mode=?, validity_rules=?, valid_days=?, max_invites_per_day=?, max_reward_amount_fen=?, rank_reward_enabled=?, rules_text=?, poster_config=?, updated_at=? WHERE id=?`,
      [b.name ?? before.name, b.start_time ?? before.start_time, b.end_time ?? before.end_time,
        b.status !== undefined ? Number(b.status) : before.status, b.bind_mode ?? before.bind_mode,
        stringifyJson(b.validity_rules || before.validity_rules || { phone: true }),
        b.valid_days ?? before.valid_days, b.max_invites_per_day ?? before.max_invites_per_day,
        b.max_reward_amount_fen !== undefined ? b.max_reward_amount_fen : before.max_reward_amount_fen,
        b.rank_reward_enabled !== undefined ? (b.rank_reward_enabled ? 1 : 0) : before.rank_reward_enabled,
        b.rules_text ?? before.rules_text, posterConfig, now(), id]
    );
    await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'ACTIVITY_UPDATE', targetType: 'activity', targetId: id, before, after: req.body });
    const updated = await db.get('SELECT * FROM referral_activity WHERE id=?', [id]);
    return ok({ ...updated, poster_config: parsePosterConfig(updated.poster_config) });
  }));

  router.post('/api/v1/admin/referral/activities/:id/status', auth.requirePerm('referral:activity:edit'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const status = Number(req.body.status);
    if (![0, 1, 2, 3].includes(status)) fail(400, '活动状态不合法');
    await db.run('UPDATE referral_activity SET status=?, updated_at=? WHERE id=?', [status, now(), id]);
    await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'ACTIVITY_STATUS', targetType: 'activity', targetId: id, after: { status } });
    return ok({ id, status });
  }));

  router.post('/api/v1/admin/referral/activities/:id/settle-rank', auth.requirePerm('referral:reward:review'), wrap(async (req, res) => {
    const records = await settleRankRewards(db, cfg, adapters, Number(req.params.id), req.admin);
    return ok({ created: records.length, records });
  }));

  // 奖励规则
  router.get('/api/v1/admin/referral/rules', auth.requirePerm('referral:rule:list'), wrap(async (req, res) => {
    const where = req.query.activityId ? 'WHERE activity_id=?' : '';
    const params = req.query.activityId ? [Number(req.query.activityId)] : [];
    const rows = await db.all(`SELECT * FROM referral_reward_rule ${where} ORDER BY id DESC`, params);
    const list = rows.map(r => ({ ...r, reward_payload: parseJson(r.reward_payload, {}), custom_schema: parseJson(r.custom_schema, null) }));
    return ok({ list, total: list.length });
  }));

  function validateRule(b) {
    if (!b.name || !b.activity_id) fail(400, '规则名称与所属活动必填');
    if (!REWARD_TYPES.includes(b.reward_type)) fail(400, '奖励类型不合法');
    if (!TRIGGER_TYPES.includes(b.trigger_type)) fail(400, '触发方式不合法');
    if (!ISSUE_MODES.includes(b.issue_mode || 'AUTO')) fail(400, '发放方式不合法');
    if (!b.reward_payload || typeof b.reward_payload !== 'object') fail(400, '奖励配置必填');
    if (b.reward_type === 'CUSTOM' && !b.reward_payload.title && !b.reward_payload.customLabel) fail(400, '自定义奖励需填写名称');
  }

  router.post('/api/v1/admin/referral/rules', auth.requirePerm('referral:rule:edit'), wrap(async (req, res) => {
    const b = req.body || {};
    validateRule(b);
    const r = await db.run(
      `INSERT INTO referral_reward_rule
       (activity_id, name, trigger_type, threshold, reward_type, reward_payload, custom_schema, issue_mode, amount_fen, stock, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [Number(b.activity_id), b.name, b.trigger_type, b.threshold ?? null, b.reward_type,
        stringifyJson(b.reward_payload), stringifyJson(b.custom_schema || null), b.issue_mode || 'AUTO',
        Number(b.amount_fen || 0), b.stock ?? null, b.status !== undefined ? Number(b.status) : 1, now(), now()]
    );
    await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'RULE_CREATE', targetType: 'rule', targetId: r.lastInsertRowid, after: b });
    return ok({ id: r.lastInsertRowid });
  }));

  router.put('/api/v1/admin/referral/rules/:id', auth.requirePerm('referral:rule:edit'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const before = await db.get('SELECT * FROM referral_reward_rule WHERE id=?', [id]);
    if (!before) fail(400, '规则不存在');
    const b = req.body || {};
    await db.run(
      `UPDATE referral_reward_rule SET name=?, trigger_type=?, threshold=?, reward_type=?, reward_payload=?, custom_schema=?, issue_mode=?, amount_fen=?, stock=?, status=?, updated_at=? WHERE id=?`,
      [b.name ?? before.name, b.trigger_type ?? before.trigger_type, b.threshold !== undefined ? b.threshold : before.threshold,
        b.reward_type ?? before.reward_type, b.reward_payload ? stringifyJson(b.reward_payload) : before.reward_payload,
        b.custom_schema !== undefined ? stringifyJson(b.custom_schema) : before.custom_schema,
        b.issue_mode ?? before.issue_mode, b.amount_fen !== undefined ? Number(b.amount_fen) : before.amount_fen,
        b.stock !== undefined ? b.stock : before.stock, b.status !== undefined ? Number(b.status) : before.status, now(), id]
    );
    await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'RULE_UPDATE', targetType: 'rule', targetId: id, before, after: b });
    return ok(await db.get('SELECT * FROM referral_reward_rule WHERE id=?', [id]));
  }));

  // 渠道二维码
  router.get('/api/v1/admin/referral/qrcodes', auth.requirePerm('referral:qrcode:list'), wrap(async (req, res) => {
    const { page, limit, offset } = pager(req.query);
    const conds = []; const params = [];
    if (req.query.activityId) { conds.push('q.activity_id=?'); params.push(Number(req.query.activityId)); }
    if (req.query.inviterUid) { conds.push('q.inviter_uid=?'); params.push(Number(req.query.inviterUid)); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const total = (await db.get(`SELECT COUNT(*) AS c FROM referral_qrcode q ${where}`, params)).c;
    const list = await db.all(`SELECT q.*, u.nickname FROM referral_qrcode q LEFT JOIN referral_wx_user u ON u.id=q.inviter_uid
      ${where} ORDER BY q.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
    return ok({ list, total });
  }));

  router.post('/api/v1/admin/referral/qrcodes/batch', auth.requirePerm('referral:qrcode:edit'), wrap(async (req, res) => {
    const activity = await activeActivity(db, req.body.activityId ? Number(req.body.activityId) : null);
    if (!activity) fail(41001);
    const uids = Array.isArray(req.body.uids) ? req.body.uids.map(Number).filter(Boolean) : [];
    if (!uids.length) fail(400, '请提供邀请人列表 uids');
    const created = [];
    for (const uid of uids.slice(0, 100)) {
      const suffix = crypto.createHash('md5').update(`${activity.id}:${uid}`).digest('hex').slice(0, 6);
      const scene = `act_${activity.id}_inv_${uid}_${suffix}`;
      let qr = await db.get('SELECT * FROM referral_qrcode WHERE scene_str=?', [scene]);
      if (!qr) {
        const wx = await createQrcode(cfg, scene, null);
        await db.run(`INSERT INTO referral_qrcode (activity_id, inviter_uid, scene_str, wx_ticket, qrcode_url, status, created_at) VALUES (?,?,?,?,?,1,?)`,
          [activity.id, uid, scene, wx.ticket, wx.url, now()]);
        qr = await db.get('SELECT * FROM referral_qrcode WHERE scene_str=?', [scene]);
      }
      created.push(qr);
    }
    return ok({ created: created.length, list: created });
  }));

  router.post('/api/v1/admin/referral/qrcodes/:id/disable', auth.requirePerm('referral:qrcode:edit'), wrap(async (req, res) => {
    await db.run('UPDATE referral_qrcode SET status=0 WHERE id=?', [Number(req.params.id)]);
    return ok({ id: Number(req.params.id), status: 0 });
  }));

  // 邀请关系
  router.get('/api/v1/admin/referral/relations', auth.requirePerm('referral:relation:list'), wrap(async (req, res) => {
    const { page, limit, offset } = pager(req.query);
    const conds = []; const params = [];
    for (const [q, col] of [['activityId', 'r.activity_id'], ['inviterUid', 'r.inviter_uid'], ['inviteeUid', 'r.invitee_uid'], ['validStatus', 'r.valid_status']]) {
      if (req.query[q]) { conds.push(`${col}=?`); params.push(Number.isNaN(Number(req.query[q])) ? req.query[q] : Number(req.query[q])); }
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const total = (await db.get(`SELECT COUNT(*) AS c FROM referral_relation r ${where}`, params)).c;
    const list = (await db.all(
      `SELECT r.*, ui.nickname AS invitee_nickname, ui.phone AS invitee_phone,
        inv.nickname AS inviter_nickname, inv.phone AS inviter_phone
       FROM referral_relation r
       LEFT JOIN referral_wx_user ui ON ui.id=r.invitee_uid
       LEFT JOIN referral_wx_user inv ON inv.id=r.inviter_uid
       ${where} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]
    )).map(r => ({ ...r, invitee_phone: maskPhone(r.invitee_phone), inviter_phone: maskPhone(r.inviter_phone) }));
    return ok({ list, total });
  }));

  router.put('/api/v1/admin/referral/relations/:id/bind', auth.requirePerm('referral:relation:adjust'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const before = await db.get('SELECT * FROM referral_relation WHERE id=?', [id]);
    if (!before) fail(400, '邀请关系不存在');
    const newInviter = Number(req.body.inviter_uid);
    const reason = req.body.reason;
    if (!reason || String(reason).trim().length < 2) fail(400, '人工修正上级必须填写原因');
    if (!newInviter || !await adapters.identity.getUser(db, newInviter)) fail(41005);
    if (await willCreateLoop(db, before.invitee_uid, newInviter, cfg.security.maxBindDepth)) {
      fail(Number(before.invitee_uid) === newInviter ? 41003 : 41004);
    }
    await db.run('UPDATE referral_relation SET inviter_uid=?, bind_time=?, updated_at=? WHERE id=?', [newInviter, now(), now(), id]);
    const after = await db.get('SELECT * FROM referral_relation WHERE id=?', [id]);
    await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'BIND_OVERRIDE',
      targetType: 'relation', targetId: before.invitee_uid, before, after, reason });
    return ok(after);
  }));

  router.post('/api/v1/admin/referral/relations/:id/revoke', auth.requirePerm('referral:relation:adjust'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const rel = await db.get('SELECT * FROM referral_relation WHERE id=?', [id]);
    if (!rel) fail(400, '邀请关系不存在');
    const reason = req.body.reason || '后台判定无效邀请';
    await revokeValidity(db, rel.invitee_uid, reason);
    const recs = await db.all("SELECT id FROM referral_reward_record WHERE invitee_uid=? AND status='ISSUED'", [rel.invitee_uid]);
    const revoked = [];
    for (const r of recs) revoked.push(await revokeRecord(db, cfg, adapters, r.id, req.admin, reason));
    return ok({ relation: await db.get('SELECT * FROM referral_relation WHERE id=?', [id]), revokedRecords: revoked.length });
  }));

  // 统计与导出
  router.get('/api/v1/admin/referral/stats/overview', auth.requirePerm('referral:stats:list'), wrap(async (req, res) => ok(await overview(db, req.query))));
  router.get('/api/v1/admin/referral/stats/trend', auth.requirePerm('referral:stats:list'), wrap(async (req, res) => ok({ list: await trend(db, req.query) })));
  router.get('/api/v1/admin/referral/stats/rank', auth.requirePerm('referral:stats:list'), wrap(async (req, res) => ok(await rank(db, req.query))));

  router.get('/api/v1/admin/referral/stats/export', auth.requirePerm('referral:stats:export'), wrap(async (req, res) => {
    const rows = await db.all(
      `SELECT r.inviter_uid, u.nickname, u.phone,
        SUM(CASE WHEN r.valid_status='VALID' THEN 1 ELSE 0 END) AS valid_count,
        SUM(CASE WHEN r.valid_status='PENDING' THEN 1 ELSE 0 END) AS pending_count
       FROM referral_relation r LEFT JOIN referral_wx_user u ON u.id=r.inviter_uid
       GROUP BY r.inviter_uid ORDER BY valid_count DESC`
    );
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = ['邀请人ID,昵称,手机号,有效邀请数,待生效数,已发奖励数,奖励成本(元)'];
    for (const r of rows) {
      const rr = await db.get("SELECT COUNT(*) AS c, COALESCE(SUM(amount_fen),0) AS cost FROM referral_reward_record WHERE inviter_uid=? AND status='ISSUED'", [r.inviter_uid]);
      lines.push([r.inviter_uid, r.nickname, r.phone, r.valid_count, r.pending_count, rr.c, (rr.cost / 100).toFixed(2)].map(esc).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="referral-stats.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  }));

  // 奖励审核与发放
  router.get('/api/v1/admin/referral/rewards', auth.requirePerm('referral:reward:list'), wrap(async (req, res) => {
    const { page, limit, offset } = pager(req.query);
    const conds = []; const params = [];
    if (req.query.status) { conds.push('rr.status=?'); params.push(req.query.status); }
    if (req.query.activityId) { conds.push('rr.activity_id=?'); params.push(Number(req.query.activityId)); }
    if (req.query.inviterUid) { conds.push('rr.inviter_uid=?'); params.push(Number(req.query.inviterUid)); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const total = (await db.get(`SELECT COUNT(*) AS c FROM referral_reward_record rr ${where}`, params)).c;
    const list = (await db.all(`SELECT rr.*, ru.nickname AS inviter_nickname, rule.name AS rule_name
      FROM referral_reward_record rr
      LEFT JOIN referral_wx_user ru ON ru.id=rr.inviter_uid
      LEFT JOIN referral_reward_rule rule ON rule.id=rr.rule_id
      ${where} ORDER BY rr.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]))
      .map(r => ({ ...r, reward_payload: parseJson(r.reward_payload, {}) }));
    return ok({ list, total });
  }));

  router.post('/api/v1/admin/referral/rewards/:id/approve', auth.requirePerm('referral:reward:review'), wrap(async (req, res) => {
    return ok(await review(db, cfg, adapters, Number(req.params.id), 'APPROVE', req.admin, req.body || {}));
  }));
  router.post('/api/v1/admin/referral/rewards/:id/reject', auth.requirePerm('referral:reward:review'), wrap(async (req, res) => {
    return ok(await review(db, cfg, adapters, Number(req.params.id), 'REJECT', req.admin, req.body || {}));
  }));
  router.post('/api/v1/admin/referral/rewards/batch-approve', auth.requirePerm('referral:reward:review'), wrap(async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number) : [];
    const results = [];
    for (const id of ids.slice(0, 50)) {
      try { results.push({ id, status: 'ok', record: await review(db, cfg, adapters, id, 'APPROVE', req.admin, req.body || {}) }); }
      catch (err) { results.push({ id, status: 'error', msg: err.message }); }
    }
    return ok({ results });
  }));
  router.post('/api/v1/admin/referral/rewards/:id/revoke', auth.requirePerm('referral:reward:revoke'), wrap(async (req, res) => {
    return ok(await revokeRecord(db, cfg, adapters, Number(req.params.id), req.admin, (req.body || {}).reason));
  }));

  // 微信与系统配置
  router.get('/api/v1/admin/referral/wechat/config', auth.requirePerm('referral:config:edit'), wrap(async (req, res) => {
    const row = await db.get("SELECT value FROM referral_setting WHERE `key`='wechat_config'");
    const saved = parseJson(row ? row.value : '{}', {});
    return ok({
      mode: cfg.mode, mockMode: cfg.wechat.mockMode,
      ...cfg.wechat,
      ...saved,
      appSecret: saved.appSecret ? `****${String(saved.appSecret).slice(-4)}` : '',
      callbackUrl: `${cfg.publicBaseUrl}/api/momme/wechat/callback`,
      oauthCallbackUrl: `${cfg.publicBaseUrl}/api/momme/referral/oauth/callback`
    });
  }));
  router.put('/api/v1/admin/referral/wechat/config', auth.requirePerm('referral:config:edit'), wrap(async (req, res) => {
    const b = req.body || {};
    const clean = {};
    for (const k of ['appId', 'appSecret', 'token', 'encodingAESKey', 'templateId', 'oauthRedirectUri']) {
      if (b[k] !== undefined && !String(b[k]).startsWith('****')) clean[k] = b[k];
    }
    const row = await db.get("SELECT value FROM referral_setting WHERE `key`='wechat_config'");
    const merged = { ...parseJson(row ? row.value : '{}', {}), ...clean };
    const upd = await db.run('UPDATE referral_setting SET value=?, updated_at=? WHERE `key`=?', [stringifyJson(merged), now(), 'wechat_config']);
    if (!upd.changes) await db.run('INSERT INTO referral_setting (`key`, value, updated_at) VALUES (?,?,?)', ['wechat_config', stringifyJson(merged), now()]);
    await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'WECHAT_CONFIG_UPDATE', targetType: 'setting', targetId: 'wechat_config', reason: '更新微信配置' });
    return ok({ saved: true, note: cfg.wechat.mockMode ? '当前为演示模式；重启服务并配置 appId/appSecret 后进入正式模式' : '配置已保存，重启生效' });
  }));

  // 风控、日志、台账
  router.get('/api/v1/admin/referral/risk/list', auth.requirePerm('referral:risk:edit'), wrap(async (req, res) => ok({ list: await require('../core/validity').blacklist(db) })));
  router.post('/api/v1/admin/referral/risk/list', auth.requirePerm('referral:risk:edit'), wrap(async (req, res) => {
    const action = req.body.action;
    const value = String(req.body.value || '').trim();
    if (!value) fail(400, '请填写黑名单值');
    const current = await require('../core/validity').blacklist(db);
    const next = action === 'remove' ? current.filter(x => x !== value) : [...new Set([...current, value])];
    const upd2 = await db.run('UPDATE referral_setting SET value=?, updated_at=? WHERE `key`=?', [stringifyJson(next), now(), 'risk_blacklist']);
    if (!upd2.changes) await db.run('INSERT INTO referral_setting (`key`, value, updated_at) VALUES (?,?,?)', ['risk_blacklist', stringifyJson(next), now()]);
    await log(db, { operatorId: req.admin.uid, operatorName: req.admin.username, action: 'RISK_LIST_UPDATE', targetType: 'setting', targetId: 'risk_blacklist', before: current, after: next });
    return ok({ list: next });
  }));

  router.get('/api/v1/admin/referral/audit-logs', auth.requirePerm('referral:audit:list'), wrap(async (req, res) => {
    const { page, limit, offset } = pager(req.query);
    const total = (await db.get('SELECT COUNT(*) AS c FROM referral_audit_log')).c;
    const list = await db.all('SELECT * FROM referral_audit_log ORDER BY id DESC LIMIT ? OFFSET ?', [limit, offset]);
    return ok({ list, total });
  }));

  router.get('/api/v1/admin/referral/events', auth.requirePerm('referral:audit:list'), wrap(async (req, res) => {
    const { page, limit, offset } = pager(req.query);
    const total = (await db.get('SELECT COUNT(*) AS c FROM referral_event_log')).c;
    const rows = await db.all('SELECT * FROM referral_event_log ORDER BY id DESC LIMIT ? OFFSET ?', [limit, offset]);
    const list = rows.map(e => ({ ...e, payload: parseJson(e.payload, {}) }));
    return ok({ list, total });
  }));

  router.get('/api/v1/admin/referral/assets', auth.requirePerm('referral:reward:list'), wrap(async (req, res) => {
    const { page, limit, offset } = pager(req.query);
    const total = (await db.get('SELECT COUNT(*) AS c FROM referral_wx_asset')).c;
    const list = await db.all('SELECT * FROM referral_wx_asset ORDER BY id DESC LIMIT ? OFFSET ?', [limit, offset]);
    return ok({ list, total });
  }));

  router.get('/api/v1/admin/referral/points-logs', auth.requirePerm('referral:reward:list'), wrap(async (req, res) => {
    const { page, limit, offset } = pager(req.query);
    const total = (await db.get('SELECT COUNT(*) AS c FROM referral_points_log')).c;
    const list = await db.all('SELECT * FROM referral_points_log ORDER BY id DESC LIMIT ? OFFSET ?', [limit, offset]);
    return ok({ list, total });
  }));

  return router;
}

module.exports = { createAdminRouter };
