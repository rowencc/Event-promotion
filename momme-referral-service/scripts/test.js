const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

async function main() {
  const inst = await createApp({ config: { dbPath: ':memory:', port: 0, host: '127.0.0.1', demo: { autoSeed: true } } });
  const server = await new Promise(resolve => {
    const s = inst.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (path, { method = 'GET', body, token, key = 'Authorization' } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers[key] = key === 'Authorization' ? `Bearer ${token}` : token;
    const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const json = await r.json();
    if (json.code !== 0) console.log('  [RESP]', method, path, json);
    return json;
  };

  try {
    console.log('1) 健康检查与未登录拦截');
    const h = await req('/api/momme/referral/health');
    assert.equal(h.code, 0);
    assert.equal(h.data.mockMode, true);
    const denied = await req('/api/v1/admin/referral/activities');
    assert.equal(denied.code, -1);

    console.log('2) 管理员登录与活动初始化');
    const login = await req('/api/v1/admin/referral/login', { method: 'POST', body: { username: 'admin', password: 'admin123456' } });
    assert.equal(login.code, 0);
    const adminToken = login.data.token;
    const acts = await req('/api/v1/admin/referral/activities', { token: adminToken });
    assert.ok(acts.data.list.length >= 1);
    const activityId = acts.data.list[0].id;

    console.log('3) 模拟授权与专属二维码');
    const a = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 't_ada', nickname: '安安妈妈', scene: '' } })).data;
    assert.equal(a.relation, null);
    const qrA = (await req('/api/momme/referral/qrcode', { method: 'POST', token: a.token, key: 'X-Referral-Token', body: {} })).data;
    assert.ok(qrA.scene.includes(`act_${activityId}_inv_${a.user.id}`));
    assert.ok(qrA.qrSvg && qrA.qrSvg.includes('<svg'));

    console.log('4) B 扫码授权 → 绑定上级 A，未填手机号时状态 PENDING');
    const b = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 't_bob', nickname: '豆豆爸爸', scene: qrA.scene } })).data;
    assert.equal(b.bindResult.bound, true);
    assert.equal(b.relation.valid_status, 'PENDING');
    assert.equal(b.validity.valid, false);
    assert.ok(b.validity.missing.includes('绑定手机号'));

    console.log('5) B 填手机号 → VALID，A 自动获课程券与积分（幂等）');
    const prof = (await req('/api/momme/referral/profile', { method: 'POST', token: b.token, key: 'X-Referral-Token', body: { phone: '13800138002' } })).data;
    assert.equal(prof.validity.valid, true);
    assert.equal(prof.rewards.length, 2);
    const rewardsA = (await req('/api/momme/referral/rewards', { token: a.token, key: 'X-Referral-Token' })).data;
    assert.equal(rewardsA.records.filter(r => r.status === 'ISSUED').length, 2);
    assert.equal(rewardsA.points.balance, 50);
    const again = (await req('/api/momme/referral/profile', { method: 'POST', token: b.token, key: 'X-Referral-Token', body: { phone: '13800138002' } })).data;
    assert.equal(again.rewards.length, 0);

    console.log('6) 禁止自绑与禁止环绑');
    const self = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 't_ada', nickname: '安安妈妈', scene: qrA.scene } })).data;
    assert.equal(self.bindError.code, 41003);
    const qrB = (await req('/api/momme/referral/qrcode', { method: 'POST', token: b.token, key: 'X-Referral-Token', body: {} })).data;
    const loop = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 't_ada', nickname: '安安妈妈', scene: qrB.scene } })).data;
    assert.equal(loop.bindError.code, 41004);

    console.log('7) 重复扫码在 FIRST_BIND 下不改绑');
    const qrC = (await req('/api/momme/referral/qrcode', { method: 'POST', token: (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 't_cindy', nickname: '糖糖妈妈', scene: qrA.scene } })).data.token, key: 'X-Referral-Token', body: {} })).data;
    const bRescan = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 't_bob', nickname: '豆豆爸爸', scene: qrC.scene } })).data;
    assert.equal(bRescan.bindResult.bound, false);
    assert.equal(bRescan.bindResult.reason, 'BIND_LOCKED');

    console.log('8) 累计 3/5 人触发阶梯：课时自动发放、实物进入审核');
    for (const [oid, name] of [['t_cindy', '糖糖妈妈'], ['t_d', '乐乐妈妈'], ['t_e', '果果爸爸'], ['t_f', '朵朵妈妈']]) {
      const x = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: oid, nickname: name, scene: qrA.scene } })).data;
      if (!x.relation) continue;
      await req('/api/momme/referral/profile', { method: 'POST', token: x.token, key: 'X-Referral-Token', body: { phone: '139' + Math.floor(10000000 + Math.random() * 89999999) } });
    }
    let allRewards = (await req('/api/v1/admin/referral/rewards?limit=100', { token: adminToken })).data.list;
    assert.ok(allRewards.some(r => r.reward_type === 'LESSON' && r.status === 'ISSUED'), '第3人应自动发课时');
    const physical = allRewards.find(r => r.reward_type === 'PHYSICAL');
    assert.ok(physical && physical.status === 'PENDING_REVIEW', '第5人实物应待审核');
    const approved = await req(`/api/v1/admin/referral/rewards/${physical.id}/approve`, { method: 'POST', token: adminToken, body: { remark: '审核通过', proof: 'SF123456' } });
    assert.equal(approved.data.status, 'ISSUED');
    const doubleApprove = await req(`/api/v1/admin/referral/rewards/${physical.id}/approve`, { method: 'POST', token: adminToken, body: {} });
    assert.equal(doubleApprove.code, 41013);

    console.log('9) 统计与排行一致性');
    const ov = (await req('/api/v1/admin/referral/stats/overview', { token: adminToken })).data;
    const rk = (await req('/api/v1/admin/referral/stats/rank', { token: adminToken })).data;
    assert.equal(ov.validInvites, rk.list.find(x => x.uid === a.user.id).valid_count);
    assert.equal(ov.issuedRewards, allRewards.filter(r => r.status === 'ISSUED').length + 1);

    console.log('10) 撤销有效邀请并冲正已发奖励');
    const rels = (await req('/api/v1/admin/referral/relations?limit=100', { token: adminToken })).data.list;
    const target = rels.find(r => r.invitee_nickname === '果果爸爸');
    assert.ok(target);
    const rev = (await req(`/api/v1/admin/referral/relations/${target.id}/revoke`, { method: 'POST', token: adminToken, body: { reason: '风控复核' } })).data;
    assert.equal(rev.relation.valid_status, 'REVOKED');
    assert.ok(rev.revokedRecords >= 2);
    const pointsAfter = (await req('/api/momme/referral/rewards', { token: a.token, key: 'X-Referral-Token' })).data.points.balance;
    assert.equal(pointsAfter, 50 * (ov.validInvites - 1));

    console.log('11) 自定义奖励与微信回调签名');
    const customRule = await req('/api/v1/admin/referral/rules', { method: 'POST', token: adminToken, body: {
      activity_id: activityId, name: '亲子活动名额', trigger_type: 'ONE_TIME', threshold: 2,
      reward_type: 'CUSTOM', issue_mode: 'MANUAL', amount_fen: 0,
      reward_payload: { title: '亲子活动 VIP 名额', fulfillment: '到园核销' },
      custom_schema: { fields: [{ name: 'date', label: '到场日期', type: 'date' }] }
    } });
    assert.equal(customRule.code, 0);
    const badSign = await fetch(base + '/api/momme/wechat/callback?signature=bad&timestamp=1&nonce=1&echostr=hello');
    assert.equal(badSign.status, 403);

    console.log('12) 扫码先看活动页 → 点分享生成最新海报 → 好友扫码循环裂变');
    const landing0 = await req('/api/momme/referral/landing');
    assert.equal(landing0.code, 0);
    assert.equal(landing0.data.authorized, false);
    assert.equal(landing0.data.activity.id, activityId);
    assert.ok(landing0.data.rewards.length >= 3);

    const u1 = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 'loop_u1', nickname: '循环家长1', scene: '' } })).data;
    const poster1 = await req('/api/momme/referral/poster', { method: 'POST', token: u1.token, key: 'X-Referral-Token', body: {} });
    assert.equal(poster1.code, 0);
    assert.ok(poster1.data.posterSvg.includes('<svg') && poster1.data.posterSvg.includes('循环家长1'));
    assert.ok(poster1.data.posterSvg.includes('data:image/jpeg;base64,'), '海报应使用活动分享底图');
    assert.ok(poster1.data.posterSvg.includes('x="650" y="1124" width="264" height="264"'), '二维码应落在右下角预留框内');
    assert.ok(poster1.data.shareLink.includes(encodeURIComponent(poster1.data.scene)));
    const poster1b = await req('/api/momme/referral/poster', { method: 'POST', token: u1.token, key: 'X-Referral-Token', body: {} });
    assert.notEqual(poster1.data.scene, poster1b.data.scene, '每次点分享必须生成最新二维码');

    const landing2 = await req('/api/momme/referral/landing?scene=' + encodeURIComponent(poster1.data.scene));
    assert.equal(landing2.code, 0);
    assert.equal(landing2.data.inviter.id, u1.user.id);
    assert.equal(landing2.data.authorized, false);
    const u2 = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 'loop_u2', nickname: '循环家长2', scene: poster1.data.scene } })).data;
    assert.equal(u2.bindResult.bound, true);
    const poster2 = await req('/api/momme/referral/poster', { method: 'POST', token: u2.token, key: 'X-Referral-Token', body: {} });
    assert.ok(poster2.data.posterSvg.includes('循环家长2'));

    const landing3 = await req('/api/momme/referral/landing?scene=' + encodeURIComponent(poster2.data.scene));
    assert.equal(landing3.data.inviter.id, u2.user.id);
    const u3 = (await req('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid: 'loop_u3', nickname: '循环家长3', scene: poster2.data.scene } })).data;
    assert.equal(u3.bindResult.bound, true);
    assert.equal(u3.relation.valid_status, 'PENDING');

    console.log('13) 自定义活动图上传、二维码位置设定与实时预览');
    const fs = require('node:fs');
    const path = require('node:path');
    const fd = new FormData();
    const sample = fs.readFileSync(path.resolve(__dirname, '../public/assets/poster-base.jpg'));
    fd.append('file', new Blob([sample], { type: 'image/jpeg' }), 'custom-poster.jpg');
    const upResp = await fetch(base + '/api/v1/admin/referral/activities/poster-upload', {
      method: 'POST', headers: { Authorization: 'Bearer ' + adminToken }, body: fd
    });
    const up = await upResp.json();
    assert.equal(up.code, 0);
    assert.equal(up.data.width, 977);
    assert.equal(up.data.height, 1610);
    assert.ok(up.data.url.startsWith('/uploads/activity/poster-'));
    const customCfg = {
      image: up.data.url, width: 977, height: 1610,
      qr: { xPct: 12, yPct: 55, sizePct: 20 },
      name: { show: true, xPct: 10, yPct: 30, fontPct: 4, color: '#2C3A47' }
    };
    const preview = await req('/api/v1/admin/referral/activities/poster-preview', {
      method: 'POST', token: adminToken, body: { poster_config: customCfg, nickname: '测试家长' }
    });
    assert.equal(preview.code, 0);
    assert.equal(preview.data.layout.qr.x, 117);
    assert.equal(preview.data.layout.qr.y, 886);
    assert.equal(preview.data.layout.qr.size, 195);
    assert.ok(preview.data.posterSvg.includes('测试家长 邀你一起参加'));
    const saved = await req(`/api/v1/admin/referral/activities/${activityId}`, {
      method: 'PUT', token: adminToken, body: { poster_config: customCfg }
    });
    assert.equal(saved.code, 0);
    assert.equal(saved.data.poster_config.qr.xPct, 12);
    const customPoster = (await req('/api/momme/referral/poster', {
      method: 'POST', token: u1.token, key: 'X-Referral-Token', body: {}
    })).data;
    assert.ok(customPoster.posterSvg.includes('x="117" y="886" width="195" height="195"'), 'C 端海报应按后台设定坐标渲染');
    assert.equal(customPoster.posterWidth, 977);
    // 恢复默认配置并清理测试上传图
    await req(`/api/v1/admin/referral/activities/${activityId}`, {
      method: 'PUT', token: adminToken, body: { poster_config: null }
    });
    const uploadedFile = path.resolve(__dirname, '../public', up.data.url.replace(/^\//, ''));
    if (fs.existsSync(uploadedFile)) fs.unlinkSync(uploadedFile);

    console.log('\nALL TESTS PASSED ✅');
  } finally {
    server.close();
    inst.close();
  }
}

main().catch(err => { console.error('TEST FAILED:', err); process.exit(1); });
