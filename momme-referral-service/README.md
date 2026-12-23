# momme 微信服务号裂变邀请与奖励发放系统

独立部署版 · 预留 momme 系统整合口子。业务模型参考 MIT 开源项目 `YunaiV/ruoyi-vue-pro`（芋道），不引入任何带商用限制的源码。

## 1. 快速启动（独立部署）

环境要求：Node.js ≥ 22.5（使用内置 `node:sqlite`，无需编译数据库驱动）。

```bash
cd momme-referral-service
npm install
npm start
```

默认监听 `http://127.0.0.1:3900`：

| 入口 | 地址 |
|---|---|
| 入口导航 | `http://127.0.0.1:3900/` |
| 管理后台 | `http://127.0.0.1:3900/admin.html`（默认 `admin / admin123456`） |
| 家长 H5 | `http://127.0.0.1:3900/c.html` |
| 健康检查 | `http://127.0.0.1:3900/api/momme/referral/health` |

首次启动自动建表并写入一套「托育课程 · 好友同行邀请计划」演示活动、6 条奖励规则与 3 个模拟家长身份，方便直接跑通全流程。数据文件位于 `data/referral.sqlite`（WAL 模式）。

**演示模式体验路径**（未配置 AppID 时自动开启，按真实用户行为设计）：
1. 打开 `c.html`（或直接扫海报链接）→ **无需授权，立刻看到活动页、礼遇阶梯与规则**；
2. 点底部「生成我的专属海报 · 分享给好友」→ 选「安安妈妈」授权 → 系统即时生成带**最新二维码**的完整活动海报，可保存图片或复制链接；
3. 用新身份（如「豆豆爸爸」）打开刚生成的链接 `?scene=...` → 同样先看到活动页 → 点分享并授权 → 系统自动锁定上级为安安妈妈（状态 `PENDING`），同时生成豆豆爸爸自己的新海报；
4. 豆豆爸爸填写手机号 → 邀请转 `VALID`，安安妈妈自动收到课程礼券与 50 积分；再由第三人扫豆豆爸爸的海报，即可层层循环裂变；
5. 重复邀请至 3 人/5 人，分别触发体验课时（自动）与实物礼盒（后台审核）；
6. 到 `admin.html` 查看统计看板、排行、邀请关系与奖励审核。

## 2. 正式接入认证服务号

在管理后台「微信配置」或 `config/default.json` 中填入：

- `wechat.appId`、`wechat.appSecret`
- `wechat.token`、`wechat.encodingAESKey`（与公众号后台「服务器配置」一致）
- `wechat.templateId`（已审核的模板消息）
- `wechat.oauthRedirectUri`（网页授权回调地址，默认是 `{publicBaseUrl}/api/momme/referral/oauth/callback`）
- `publicBaseUrl`（对外可访问的域名，如 `https://momme.center/referral`）

公众号后台需要配置：
1. 服务器地址 URL：`{publicBaseUrl}/api/momme/wechat/callback`，启用消息加解密；
2. 网页授权回调域名：填写服务域名（不带协议）；
3. JS 接口安全域名：同上；
4. 如使用永久带参二维码，确认服务号权限与配额。

重启服务后 `mockMode` 变为 `false`，即进入微信正式链路：`scene` 带参二维码 → 关注/扫码事件 → `snsapi_userinfo` 网页授权 → `openid/unionid` → 建档与上级绑定。

## 3. 整合到 momme 系统（三种方式）

### 方式 A：反向代理（推荐，零改动 momme 代码）

独立服务已按 PRD 约定的路径暴露全部接口，nginx 或 momme Express 只需转发：

```
/api/momme/wechat/callback   → http://127.0.0.1:3900
/api/momme/referral/*        → http://127.0.0.1:3900
/api/v1/admin/referral/*     → http://127.0.0.1:3900
```

响应统一 `{code,msg,data}`，分页 `page/limit` → `{list,total}`，鉴权 `Authorization: Bearer`，后台菜单与权限码与 PRD 一致，可平滑并入 momme 后台导航。

### 方式 B：Express 内嵌

```js
const { createApp } = require('./momme-referral-service/src/app');
const referral = createApp({ config: { mode: 'momme', dbPath: './data/referral.sqlite' } });
mommeApp.use('/', referral.app);
```

### 方式 C：切换适配器 + MySQL 表

1. 执行 `sql/schema.mysql.sql` 将 13 张表建入 momme 数据库；
2. 设置 `REFERRAL_MODE=momme`、`MOMME_API_BASE=https://momme.center/api`、`MOMME_ADMIN_TOKEN=...`，或使用 `config/integration.example.json`；
3. 按需修改 `src/adapters/*.momme.js` 中的实际接口路径与字段映射。

### 适配器契约（整合口子）

| 适配器 | 独立模式实现 | momme 整合实现 | 替换点 |
|---|---|---|---|
| `identity` | 本地 `referral_wx_user` | 保留 openid 锚点，儿童档案以 momme 为准 | `updateProfile` 调 `childDetailPath` 校验 |
| `fulfillment` | 本地券码/课时/积分台账 | 券走 `couponIssuePath`、课时走 `lessonIssuePath` | `issue` / `revoke` |
| `auth` | 本地管理员登录 + HMAC token | 透传 momme Bearer token 与 RBAC 权限码 | `verifyAdminToken` / `hasPermission` |
| `notifier` / `events` | 本地事件日志 | 微信模板消息 + webhook 推送 momme | `createNotifier` / `createEvents` |

