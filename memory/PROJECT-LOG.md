# 项目完整开发日志（2026-12-18 ~ 2026-12-21）

> 来源：工作区记忆 `.workbuddy/memory/2026-12-18.md`（原文整理入库）。
> 脱敏说明：服务器公网 IP、SSH 端口、数据库名与账号已用 `<SERVER_HOST>` / `<SSH_PORT>` / `<DB_NAME>` / `<DB_USER>` 占位；数据库密码未写入本仓库。线上部署细节（systemd、nginx 路径、环境变量名）保留以便运维复现。

# 2026-12-18

## momme.center 系统环境探测与微信裂变源码选型
- 实测 `https://momme.center/admin/`：Vue 3 + Vite/Rolldown + Element Plus SPA，标题「momme 管理后台」，API base `/api`，响应 `X-Powered-By: Express`，统一 `{code,msg,data}`，401 为 `{"code":-1,"msg":"登录已过期或未登录","data":null}`；token 存 localStorage `momme_admin_token`，走 `Authorization: Bearer`。
- 接口分两套：后台 `/api/v1/admin/*`（约 130 个，RBAC 权限码如 `child:list`、`activity:list`，分页 `page/limit` 返回 `{list,total}`）；官网公开 `/api/momme/website` 与 `/api/momme/website/inquiries`。非 `/api` 路径落到 ThinkPHP 旧后端错误页，dashboard 显示处于 P1.5 兼容接口与 nginx 切流量迁移阶段。
- 现有功能：儿童档案/班级/课程/排课/请假打卡健康/亲子活动/课程中心/商品订单优惠券/官网横幅消息/WiFi 配置与日志/园区账号角色权限操作日志/食谱留样。无微信 OAuth、C 端会员、邀请关系、裂变、奖励发放接口。
- GitHub 选型结论：主推 `crmeb/CRMEB`（9.5k★，Apache-2.0，ThinkPHP6+Vue，分销关系/佣金流水/邀新奖励完整；参考 `backend/app/services/user/UserSpreadServices.php`、`backend/app/model/user/UserSpread.php`、`.crmeb/skills/crmeb-dev/references/11-业务领域/fenxiao.md`；源码头有额外版权声明需确认商用授权）；备选 `likeadmin-likeshop/likeshop`（1.6k★，Apache-2.0，`server/application/api/controller/Distribution.php`）；Node 侧微信授权用 `node-webot/wechat-oauth`（MIT）或 `JasonBoy/wechat-jssdk`。
- 推荐落地方式：不整站移植 PHP，按 CRMEB 数据模型在现有 Express 服务新增 `/api/momme/referral/*`（C 端）和 `/api/v1/admin/referral/*`（后台）+ Vue3 页面与权限点，沿用现有 `{code,msg,data}` 与 RBAC 规范。

## 选型定稿（避开商用授权）与 PRD 交付
- 用户确认已有**认证服务号**，奖励需覆盖优惠券/课时、积分、现金/实物（后台审核）、自定义类型，且要求避开源码商用授权。
- 核验 LICENSE 后**改选 `YunaiV/ruoyi-vue-pro`（芋道，纯 MIT，Copyright (c) 2021 ruoyi-vue-pro，README 明确「现在、未来都不会有商业版本，个人与企业 100% 免费使用」）**；放弃 CRMEB（源码头额外版权声明）、likeshop（Apache-2.0 附加义务）、Joolun-wx（MIT 但开源版无分销关系表）、ShopXO（MIT 但无裂变关系）。
- 直接借鉴芋道文件：`BrokerageUserServiceImpl.java`（bindBrokerageUser 防自绑/防环绑、getChildUserIdsByLevel 一二级统计）、`BrokerageBindModeEnum.java`（FIRST_BIND/REGISTER/OVERRIDE）、`BrokerageUserDO.java`（trade_brokerage_user）、promotion 下 coupon/point/reward、yudao-module-mp。
- 交付 PRD：`/Users/rowen/WorkBuddy/2026-12-18-11-25-41/momme-微信服务号裂变邀请系统-PRD.md`（611 行，13 章 + 2 附录），含主流程 Mermaid、绑定/有效性状态机、6 类奖励引擎与幂等冲正、8 张 MySQL DDL、C 端与后台接口表、权限码、统计口径、15 条验收标准、实施计划与 MIT 合规说明。
- 交付客户版物料：① inline SVG 客户使用逻辑图（四步参与 → 邀请生效 → 自动到账/审核发放 → 后台可查，无技术术语）；② 单页介绍 `momme-托育课程邀请活动-客户介绍页.html`（17KB，暖橙#FF8C42 + 天蓝#4ECDC4 + 亮黄#FFE66D，含托育课程邀请文案、示例阶梯礼遇、内嵌逻辑图、家长 FAQ、园区后台说明与 CTA，响应式 + 可打印，HTML 标签校验通过）；③ 导出 `momme-托育课程邀请活动-客户介绍页.pdf`（519KB，A4 彩色 3 页，Chrome headless 打印，已加 `print-color-adjust:exact` 与卡片 `break-inside:avoid`，适合微信群转发）。

