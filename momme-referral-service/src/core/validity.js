const { now, parseJson } = require('../db');
const { fail } = require('./errors');
const { getRelation } = require('./binding');
const { log } = require('./audit');

async function blacklist(db) {
  const row = await db.get("SELECT value FROM referral_setting WHERE `key`='risk_blacklist'");
  return parseJson(row ? row.value : '[]', []);
}

async function checkRisk(db, cfg, adapters, relation, user, activity) {
  const blocked = await blacklist(db);
  const keys = [String(user.id), user.openid, user.unionid, user.phone].filter(Boolean);
  if (blocked.some(b => keys.includes(String(b)))) return '命中风控黑名单';

  const dup = await adapters.identity.findDuplicate(db, { openid: user.openid, unionid: user.unionid, phone: user.phone, excludeUid: user.id });
  if (dup) {
    const dupRel = await getRelation(db, dup.id);
    if (dupRel && dupRel.id !== relation.id) return '同一微信或手机号已被其他邀请人登记';
  }

  const today = now().slice(0, 10);
  const inviterCount = await db.get(
    `SELECT COUNT(*) AS c FROM referral_relation WHERE inviter_uid=? AND valid_status='VALID' AND substr(valid_at,1,10)=?`,
    [relation.inviter_uid, today]
  );
  const limit = Number(activity.max_invites_per_day || cfg.security.maxInvitesPerDay);
  if (Number(inviterCount.c) >= limit) return '邀请人当日有效邀请已达上限';
  return null;
}

async function evaluate(db, cfg, adapters, inviteeUid) {
  const relation = await getRelation(db, inviteeUid);
  if (!relation) fail(41007, '尚未建立邀请关系');
  if (relation.valid_status !== 'PENDING') return { valid: relation.valid_status === 'VALID', status: relation.valid_status, relation };

  const activity = await db.get('SELECT * FROM referral_activity WHERE id=?', [relation.activity_id]);
  if (!activity) fail(41001);
  const user = await adapters.identity.getUser(db, inviteeUid);
  const rules = parseJson(activity.validity_rules, { phone: true });
  const missing = [];
  if (rules.phone && !user.phone) missing.push('绑定手机号');
  if (rules.childProfile && !user.momme_child_id) missing.push('关联儿童档案');
  if (rules.visit && !await db.get("SELECT id FROM referral_event_log WHERE event='visit.checked_in' AND payload LIKE ?", [`%"uid":${inviteeUid}%`])) {
    missing.push('预约到访');
  }

  const riskReason = await checkRisk(db, cfg, adapters, relation, user, activity);
  if (riskReason) {
    await db.transaction(async () => {
      await db.run("UPDATE referral_relation SET valid_status='INVALID', invalid_reason=?, updated_at=? WHERE id=?", [riskReason, now(), relation.id]);
      await log(db, { action: 'RISK_INVALID', targetType: 'relation', targetId: inviteeUid, reason: riskReason });
    });
    return { valid: false, status: 'INVALID', reason: riskReason, relation: await getRelation(db, inviteeUid) };
  }

  const bindTime = new Date(relation.bind_time.replace(' ', 'T') + 'Z').getTime();
  const validDays = Number(activity.valid_days || 7);
  if (Date.now() - bindTime > validDays * 86400 * 1000) {
    const reason = `超过 ${validDays} 天未完成有效登记`;
    await db.run("UPDATE referral_relation SET valid_status='INVALID', invalid_reason=?, updated_at=? WHERE id=?", [reason, now(), relation.id]);
    return { valid: false, status: 'INVALID', reason, relation: await getRelation(db, inviteeUid) };
  }

  if (missing.length) return { valid: false, status: 'PENDING', missing, relation };

  await db.run("UPDATE referral_relation SET valid_status='VALID', valid_at=?, updated_at=? WHERE id=?", [now(), now(), relation.id]);
  return { valid: true, status: 'VALID', relation: await getRelation(db, inviteeUid) };
}

async function revokeValidity(db, inviteeUid, reason) {
  const rel = await getRelation(db, inviteeUid);
  if (!rel) fail(41007, '邀请关系不存在');
  if (rel.valid_status !== 'VALID') fail(41013, '仅有效邀请可撤销');
  await db.run("UPDATE referral_relation SET valid_status='REVOKED', invalid_reason=?, updated_at=? WHERE id=?", [reason || '后台撤销', now(), rel.id]);
  await log(db, { action: 'VALIDITY_REVOKE', targetType: 'relation', targetId: inviteeUid, reason, before: rel });
  return await getRelation(db, inviteeUid);
}

module.exports = { evaluate, revokeValidity, blacklist, checkRisk };
