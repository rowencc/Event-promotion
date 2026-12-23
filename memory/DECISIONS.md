# 关键决策记录（ADR）

本文件从项目开发日志中提炼影响架构与交付的关键决策，便于后续维护与回溯。

## ADR-001：开源业务模型选型 —— 纯 MIT 的芋道（`YunaiV/ruoyi-vue-pro`）

- **背景**：需要支持认证服务号扫码、上级绑定、邀请统计与 6 类奖励，且必须避开商用授权风险。
- **候选对比**：
  | 项目 | 许可 | 排除 / 采用理由 |
  |---|---|---|
  | `crmeb/CRMEB` | Apache-2.0（源码头另有版权声明） | 分销模型完整，但商用授权边界不清，排除 |
  | `likeadmin-likeshop/likeshop` | Apache-2.0 | 附带义务较多，排除 |
  | `Joolun-wx` | MIT | 开源版无分销关系表，排除 |
  | `ShopXO` | MIT | 无裂变关系模型，排除 |
  | `YunaiV/ruoyi-vue-pro` | **纯 MIT** | README 明确「现在、未来都不会有商业版本，个人与企业 100% 免费使用」，采用 |
- **借鉴点**：`BrokerageUserServiceImpl.bindBrokerageUser()`（禁自绑/禁环绑）、`getChildUserIdsByLevel()`（一二级统计）、`BrokerageBindModeEnum`（FIRST_BIND / REGISTER / OVERRIDE）、`trade_brokerage_user`、promotion 下 coupon/point/reward、`yudao-module-mp`。
- **结论**：只借鉴设计思路，代码为独立实现，README 与 PRD 保留 MIT 版权与许可声明。

## ADR-002：独立部署技术栈

- Node.js ≥ 22.5（内置 `node:sqlite`，零编译、离线可跑）+ Express 4 + `qrcode` + 原生 HTML/CSS/JS 前端（无构建步骤）。
- 生产环境通过 `src/db.js` 的统一 async 双引擎适配 MySQL 5.7（`mysql2/promise` + AsyncLocalStorage 事务上下文），SQLite 保留本地演示。
- 部署形态：systemd 常驻 `127.0.0.1:3900` + nginx 反代 `/api/`，与既有站点静态目录共存。

## ADR-003：真实用户行为 —— 扫码即看活动页，点分享才生成最新二维码

- **问题**：初版扫码即授权、海报二维码固定，不符合家长裂变心智。
- **决策**：
  1. `GET /api/momme/referral/landing` 公开返回活动、礼遇阶梯、邀请人并记录扫码归因，**无需授权**；
  2. 点「生成我的专属海报」才按需授权，URL 携带 `scene` 锁定上级；
  3. `POST /api/momme/referral/poster` **每次生成全新 scene 的二维码与完整 SVG 海报**；
  4. 好友扫码重复上述循环，形成 A→B→C 层层裂变。
- **配套**：微信扫码事件回复文案同步调整为「打开活动页 → 点生成专属海报」。

## ADR-004：海报底图与二维码定位 —— 百分比坐标 + 后台可视化配置

- 默认底图采用客户品牌活动分享图（`977×1610`），清除写死昵称与重复引导行，仅动态叠加当前分享者昵称与二维码；二维码精确落入右下角虚线预留框 `x=626..938 / y=1086..1426`。
- 自定义能力：活动表新增 `poster_config` JSON，结构 `{ image, width, height, qr:{xPct,yPct,sizePct}, name:{show,xPct,yPct,fontPct,color} }`。**所有坐标均为相对底图的百分比**，换任意尺寸图片仍准确落位。
- 后台提供上传（≤5MB，JPG/PNG/WebP）、拖拽/缩放定位框、数值微调、快捷定位、实时预览与恢复默认；接口 `poster-upload` / `poster-preview`。
- 静态路径安全校验：仅允许 `/uploads/...` 与内置默认底图。

## ADR-005：整合 momme 的口子 —— 适配器隔离 + 反向代理优先

- 四类适配器 `identity` / `fulfillment` / `auth` / `notifier+events` 分离独立实现与 momme 实现。
- 三种整合路径：A 反向代理（推荐，零改动 momme 代码）、B Express 内嵌、C 切换 `REFERRAL_MODE=momme` + MySQL 表。
- 统一响应 `{code,msg,data}`、`page/limit` → `{list,total}`、`Authorization: Bearer` 与 RBAC 权限码，与 momme 后台规范一致。

## ADR-006：静态资源禁止强缓存 + 版本号

- **故障复盘**：`c.html` 报 `Cannot set properties of null (setting 'textContent')`，根因是 nginx `expires 12h` 导致旧 `c.js` 搭配新 `c.html`。
- **决策**：HTML 加 no-cache meta、静态资源带版本号 `?v=YYYYMMDD-N`、nginx 扩展 `no-cache-static.conf`（`expires -1` + `Pragma: no-cache`）。后续改前端必须递增版本号或保持静态不强缓存。

## ADR-007：奖励引擎与风控一致性

- 6 类奖励：`COUPON` / `LESSON` / `POINTS` / `CASH` / `PHYSICAL` / `CUSTOM`；4 种触发：`PER_VALID_INVITE` / `TIER_CUMULATIVE` / `ONE_TIME` / `RANK_REWARD`；发放 `AUTO` / `MANUAL` / `HYBRID`。
- `invitee_uid` 与 `idempotency_key` 唯一约束防重复；撤销邀请同步冲正奖励；单人单日上限与黑名单；全量审计日志。

## ADR-008：公开仓库脱敏策略

- 本仓库为 public。服务器公网 IP、SSH 端口、数据库名与账号统一用占位符 `<SERVER_HOST>` / `<SSH_PORT>` / `<DB_NAME>` / `<DB_USER>`；数据库密码、`.env`、SQLite 数据文件、上传的私有图片均不入仓。
- 代码中 `admin / admin123456` 仅为本地演示默认账号，正式使用必须修改并配置认证服务号参数。