## 独立部署版裂变邀请服务开发完成
- 项目目录：`/Users/rowen/WorkBuddy/2026-12-18-11-25-41/momme-referral-service`，技术栈 Node 22 内置 `node:sqlite` + Express 4 + qrcode + 原生 JS 前端（零编译、离线可跑），端口 3900，默认独立演示模式（未配 AppID 自动启用模拟授权与扫码）。
- 后端：`src/core/{wechat,binding,validity,rewards,stats,audit,errors}.js` 实现服务号签名/OAuth/带参二维码、三种绑定模式与禁自绑禁环绑、有效性门槛与风控、6 类奖励（COUPON/LESSON/POINTS/CASH/PHYSICAL/CUSTOM）与 4 种触发、幂等键与审核/冲正状态机、统计排行；`src/routes/{wechat,c,admin}.js` 按 PRD 挂载 `/api/momme/*` 与 `/api/v1/admin/referral/*`，统一 `{code,msg,data}`、`page/limit`、RBAC 权限码。
- 整合适配器 `src/adapters/*`：identity / fulfillment / auth / notifier / events 四类可切换；`REFERRAL_MODE=momme` 后券走 `couponIssuePath`、课时走 `lessonIssuePath`、后台鉴权透传 momme Bearer token；同时提供 `sql/schema.mysql.sql` 与 nginx 反代/Express 内嵌两种整合路径，详见 README 与 config/integration.example.json。
- 前端：入口 `index.html`、家长端 `c.html`+`js/c.js`（模拟身份授权、海报二维码、邀请进度、奖励中心）、后台 `admin.html`+`js/admin.js`（8 个面板覆盖活动/规则/二维码/关系/统计/审核/微信配置/风控日志）。
- 验证：`npm test` 11 组端到端场景全通过（含防自绑 41003、防环绑 41004、改绑锁定、幂等、阶梯自动发券/课时、实物审核、统计一致、撤销冲正积分回退、回调签名）；服务已在 http://127.0.0.1:3900 启动，health/admin/c/js 均 200，Chrome headless 确认 C 端脚本正常渲染。

## 云服务器正式部署（event.clouder.cc）
- 用户提供宝塔面板服务器 `<SERVER_HOST>:<SSH_PORT>`（Alibaba Cloud Linux 3，Node 24.22.1，nginx 1.30.9，MySQL 5.7.44）与数据库 `<DB_NAME> / <DB_USER>`。
- 为接入该 MySQL 库，将 `src/db.js` 改造为统一 async 双引擎（SQLite 保留本地演示 + `mysql2/promise` 生产；AsyncLocalStorage 保证事务内同一连接），全量异步化业务与路由调用点，兼容 MySQL 5.7（JSON 列去 DEFAULT、`` `key` `` 反引号、去 SQLite 专属 `INSERT OR IGNORE`/`ON CONFLICT`）；`npm test` 11 组回归仍全通过。
- 部署路径：前端静态 `/home/wwwroot/event.clouder.cc/`（保留宝塔原文件），后端 `/home/wwwroot/event.clouder.cc/server/`；`.env`（600）配置 `REFERRAL_DB_ENGINE=mysql`、`MYSQL_*`、`PUBLIC_BASE_URL=http://event.clouder.cc`；systemd `momme-referral.service` 常驻 127.0.0.1:3900；nginx 扩展 `extension/event.clouder.cc/referral-api.conf` 以 `location ^~ /api/` 反代。
- 已建 13 张 MySQL 表并写入演示活动（1 活动 + 6 规则 + 3 模拟家长）；通过公网域名完成登录/授权/二维码/绑定/手机号转 VALID/发券与积分/统计排行全链路验证，验证数据已清理；站点首页、admin.html、c.html、js/css、health 均 200。管理员默认 `admin / admin123456`，正式使用需改密并配置服务号 AppID/AppSecret/Token 后重启服务。

