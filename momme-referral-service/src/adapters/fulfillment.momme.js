const standalone = require('./fulfillment.standalone');
const { fetchMomme } = require('./identity.momme');
const { parseJson, now } = require('../db');
const { emit } = require('../core/audit');

// 整合模式：优惠券/课时改由 momme 现有服务发放；积分暂保留本地账；现金/实物/自定义走审核与履约登记。
async function issue(db, record, cfg) {
  const payload = parseJson(record.reward_payload, {});
  const token = cfg.momme.adminToken;
  if (!token) { const e = new Error('缺少 momme 服务间访问凭据'); e.code = 41014; throw e; }

  if (record.reward_type === 'COUPON') {
    const resp = await fetchMomme(cfg.momme.apiBase, token, cfg.momme.couponIssuePath.replace(':id', payload.couponId || ''), cfg.momme.timeoutMs, 'POST', {
      userId: record.inviter_uid, couponId: payload.couponId, count: payload.count || 1, source: 'referral', idempotencyKey: record.idempotency_key
    });
    if (!resp || resp.code !== 0) {
      const e = new Error(`momme 发券失败: ${resp && resp.msg ? resp.msg : '无响应'}`); e.code = 41011; throw e;
    }
    await emit(db, 'coupon.issued.momme', { recordId: record.id, resp });
    return { proof: JSON.stringify(resp.data || {}), detail: resp.data || {} };
  }
  if (record.reward_type === 'LESSON') {
    const resp = await fetchMomme(cfg.momme.apiBase, token, cfg.momme.lessonIssuePath.replace(':id', payload.childId || ''), cfg.momme.timeoutMs, 'POST', {
      childId: payload.childId, lessons: payload.lessons || 1, source: 'referral', idempotencyKey: record.idempotency_key, remark: payload.title || '邀请奖励课时'
    });
    if (!resp || resp.code !== 0) {
      const e = new Error(`momme 课时发放失败: ${resp && resp.msg ? resp.msg : '无响应'}`); e.code = 41011; throw e;
    }
    await emit(db, 'lesson.issued.momme', { recordId: record.id, resp });
    return { proof: JSON.stringify(resp.data || {}), detail: resp.data || {} };
  }
  return standalone.issue(db, record, cfg);
}

async function revoke(db, record, cfg) {
  if (['COUPON', 'LESSON'].includes(record.reward_type) && cfg.momme.webhookUrl) {
    const isAbsolute = /^https?:\/\//.test(cfg.momme.webhookUrl);
    const path = isAbsolute ? cfg.momme.webhookUrl : '/v1/admin/referral/revoke-external';
    const resp = await fetchMomme(cfg.momme.apiBase, cfg.momme.adminToken, path, cfg.momme.timeoutMs, 'POST', {
      recordId: record.id, rewardType: record.reward_type, idempotencyKey: `revoke-${record.id}`
    }, isAbsolute);
    await emit(db, 'reward.revoke.external', { recordId: record.id, resp });
  }
  return standalone.revoke(db, record, cfg);
}

module.exports = { issue, revoke };
