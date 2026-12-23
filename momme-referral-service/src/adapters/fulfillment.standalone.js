const crypto = require('node:crypto');
const { now, parseJson } = require('../db');
const { emit } = require('../core/audit');

function assetCode(prefix) {
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

async function adjustPoints(db, uid, delta, bizType, bizId, remark) {
  const ins = await db.run('INSERT INTO referral_points_account (uid, balance, frozen, updated_at) VALUES (?,0,0,?)', [uid, now()]).catch(() => ({ changes: 0 }));
  if (!ins.changes && !(await db.get('SELECT uid FROM referral_points_account WHERE uid=?', [uid]))) throw new Error('积分账户初始化失败');
  const acc = await db.get('SELECT * FROM referral_points_account WHERE uid = ?', [uid]);
  const balance = Number(acc.balance) + delta;
  if (balance < 0) { const e = new Error('积分不足，无法冲正'); e.code = 41013; throw e; }
  await db.run('UPDATE referral_points_account SET balance=?, updated_at=? WHERE uid=?', [balance, now(), uid]);
  await db.run(
    `INSERT INTO referral_points_log (uid, delta, balance_after, biz_type, biz_id, remark, created_at)
     VALUES (?,?,?,?,?,?,?)`, [uid, delta, balance, bizType, String(bizId), remark || null, now()]
  );
  return balance;
}

async function issue(db, record) {
  const payload = parseJson(record.reward_payload, {});
  switch (record.reward_type) {
    case 'COUPON': {
      const code = assetCode('CPN');
      await db.run(
        `INSERT INTO referral_wx_asset (uid, asset_type, title, code, amount, expire_at, status, source_record_id, created_at)
         VALUES (?,'COUPON',?,?,?,?, 'ACTIVE', ?,?)`,
        [record.inviter_uid, payload.title || '托育课程礼券', code, payload.amount || 1, payload.expireAt || null, record.id, now()]
      );
      await emit(db, 'coupon.issued', { recordId: record.id, uid: record.inviter_uid, code, payload });
      return { proof: code, detail: { code } };
    }
    case 'LESSON': {
      const code = assetCode('LSS');
      await db.run(
        `INSERT INTO referral_wx_asset (uid, asset_type, title, code, amount, expire_at, status, source_record_id, created_at)
         VALUES (?,'LESSON',?,?,?,?,'ACTIVE',?,?)`,
        [record.inviter_uid, payload.title || '特色体验课时', code, payload.lessons || 1, payload.expireAt || null, record.id, now()]
      );
      await emit(db, 'lesson.issued', { recordId: record.id, uid: record.inviter_uid, lessons: payload.lessons || 1 });
      return { proof: code, detail: { lessons: payload.lessons || 1, code } };
    }
    case 'POINTS': {
      const pts = Number(payload.points || 0);
      const balance = await adjustPoints(db, record.inviter_uid, pts, 'REFERRAL_REWARD', record.id, payload.title || '邀请成长积分');
      await emit(db, 'points.issued', { recordId: record.id, uid: record.inviter_uid, points: pts, balance });
      return { proof: `PTS+${pts}`, detail: { points: pts, balance } };
    }
    case 'CASH': {
      const proof = `CASH-PENDING-${record.id}`;
      await emit(db, 'cash.pending_fulfillment', { recordId: record.id, uid: record.inviter_uid, amountFen: payload.amountFen || 0 });
      return { proof, detail: { amountFen: payload.amountFen || 0, note: '待财务线下转账并登记凭证' } };
    }
    case 'PHYSICAL': {
      const proof = `GIFT-PENDING-${record.id}`;
      await emit(db, 'physical.pending_fulfillment', { recordId: record.id, uid: record.inviter_uid, gift: payload.title || '实物礼盒' });
      return { proof, detail: { gift: payload.title || '实物礼盒', note: '待园区确认收货并发货/到园领取' } };
    }
    case 'CUSTOM': {
      const code = assetCode('CST');
      await db.run(
        `INSERT INTO referral_wx_asset (uid, asset_type, title, code, amount, expire_at, status, source_record_id, created_at)
         VALUES (?,'CUSTOM',?,?,?,?,'ACTIVE',?,?)`,
        [record.inviter_uid, payload.title || payload.customLabel || '园区专属礼遇', code, 1, payload.expireAt || null, record.id, now()]
      );
      await emit(db, 'custom.issued', { recordId: record.id, uid: record.inviter_uid, code, payload });
      return { proof: code, detail: { code, fulfillment: payload.fulfillment || null } };
    }
    default: { const e = new Error('未知奖励类型'); e.code = 41013; throw e; }
  }
}

async function revoke(db, record) {
  const payload = parseJson(record.reward_payload, {});
  if (record.reward_type === 'POINTS') {
    await adjustPoints(db, record.inviter_uid, -Number(payload.points || 0), 'REVOKE', record.id, '邀请撤销冲正');
  } else if (['COUPON', 'LESSON', 'CUSTOM'].includes(record.reward_type)) {
    await db.run("UPDATE referral_wx_asset SET status='REVOKED' WHERE source_record_id=?", [record.id]);
  }
  await emit(db, 'reward.revoked', { recordId: record.id, uid: record.inviter_uid, rewardType: record.reward_type });
  return { proof: `REVOKE-${record.id}` };
}

module.exports = { issue, revoke, adjustPoints };
