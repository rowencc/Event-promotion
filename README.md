# Event-promotion · 幼儿托育班微信服务号裂变邀请系统

面向「momme 托育课程活动邀请」的完整交付仓库：PRD、客户介绍物料、可独立部署的裂变服务源码、线上部署记录与项目记忆归档。

业务模型参考纯 MIT 开源项目 [`YunaiV/ruoyi-vue-pro`](https://github.com/YunaiV/ruoyi-vue-pro)（芋道），仅借鉴设计思路，代码为独立实现，无商用授权限制。

## 目录导航

| 路径 | 说明 |
|---|---|
| `docs/momme-微信服务号裂变邀请系统-PRD.md` | 完整 PRD（611 行 / 13 章 + 附录）：绑定与有效性状态机、6 类奖励引擎、8 张 DDL、接口表、17 个权限码、15 条验收标准 |
| `docs/momme-托育课程邀请活动-客户介绍页.html` | 客户版单页介绍（暖橙 + 天蓝 + 亮黄，含活动文案、礼遇阶梯、逻辑图、家长 FAQ、响应式 + 可打印） |
| `docs/momme-托育课程邀请活动-客户介绍页.pdf` | 上述单页的 A4 彩色 3 页 PDF，适合微信群转发 |
| `docs/momme-活动分享海报-效果示例.png` / `.miora` | 品牌活动分享图与二维码落位效果示例 |
| `momme-referral-service/` | 完整可运行服务（Node 22 + Express + SQLite/MySQL + 原生前端），详见其内部 README |
| `memory/` | 项目日志、架构决策（ADR）、用户级记忆与画像归档，详见 [`memory/README.md`](memory/README.md) |

## 核心能力与用户行为

1. **扫码即看活动页**：`GET /api/momme/referral/landing` 公开返回活动、礼遇阶梯与邀请人，记录扫码归因，无需授权。
2. **点分享生成最新二维码海报**：`POST /api/momme/referral/poster` 每次生成全新 `scene` 的二维码与完整海报，好友扫码后重复同一循环，形成 A→B→C 层层裂变。
3. **后台自定义活动图与二维码定位**：上传 JPG/PNG/WebP 活动图，拖拽/缩放定位框 + 百分比数值微调 + 实时预览；默认品牌底图（`977×1610`）自动将二维码精准嵌入右下角虚线预留框。
4. **6 类奖励**：优惠券、课时、积分、现金、实物、自定义；自动 / 审核 / 混合发放，幂等键与撤销冲正。
5. **风控与统计**：首次/注册/覆盖绑定、禁自绑/禁环绑、有效性门槛、去重与黑名单、日上限、邀请排行与 CSV 导出、全量审计。
6. **整合预留**：`identity` / `fulfillment` / `auth` / `notifier+events` 适配器隔离，支持反向代理、Express 内嵌、切换 `REFERRAL_MODE=momme` 三种整合方式。

## 快速启动

```bash
cd momme-referral-service
npm install
npm start
npm test
```

- 入口导航：`http://127.0.0.1:3900/`
- 管理后台：`http://127.0.0.1:3900/admin.html`（本地演示默认 `admin / admin123456`）
- 家长 H5：`http://127.0.0.1:3900/c.html`
- 健康检查：`http://127.0.0.1:3900/api/momme/referral/health`

首次启动会自动建表并写入演示活动、6 条奖励规则与 3 个模拟家长身份。正式上线前请修改默认管理员密码，并配置认证服务号 `AppID / AppSecret / Token / 模板消息 ID`。

## 项目状态

- 已交付：PRD、客户介绍页 HTML/PDF、客户逻辑图、品牌海报示例、完整可运行代码、端到端测试、线上部署（独立演示模式，`https://event.clouder.cc/`）。
- 线上部署记录与运维命令见 [`momme-referral-service/README.md`](momme-referral-service/README.md) 与 [`memory/PROJECT-LOG.md`](memory/PROJECT-LOG.md)。
- 待正式启用：认证服务号参数配置、默认管理员改密、与 momme 系统身份/履约打通。

## 安全与脱敏说明

本仓库为**公开仓库**：服务器公网 IP、SSH 端口、数据库名与账号均用 `<SERVER_HOST>` / `<SSH_PORT>` / `<DB_NAME>` / `<DB_USER>` 占位，数据库密码、`.env`、`data/*.sqlite*`、上传图片与 `.workbuddy/` 内部数据不入库。详见 [`memory/DECISIONS.md`](memory/DECISIONS.md) ADR-008。
