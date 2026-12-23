const { now, stringifyJson } = require('../src/db');

async function seed(db, cfg, adapters) {
  if (await db.get('SELECT id FROM referral_activity LIMIT 1')) return { seeded: false };
  const start = new Date(Date.now() - 30 * 86400 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  const end = new Date(Date.now() + 180 * 86400 * 1000).toISOString().replace('T', ' ').slice(0, 19);

  await db.transaction(async () => {
    const act = await db.run(
      `INSERT INTO referral_activity
       (name, start_time, end_time, status, bind_mode, validity_rules, valid_days, max_invites_per_day, rank_reward_enabled, rules_text, created_at, updated_at)
       VALUES (?,?,?,1,'FIRST_BIND',?,7,50,1,?,?,?)`,
      ['托育课程 · 好友同行邀请计划', start, end, stringifyJson({ phone: true }),
        '分享专属海报给身边好友，好友微信登记并填写手机号后即计入有效邀请。同一好友只计一次，默认只计直接邀请。体验课、课程券与积分达标即到账，实物与特别礼遇由园区审核发放。',
        now(), now()]
    );
    const activityId = act.lastInsertRowid;
    const rules = [
      ['邀 1 位 · 课程礼券', 'PER_VALID_INVITE', null, 'COUPON', { title: '托育课程礼券 ¥100', count: 1 }, 'AUTO', 10000, null, null],
      ['每邀 1 位 · 成长积分', 'PER_VALID_INVITE', null, 'POINTS', { title: '邀请成长积分', points: 50 }, 'AUTO', 0, null, null],
      ['邀 3 位 · 特色体验课', 'TIER_CUMULATIVE', 3, 'LESSON', { title: '特色体验课', lessons: 1 }, 'AUTO', 0, null, null],
      ['邀 5 位 · 成长礼盒', 'TIER_CUMULATIVE', 5, 'PHYSICAL', { title: 'momme 托育成长礼盒' }, 'MANUAL', 20000, 50, null],
      ['邀 8 位 · 园区特别礼遇', 'TIER_CUMULATIVE', 8, 'CASH', { title: '园区特别礼遇', amountFen: 20000 }, 'MANUAL', 20000, 20, null],
      ['分享之星 · 亲子活动名额', 'RANK_REWARD', 1, 'CUSTOM',
        { title: '亲子主题活动 VIP 名额', fulfillment: '活动当天凭邀请码到园核销' }, 'MANUAL', 0, 10,
        { fields: [{ name: 'visitDate', label: '预约到场日期', type: 'date' }], help: '由园区联系确认场次并登记核销码' }]
    ];
    for (const [name, trigger, threshold, type, payload, mode, amount, stock, schema] of rules) {
      await db.run(
        `INSERT INTO referral_reward_rule
         (activity_id, name, trigger_type, threshold, reward_type, reward_payload, custom_schema, issue_mode, amount_fen, stock, status, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`,
        [activityId, name, trigger, threshold, type, stringifyJson(payload), stringifyJson(schema), mode, amount, stock, now(), now()]
      );
    }
    for (const [openid, nickname] of [['wx_demo_ada', '安安妈妈'], ['wx_demo_bob', '豆豆爸爸'], ['wx_demo_cindy', '糖糖妈妈']]) {
      await adapters.identity.upsertWxUser(db, { openid, unionid: `u_${openid}`, nickname, avatar: '' });
    }
  });
  return { seeded: true, activityId: (await db.get('SELECT id FROM referral_activity LIMIT 1')).id };
}

async function main() {
  const { loadConfig } = require('../src/config');
  const { createDb } = require('../src/db');
  const { createAdapters } = require('../src/adapters');
  const cfg = loadConfig();
  const schemaFile = cfg.dbEngine === 'mysql' ? 'sql/schema.mysql.sql' : 'sql/schema.sqlite.sql';
  const db = await createDb(cfg, require('node:path').join(cfg.root, schemaFile));
  const adapters = createAdapters(cfg);
  console.log('seed result:', await seed(db, cfg, adapters));
  await db.close();
}

if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });

module.exports = { seed };
