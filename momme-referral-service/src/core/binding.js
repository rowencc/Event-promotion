const { fail } = require('./errors');
const { now } = require('../db');
const { log } = require('./audit');

function parseScene(scene) {
  if (!scene) return { activityId: null, inviterUid: null, raw: '' };
  const m = String(scene).match(/act_(\d+)_inv_(\d+)(?:_[A-Za-z0-9]+)?/);
  if (m) return { activityId: Number(m[1]), inviterUid: Number(m[2]), raw: String(scene) };
  return { activityId: null, inviterUid: null, raw: String(scene) };
}

async function getRelation(db, inviteeUid) {
  return await db.get('SELECT * FROM referral_relation WHERE invitee_uid = ?', [inviteeUid]);
}

async function getInviter(db, inviteeUid) {
  const rel = await getRelation(db, inviteeUid);
  if (!rel) return null;
  return await db.get('SELECT * FROM referral_wx_user WHERE id = ?', [rel.inviter_uid]);
}

async function isDescendant(db, ancestorUid, candidateUid, maxDepth = 32) {
  let cur = await getRelation(db, candidateUid);
  const visited = new Set();
  for (let i = 0; i < maxDepth && cur; i++) {
    if (visited.has(cur.invitee_uid)) break;
    visited.add(cur.invitee_uid);
    if (Number(cur.inviter_uid) === Number(ancestorUid)) return true;
    cur = await getRelation(db, cur.inviter_uid);
  }
  return false;
}

async function willCreateLoop(db, inviteeUid, inviterUid, maxDepth = 32) {
  if (Number(inviteeUid) === Number(inviterUid)) return true;
  return await isDescendant(db, inviteeUid, inviterUid, maxDepth);
}

async function getChildUserIdsByLevel(db, uid, level = null, maxDepth = 32) {
  let current = (await db.all('SELECT invitee_uid FROM referral_relation WHERE inviter_uid = ?', [uid])).map(r => r.invitee_uid);
  if (level === 1 || !current.length) return current;
  let next = (await db.all(`SELECT invitee_uid FROM referral_relation WHERE inviter_uid IN (${current.map(() => '?').join(',')})`, current)).map(r => r.invitee_uid);
  if (level === 2) return next;
  const all = [...current, ...next];
  let depth = 2;
  while (level === null && next.length && depth < maxDepth) {
    next = (await db.all(`SELECT invitee_uid FROM referral_relation WHERE inviter_uid IN (${next.map(() => '?').join(',')})`, next)).map(r => r.invitee_uid);
    all.push(...next);
    depth++;
  }
  return all;
}

async function activeActivity(db, activityId = null) {
  const t = now();
  if (activityId) {
    const a = await db.get('SELECT * FROM referral_activity WHERE id=? AND status=1 AND start_time<=? AND end_time>=?', [activityId, t, t]);
    return a;
  }
  return await db.get('SELECT * FROM referral_activity WHERE status=1 AND start_time<=? AND end_time>=? ORDER BY id DESC LIMIT 1', [t, t]);
}

async function bindRelation(db, cfg, adapters, { inviteeUid, inviterUid, activityId, scene }) {
  const activity = await activeActivity(db, activityId);
  if (!activity) fail(41001);

  const invitee = await adapters.identity.getUser(db, inviteeUid);
  const inviter = inviterUid ? await adapters.identity.getUser(db, inviterUid) : null;
  if (!invitee) fail(404, '被邀请人不存在', null, 404);
  if (!inviter || inviter.status !== 1) fail(41005);
  if (Number(inviteeUid) === Number(inviterUid)) fail(41003);
  if (await willCreateLoop(db, inviteeUid, inviterUid, cfg.security.maxBindDepth)) fail(41004);

  const bindMode = activity.bind_mode || cfg.security.defaultBindMode;
  const existing = await getRelation(db, inviteeUid);
  if (existing) {
    if (bindMode !== 'OVERRIDE' || Number(existing.inviter_uid) === Number(inviterUid)) {
      return { bound: false, reason: 'BIND_LOCKED', relation: existing, activity };
    }
    if (bindMode === 'REGISTER_ONLY') {
      const created = new Date(invitee.authorized_at.replace(' ', 'T') + 'Z').getTime();
      if (Date.now() - created > 30000) fail(41002, '仅新用户注册 30 秒内可绑定');
    }
    return await db.transaction(async () => {
      const before = { ...existing };
      await db.run('UPDATE referral_relation SET inviter_uid=?, activity_id=?, scene=?, bind_mode=?, bind_time=?, updated_at=? WHERE invitee_uid=?',
        [inviterUid, activity.id, scene || null, bindMode, now(), now(), inviteeUid]);
      const relation = await getRelation(db, inviteeUid);
      await log(db, { action: 'BIND_OVERRIDE', targetType: 'relation', targetId: inviteeUid, before, after: relation, reason: `模式 ${bindMode} 覆盖绑定` });
      return { bound: true, overridden: true, relation, activity };
    });
  }

  if (bindMode === 'REGISTER_ONLY') {
    const created = new Date(invitee.authorized_at.replace(' ', 'T') + 'Z').getTime();
    if (Date.now() - created > 30000) fail(41002, '仅新用户注册 30 秒内可绑定');
  }

  return await db.transaction(async () => {
    await db.run(
      `INSERT INTO referral_relation (invitee_uid, inviter_uid, activity_id, scene, bind_mode, valid_status, bind_time, created_at, updated_at)
       VALUES (?,?,?,?,?,'PENDING',?,?,?)`,
      [inviteeUid, inviterUid, activity.id, scene || null, bindMode, now(), now(), now()]
    );
    const relation = await getRelation(db, inviteeUid);
    await log(db, { action: 'BIND', targetType: 'relation', targetId: inviteeUid, after: relation });
    return { bound: true, overridden: false, relation, activity };
  });
}

module.exports = { parseScene, getRelation, getInviter, willCreateLoop, getChildUserIdsByLevel, activeActivity, bindRelation };