## 用户行为改造：扫码即见活动页 + 点分享生成最新二维码海报
- 按真实裂变行为重构家长端：`GET /api/momme/referral/landing`（公开、无需授权，返回活动/礼遇阶梯/邀请人并记录扫码归因）→ 页面直接展示活动；点底部「生成我的专属海报」才按需授权（授权过程携带 URL `scene` 锁定上级）→ `POST /api/momme/referral/poster` 每次生成**全新 scene 的二维码与完整活动海报 SVG**（含邀请人、礼遇 1/3/5 位阶梯、循环提示），可保存 PNG 或复制链接；好友扫码后再看到活动页、点分享生成自己的海报，层层循环。
- 新增 `src/core/poster.js` 生成 680×1120 品牌配色海报；修复正式微信 OAuth：`/oauth` 302 跳转微信、`/oauth/callback` 回跳 `c.html?token=...&oauth=1`，前端自动续接生成海报；微信扫码事件回复文案同步改为「打开活动页 → 点生成专属海报」。
- 修正线上 `PUBLIC_BASE_URL` 为 `https://event.clouder.cc`（宝塔已强制 HTTPS，原 http 会导致 POST 被 301 降级丢失 body）；修复 MySQL 异步化遗留的 `src/routes/admin.js` 两处 `db.all(...).map` bug（规则列表/事件日志）。
- `npm test` 扩至 12 组全通过；线上 HTTPS 验证落地页公开、海报每次 scene 不同、A→B→C 两级扫码归因闭环、后台规则/事件接口正常；海报 SVG 经 Chrome 渲染核验排版，验证数据已清理。
- 修复浏览器报 `Cannot set properties of null (setting 'textContent')`：根因为宝塔 nginx 对 `js|css` 设 `expires 12h` 强缓存，浏览器仍用旧版 `c.js`（引用已删除的 `#authTitle`）搭配新版 `c.html`。处理：HTML 增加 no-cache meta 与静态资源版本号 `?v=20261218-3`，新增 nginx 扩展 `no-cache-static.conf`（`expires -1` + `Pragma: no-cache`）；Chrome headless 复验零控制台错误、活动页正常渲染。后续改前端务必递增版本号或保持静态不强缓存。

## 2026-12-21 品牌活动分享图替换海报底图
- 用户提供设计稿 `momme托育好友同行成长礼遇派对.png`（977×1610），要求作为活动分享图并把最新二维码精准放进右下角虚线预留框，移除不需要/重复内容。
- 测量虚线框精确边界 `x=626..938 / y=1086..1426`；生成干净底图 `public/assets/poster-base.jpg`（288KB，清掉写死的「安安妈妈」与重复的第二行引导文案，保留盾牌图标/礼遇阶梯/小熊与页脚）。
- 重写 `src/core/poster.js`：底图以 base64 嵌入 977×1610 SVG，仅动态叠加当前分享者昵称（`x=225,y=602,38px 加粗`）与 264×264 二维码（`x=650,y=1124`，居中，margin 2 保证易识别）；不再叠加重复的标题/礼遇/规则/页脚。`src/routes/c.js` 二维码宽度同步 264、margin 2；`public/js/c.js` 保存 PNG 画布改 1954×3220；前端版本号升 `?v=20261221-1`。
- 底图路径兼容两种部署布局：本地 `public/assets/`，线上站点根 `assets/`；README 已同步记录。
- `npm test` 12 组全通过（新增底图与二维码落位断言）；线上 HTTPS 实测海报生成、scene 归因、Chrome 渲染核验通过，控制台零错误，测试数据已清理。

## 2026-12-21 后台自定义活动图与可视化二维码定位
- 需求：后台活动编辑弹窗支持上传自定义活动图，并由用户在后台自行设定二维码位置。
- 数据层：`referral_activity` 新增 `poster_config` JSON（SQLite/MySQL 幂等迁移 + schema 同步）；配置结构 `{ image, width, height, qr:{xPct,yPct,sizePct}, name:{show,xPct,yPct,fontPct,color} }`，**全部坐标用相对底图百分比**，换不同尺寸图片仍准确落位；留空回退默认品牌底图与默认坐标。
- 新增依赖 `multer@^2.0.2`（本地与线上均已安装）；`src/core/poster-config.js` 负责配置归一化、静态路径安全校验（仅 `/uploads/...` 与默认底图）与纯 Node 解析 PNG/JPEG/WebP 宽高；`src/core/poster.js` 改为按活动配置动态渲染底图/昵称/二维码，返回宽高和落位信息。
- 新增后台接口 `POST /activities/poster-upload`（≤5MB，JPG/PNG/WebP，落站点 `uploads/activity/`，带审计）与 `POST /activities/poster-preview`（未保存配置实时预览，所见即所得）；修复 MySQL JSON 列在 PUT 部分更新时 `validity_rules`/`poster_config` 被转成 `[object Object]` 的隐患（统一 `stringifyJson`）。
- 后台 `activityForm` 改为宽弹窗双栏：左栏活动图 + 可拖拽/缩放的橙色二维码框 + 绿色昵称框；右栏上传/恢复默认、X/Y/大小百分比微调、快捷定位按钮、昵称开关与位置、实时预览；保存随活动表单一并提交。前端版本号 `?v=20261221-2`。
- `npm test` 扩至 13 组全通过；线上 MySQL 已迁移并验证上传→预览→保存→C端海报按自定义坐标渲染→恢复默认全链路，测试数据与上传文件已清理。
