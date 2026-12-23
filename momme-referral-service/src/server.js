const { createApp } = require('./app');

async function main() {
  const instance = await createApp();
  const { app, cfg, db } = instance;

  const server = app.listen(Number(cfg.port), cfg.host, () => {
    console.log('==================================================');
    console.log(` momme 裂变邀请服务已启动 (${cfg.mode}${cfg.wechat.mockMode ? ' / 演示模式' : ' / 微信正式模式'} / ${cfg.dbEngine})`);
    console.log(` 管理后台: ${cfg.publicBaseUrl}/admin.html`);
    console.log(` 家长 H5 : ${cfg.publicBaseUrl}/c.html`);
    console.log(` 健康检查: ${cfg.publicBaseUrl}/api/momme/referral/health`);
    if (cfg.dbEngine === 'mysql') console.log(` 数据库  : MySQL ${cfg.mysql.user}@${cfg.mysql.host}/${cfg.mysql.database}`);
    else console.log(` 数据文件: ${cfg.dbPath}`);
    if (cfg.mode === 'standalone') {
      console.log(` 默认账号: ${cfg.security.defaultAdminUser} / ${cfg.security.defaultAdminPassword}`);
    }
    console.log('==================================================');
  });

  function shutdown() {
    server.close(() => { Promise.resolve(db.close()).finally(() => process.exit(0)); });
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => { console.error('启动失败:', err); process.exit(1); });