## 4. 核心功能与接口

- **C 端** `/api/momme/referral/*`：
  - `GET /landing`：公开活动落地页（扫码即看，无需授权，含活动/礼遇/邀请人/扫码统计）；
  - `POST /poster`：点分享时按需生成**全新 scene 二维码与完整活动海报 SVG**，每次调用都是最新二维码；默认以 `public/assets/poster-base.jpg`（977×1610 品牌活动分享图，已清除写死昵称与重复引导行）为底，二维码精准嵌入右下角虚线预留框 `x=626..938 / y=1086..1426`；若活动配置了 `poster_config`，则改用自定义活动图与后台设定的二维码坐标。部署时须同步底图文件（本地读 `public/assets/`，线上读站点根 `assets/`）。
  - OAuth 授权/模拟授权、手机号/儿童档案登记、到访登记、我的信息、专属二维码、邀请明细、我的奖励、活动规则。
- **微信回调** `/api/momme/wechat/callback`：服务器签名验证与关注/扫码事件处理。
- **后台** `/api/v1/admin/referral/*`：活动、规则、二维码、邀请关系、统计/排行/CSV 导出、奖励审核与冲正、微信配置、风控名单、审计与事件日志、资产与积分台账。
- **活动分享图自定义**（后台「活动管理 → 编辑/新建活动」）：
  - `POST /activities/poster-upload`：上传 JPG/PNG/WebP 活动图（≤5MB），存站点 `uploads/activity/`，返回 URL 与原始宽高；
  - `POST /activities/poster-preview`：按当前编辑中的配置实时生成预览海报（所见即所得）；
  - 活动表 `poster_config` JSON 保存 `{ image, width, height, qr:{xPct,yPct,sizePct}, name:{show,xPct,yPct,fontPct,color} }`，所有坐标为**相对底图的百分比**，换不同尺寸图片仍准确落位；后台支持拖拽/缩放定位框与数值微调，留空即使用默认品牌活动图。
- **奖励类型**：`COUPON` 优惠券、`LESSON` 课时、`POINTS` 积分、`CASH` 现金（审核+线下履约）、`PHYSICAL` 实物（审核+发货）、`CUSTOM` 自定义（`payload + custom_schema` 动态扩展）。
- **触发方式**：`PER_VALID_INVITE` / `TIER_CUMULATIVE` / `ONE_TIME` / `RANK_REWARD`；发放方式 `AUTO` / `MANUAL` / `HYBRID`。
- **风控与一致性**：首次绑定/注册绑定/覆盖绑定三种模式、禁自绑与环绑、`invitee_uid` 与 `idempotency_key` 唯一约束、单人单日上限、黑名单、撤销邀请同步冲正奖励、全量审计日志。

## 5. 测试与运维

```bash
npm test        # 13 组端到端测试：绑定/防自绑/防环/幂等/阶梯/审核/冲正/统计/签名/扫码裂变循环/自定义海报
npm run seed    # 仅空库时写入演示活动与身份
```

备份：SQLite 模式直接复制 `data/referral.sqlite`（建议先执行 `PRAGMA wal_checkpoint(TRUNCATE)`）；MySQL 模式用 `mysqldump -u<user> -p<pass> <DB_NAME> > backup.sql`。生产环境通过 `PUBLIC_BASE_URL` 与 `PORT` 环境变量控制监听。

### 线上部署（event.clouder.cc）

| 项 | 值 |
|---|---|
| 访问地址 | `https://event.clouder.cc/` · 后台 `/admin.html` · 家长端 `/c.html` |
| 站点目录 | `/home/wwwroot/event.clouder.cc/`（前端静态），后端在 `server/` |
| 数据库 | MySQL `<DB_NAME>`（13 张表，`sql/schema.mysql.sql` 自动建表） |
| 运行方式 | systemd `momme-referral.service`，监听 `127.0.0.1:3900` |
| 环境变量 | `/home/wwwroot/event.clouder.cc/server/.env`（权限 600，含 DB 凭据，不入仓） |
| 反向代理 | `/www/server/panel/vhost/nginx/extension/event.clouder.cc/referral-api.conf`（`location ^~ /api/`） |
| 静态缓存 | `/www/server/panel/vhost/nginx/extension/event.clouder.cc/no-cache-static.conf`（禁止 html/js/css 强缓存） |
| 日志 | `/www/wwwlogs/event.clouder.cc.node.log`、`/www/wwwlogs/event.clouder.cc.error.log` |

常用运维命令：

```bash
systemctl status momme-referral     # 查看状态
systemctl restart momme-referral    # 修改 .env 或微信配置后重启
curl http://127.0.0.1:3900/api/momme/referral/health
```

MySQL 切换只需在 `.env` 中设置 `REFERRAL_DB_ENGINE=mysql` 与 `MYSQL_*`，本地演示可继续用默认 SQLite。

## 6. 授权说明

业务模型与表设计参考 `YunaiV/ruoyi-vue-pro`（MIT License, Copyright (c) 2021 ruoyi-vue-pro），仅借鉴设计思路，代码为独立实现；允许商用、修改与闭源分发，保留 MIT 版权与许可声明即可。详细功能规格见 [`../docs/momme-微信服务号裂变邀请系统-PRD.md`](../docs/momme-微信服务号裂变邀请系统-PRD.md)。
