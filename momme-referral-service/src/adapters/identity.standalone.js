const { now } = require('../db');

async function upsertWxUser(db, { openid, unionid = null, nickname = '', avatar = '' }) {
  const exist = await db.get('SELECT * FROM referral_wx_user WHERE openid = ?', [openid]);
  if (exist) {
    await db.run(
      `UPDATE referral_wx_user SET unionid=?, nickname=?, avatar=?, authorized_at=?, updated_at=? WHERE id=?`,
      [unionid || exist.unionid, nickname || exist.nickname, avatar || exist.avatar, now(), now(), exist.id]
    );
    return await db.get('SELECT * FROM referral_wx_user WHERE id = ?', [exist.id]);
  }
  const r = await db.run(
    `INSERT INTO referral_wx_user (openid, unionid, nickname, avatar, authorized_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?)`,
    [openid, unionid, nickname, avatar, now(), now(), now()]
  );
  return await db.get('SELECT * FROM referral_wx_user WHERE id = ?', [r.lastInsertRowid]);
}

async function getUser(db, uid) {
  return await db.get('SELECT * FROM referral_wx_user WHERE id = ?', [uid]);
}

async function getUserByOpenid(db, openid) {
  return await db.get('SELECT * FROM referral_wx_user WHERE openid = ?', [openid]);
}

async function updateProfile(db, uid, { phone, mommeChildId }) {
  const user = await getUser(db, uid);
  if (!user) return null;
  await db.run(
    'UPDATE referral_wx_user SET phone=?, momme_child_id=?, updated_at=? WHERE id=?',
    [phone ?? user.phone, mommeChildId ?? user.momme_child_id, now(), uid]
  );
  return await getUser(db, uid);
}

async function findDuplicate(db, { openid, unionid, phone, excludeUid }) {
  const conds = [];
  const params = [];
  if (openid) { conds.push('openid = ?'); params.push(openid); }
  if (unionid) { conds.push('unionid = ?'); params.push(unionid); }
  if (phone) { conds.push('phone = ?'); params.push(phone); }
  if (!conds.length) return null;
  params.push(excludeUid);
  return await db.get(`SELECT * FROM referral_wx_user WHERE (${conds.join(' OR ')}) AND id != ? LIMIT 1`, params);
}

module.exports = { upsertWxUser, getUser, getUserByOpenid, updateProfile, findDuplicate };
