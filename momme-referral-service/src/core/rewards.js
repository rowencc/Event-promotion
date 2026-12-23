const crypto = require('node:crypto');
const { now, parseJson, stringifyJson } = require('../db');
const { fail } = require('./errors');
const { log } = require('./audit');

async function validInviteCount(db, activityId, inviterUid) {
  const row = await db.get(
    "SELECT COUNT(*) AS c FROM referral_relation WHERE inviter_uid=? AND activity_id=? AND valid_status='VALID'",
    [inviterUid, activityId]
  );
  return Number(row.c);
}

function makeKey({ activityId, ruleId, inviterUid, inviteeUid, scope }) {
  const raw = [activityId, ruleId, inviterUid, inviteeUid || '', scope || ''].join(':');
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 40);
}

async function getRecord(db, id) {
  return await db.get('SELECT * FROM referral_reward_record WHERE id=?', [id]);
}

async function createOrGetRecord(db, input) {
  const exist = await db.get('SELECT * FROM referral_reward_record WHERE idempotency_key=?', [input.idempotencyKey]);
  if (exist) return { record: exist, duplicate: true };
  const r = await db.run(
    `INSERT INTO referral_reward_record
     (idempotency_key, activity_id, rule_id, inviter_uid, invitee_uid, reward_type, reward_payload, amount_fen, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [input.idempotencyKey, input.activityId, input.ruleId, input.inviterUid, input.inviteeUid || null,
      input.rewardType, stringifyJson(input.rewardPayload), input.amountFen || 0, input.status, now(), now()]
  );
  return { record: await getRecord(db, r.lastInsertRowid), duplicate: false };
}

async function canGrant(db, activity, rule, inviterUid, amountFen, excludeRecordId = 0) {
  if (rule.stock !== null && rule.stock !== undefined && Number(rule.issued_count) >= Number(rule.stock)) {
    return '奖励库存不足';
  }
  if (activity.max_reward_amount_fen !== null && activity.max_reward_amount_fen !== undefined) {
    const sum = await db.get(
      "SELECT COALESCE(SUM(amount_fen),0) AS s FROM referral_reward_record WHERE activity_id=? AND inviter_uid=? AND status IN ('ISSUING','ISSUED') AND id != ?",
      [activity.id, inviterUid, excludeRecordId || 0]
    );
    if (Number(sum.s) + Number(amountFen || 0) > Number(activity.max_reward_amount_fen)) return '单人奖励总额已达上限';
  }
  return null;
}

async function executeIssue(db, cfg, adapters, recordId, operator = null, reviewRemark = null, manualProof = null) {
  const record = await getRecord(db, recordId);
  if (!record) fail(41012);
  if (!['PENDING_REVIEW', 'FAILED'].includes(record.status)) fail(41013, `当前状态 ${record.status} 不允许发放`);
  const activity = await db.get('SELECT * FROM referral_activity WHERE id=?', [record.activity_id]);
  const rule = await db.get('SELECT * FROM referral_reward_rule WHERE id=?', [record.rule_id]);
  const deny = activity && rule ? await canGrant(db, activity, rule, record.inviter_uid, record.amount_fen, record.id) : null;
  if (deny) {
    await db.run("UPDATE referral_reward_record SET status='FAILED', error_msg=?, updated_at=? WHERE id=?", [deny, now(), recordId]);
    fail(41009, deny);
  }

  await db.transaction(async () => {
    await db.run("UPDATE referral_reward_record SET status='ISSUING', updated_at=? WHERE id=?", [now(), recordId]);
  });

  try {
    const result = await adapters.fulfillment.issue(db, await getRecord(db, recordId), cfg);
    const proof = manualProof || result.proof || `ISSUED-${recordId}`;
    await db.transaction(async () => {
      await db.run(
        "UPDATE referral_reward_record SET status='ISSUED', fulfillment_proof=?, issued_at=?, review_by=?, review_time=?, review_remark=?, error_msg=NULL, updated_at=? WHERE id=?",
        [proof, now(), operator ? operator.uid || operator.id || null : null, now(), reviewRemark || null, now(), recordId]
      );
      await db.run('UPDATE referral_reward_rule SET issued_count=issued_count+1, updated_at=? WHERE id=?', [now(), record.rule_id]);
    });
    await log(db, { operatorId: operator ? operator.uid || operator.id : null, operatorName: operator ? operator.username || operator.displayName : 'system',
      action: 'REWARD_ISSUED', targetType: 'reward', targetId: recordId, after: await getRecord(db, recordId), reason: reviewRemark });
    await adapters.notifier.send(db, record.inviter_uid, {
      title: '邀请奖励已到账',
      content: `${rule ? rule.name : '邀请礼遇'}（${record.reward_type}）`,
      remark: '可在「我的奖励」中查看'
    });
    await adapters.events.emit(db, 'reward.issued', { recordId, uid: record.inviter_uid, rewardType: record.reward_type, proof });
    return await getRecord(db, recordId);
  } catch (err) {
    await db.run("UPDATE referral_reward_record SET status='FAILED', error_msg=?, updated_at=? WHERE id=?", [err.message, now(), recordId]);
    await log(db, { action: 'REWARD_FAILED', targetType: 'reward', targetId: recordId, reason: err.message });
    throw err;
  }
}

async function triggerForRelation(db, cfg, adapters, relation) {
  const activity = await db.get('SELECT * FROM referral_activity WHERE id=?', [relation.activity_id]);
  if (!activity) return [];
  const rules = await db.all('SELECT * FROM referral_reward_rule WHERE activity_id=? AND status=1 ORDER BY id', [activity.id]);
  const count = await validInviteCount(db, activity.id, relation.inviter_uid);
  const created = [];

  for (const rule of rules) {
    let hit = false;
    let scope = '';
    let inviteeUid = relation.invitee_uid;
    if (rule.trigger_type === 'PER_VALID_INVITE') { hit = true; scope = `invitee:${relation.invitee_uid}`; }
    else if (rule.trigger_type === 'TIER_CUMULATIVE') { hit = count === Number(rule.threshold); scope = `tier:${rule.threshold}`; }
    else if (rule.trigger_type === 'ONE_TIME') {
      hit = rule.threshold ? count >= Number(rule.threshold) : count >= 1;
      scope = 'once'; inviteeUid = null;
    } else if (rule.trigger_type === 'RANK_REWARD') continue;
    if (!hit) continue;

    const payload = parseJson(rule.reward_payload, {});
    const idempotencyKey = makeKey({ activityId: activity.id, ruleId: rule.id, inviterUid: relation.inviter_uid, inviteeUid, scope });
    const status = 'PENDING_REVIEW';
    const { record, duplicate } = await createOrGetRecord(db, {
      idempotencyKey, activityId: activity.id, ruleId: rule.id, inviterUid: relation.inviter_uid, inviteeUid,
      rewardType: rule.reward_type, rewardPayload: payload, amountFen: Number(rule.amount_fen || 0), status
    });
    if (duplicate) continue;
    created.push(record);
    if (rule.issue_mode === 'AUTO') {
      await executeIssue(db, cfg, adapters, record.id);
    } else {
      await log(db, { action: 'REWARD_PENDING_REVIEW', targetType: 'reward', targetId: record.id, reason: '需后台审核后发放' });
    }
  }
  return created;
}

async function review(db, cfg, adapters, recordId, action, operator, { remark = '', proof = '' } = {}) {
  const record = await getRecord(db, recordId);
  if (!record) fail(41012);
  if (action === 'REJECT') {
    if (record.status !== 'PENDING_REVIEW') fail(41013, '仅待审核记录可驳回');
    await db.run("UPDATE referral_reward_record SET status='REJECTED', review_by=?, review_time=?, review_remark=?, updated_at=? WHERE id=?",
      [operator ? operator.uid || operator.id : null, now(), remark || '后台驳回', now(), recordId]);
    await log(db, { operatorId: operator ? operator.uid || operator.id : null, operatorName: operator ? operator.username || operator.displayName : 'system',
      action: 'REWARD_REJECTED', targetType: 'reward', targetId: recordId, reason: remark });
    return await getRecord(db, recordId);
  }
  if (action === 'APPROVE') return await executeIssue(db, cfg, adapters, recordId, operator, remark || '审核通过', proof || null);
  fail(41013, '未知审核动作');
}

async function revokeRecord(db, cfg, adapters, recordId, operator, reason) {
  const record = await getRecord(db, recordId);
  if (!record) fail(41012);
  if (record.status !== 'ISSUED') fail(41013, '仅已发放记录可冲正');
  await adapters.fulfillment.revoke(db, record, cfg);
  await db.run("UPDATE referral_reward_record SET status='REVOKED', review_remark=?, review_by=?, review_time=?, updated_at=? WHERE id=?",
    [reason || '后台冲正', operator ? operator.uid || operator.id : null, now(), now(), recordId]);
  await db.run('UPDATE referral_reward_rule SET issued_count=MAX(0, issued_count-1), updated_at=? WHERE id=?', [now(), record.rule_id]);
  await log(db, { operatorId: operator ? operator.uid || operator.id : null, operatorName: operator ? operator.username || operator.displayName : 'system',
    action: 'REWARD_REVOKE', targetType: 'reward', targetId: recordId, before: record, reason });
  await adapters.events.emit(db, 'reward.revoked', { recordId, uid: record.inviter_uid, reason });
  return await getRecord(db, recordId);
}

async function settleRankRewards(db, cfg, adapters, activityId, operator) {
  const activity = await db.get('SELECT * FROM referral_activity WHERE id=?', [activityId]);
  if (!activity || !activity.rank_reward_enabled) return [];
  const rules = await db.all("SELECT * FROM referral_reward_rule WHERE activity_id=? AND status=1 AND trigger_type='RANK_REWARD' ORDER BY threshold ASC", [activityId]);
  const rankRows = await db.all(
    "SELECT inviter_uid, COUNT(*) AS cnt FROM referral_relation WHERE activity_id=? AND valid_status='VALID' GROUP BY inviter_uid ORDER BY cnt DESC, MIN(valid_at) ASC",
    [activityId]
  );
  const created = [];
  for (const rule of rules) {
    const target = rankRows[Number(rule.threshold) - 1];
    if (!target) continue;
    const key = makeKey({ activityId, ruleId: rule.id, inviterUid: target.inviter_uid, scope: `rank:${rule.threshold}` });
    const { record, duplicate } = await createOrGetRecord(db, {
      idempotencyKey: key, activityId, ruleId: rule.id, inviterUid: target.inviter_uid, inviteeUid: null,
      rewardType: rule.reward_type, rewardPayload: parseJson(rule.reward_payload, {}), amountFen: Number(rule.amount_fen || 0), status: 'PENDING_REVIEW'
    });
    if (!duplicate) created.push(record);
  }
  for (const rec of created) {
    const rule = await db.get('SELECT issue_mode FROM referral_reward_rule WHERE id=?', [rec.rule_id]);
    if (rule && rule.issue_mode === 'AUTO') await executeIssue(db, cfg, adapters, rec.id, operator);
  }
  return created;
}

module.exports = { validInviteCount, makeKey, getRecord, executeIssue, triggerForRelation, review, revokeRecord, settleRankRewards };
