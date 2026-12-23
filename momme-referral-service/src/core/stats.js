function maskPhone(phone) {
  if (!phone || phone.length < 7) return phone || '';
  return phone.slice(0, 3) + '****' + phone.slice(-4);
}

function filtersToWhere({ activityId, from, to }, alias = '') {
  const p = alias ? `${alias}.` : '';
  const conds = [];
  const params = [];
  if (activityId) { conds.push(`${p}activity_id = ?`); params.push(Number(activityId)); }
  if (from) { conds.push(`${p}created_at >= ?`); params.push(String(from)); }
  if (to) { conds.push(`${p}created_at <= ?`); params.push(String(to)); }
  return { where: conds.length ? `WHERE ${conds.join(' AND ')}` : '', params };
}

async function overview(db, filters = {}) {
  const rf = filtersToWhere(filters, 'r');
  const af = filtersToWhere(filters);
  const qr = await db.get(`SELECT COALESCE(SUM(scan_count),0) AS scans, COALESCE(SUM(authorize_count),0) AS auths FROM referral_qrcode ${af.where}`, af.params);
  const users = await db.get('SELECT COUNT(*) AS c FROM referral_wx_user');
  const bind = await db.get(`SELECT COUNT(*) AS c FROM referral_relation r ${rf.where}`, rf.params);
  const valid = await db.get(`SELECT COUNT(*) AS c FROM referral_relation r ${rf.where} ${rf.where ? 'AND' : 'WHERE'} r.valid_status='VALID'`, rf.params);
  const pending = await db.get(`SELECT COUNT(*) AS c FROM referral_relation r ${rf.where} ${rf.where ? 'AND' : 'WHERE'} r.valid_status='PENDING'`, rf.params);
  const reward = await db.get(
    `SELECT COUNT(*) AS c, COALESCE(SUM(amount_fen),0) AS cost FROM referral_reward_record ${af.where} ${af.where ? 'AND' : 'WHERE'} status='ISSUED'`,
    af.params
  );
  const review = await db.get(
    `SELECT COUNT(*) AS c FROM referral_reward_record ${af.where} ${af.where ? 'AND' : 'WHERE'} status='PENDING_REVIEW'`,
    af.params
  );
  const scanUv = (await db.get("SELECT COUNT(*) AS c FROM referral_event_log WHERE event='qr_scan'")).c;
  const validCount = valid.c;
  return {
    scanCount: qr.scans,
    scanUv,
    authorizeCount: qr.auths,
    totalUsers: users.c,
    bindCount: bind.c,
    validInvites: validCount,
    pendingInvites: pending.c,
    validRate: qr.auths ? Number((validCount / qr.auths * 100).toFixed(2)) : 0,
    issuedRewards: reward.c,
    rewardCostFen: reward.cost,
    pendingReviews: review.c
  };
}

async function trend(db, filters = {}) {
  const rf = filtersToWhere(filters, 'r');
  const rows = await db.all(
    `SELECT substr(r.bind_time,1,10) AS day, COUNT(*) AS binds,
      SUM(CASE WHEN r.valid_status='VALID' THEN 1 ELSE 0 END) AS valid
     FROM referral_relation r ${rf.where} GROUP BY day ORDER BY day DESC LIMIT 30`,
    rf.params
  );
  return rows.reverse();
}

async function rank(db, { activityId, page = 1, limit = 20 } = {}) {
  const where = activityId ? 'WHERE r.activity_id = ?' : '';
  const params = activityId ? [Number(activityId)] : [];
  const total = (await db.get(`SELECT COUNT(DISTINCT r.inviter_uid) AS c FROM referral_relation r ${where}`, params)).c;
  const rows = await db.all(
    `SELECT r.inviter_uid AS uid, u.nickname, u.phone,
      SUM(CASE WHEN r.valid_status='VALID' THEN 1 ELSE 0 END) AS valid_count,
      SUM(CASE WHEN r.valid_status='PENDING' THEN 1 ELSE 0 END) AS pending_count,
      MIN(r.valid_at) AS first_valid_at
     FROM referral_relation r LEFT JOIN referral_wx_user u ON u.id=r.inviter_uid
     ${where} GROUP BY r.inviter_uid
     ORDER BY valid_count DESC, first_valid_at ASC LIMIT ? OFFSET ?`,
    [...params, Number(limit), (Number(page) - 1) * Number(limit)]
  );
  return {
    list: rows.map((r, i) => ({ ...r, rank: (Number(page) - 1) * Number(limit) + i + 1, phone: maskPhone(r.phone) })),
    total
  };
}

async function inviterSummary(db, inviterUid, activityId = null) {
  const where = activityId ? 'WHERE inviter_uid=? AND activity_id=?' : 'WHERE inviter_uid=?';
  const params = activityId ? [inviterUid, Number(activityId)] : [inviterUid];
  const counts = await db.get(
    `SELECT COUNT(*) AS total,
      SUM(CASE WHEN valid_status='VALID' THEN 1 ELSE 0 END) AS valid,
      SUM(CASE WHEN valid_status='PENDING' THEN 1 ELSE 0 END) AS pending
     FROM referral_relation ${where}`, params
  );
  const rewards = await db.get(
    `SELECT COUNT(*) AS c, COALESCE(SUM(amount_fen),0) AS cost FROM referral_reward_record
     WHERE inviter_uid=? AND status='ISSUED' ${activityId ? 'AND activity_id=?' : ''}`,
    activityId ? [inviterUid, Number(activityId)] : [inviterUid]
  );
  const points = await db.get('SELECT balance FROM referral_points_account WHERE uid=?', [inviterUid]);
  return {
    totalInvites: counts.total || 0,
    validInvites: counts.valid || 0,
    pendingInvites: counts.pending || 0,
    issuedRewards: rewards.c,
    rewardCostFen: rewards.cost,
    points: points ? points.balance : 0
  };
}

module.exports = { maskPhone, overview, trend, rank, inviterSummary };
