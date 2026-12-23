# momme 微信服务号裂变邀请与奖励发放系统 PRD

| 项目 | 内容 |
|---|---|
| 文档版本 | v1.0 |
| 编写日期 | 2026-12-18 |
| 状态 | 待评审 |
| 适用系统 | `https://momme.center/admin/`（Vue 3 + Element Plus 后台 / Express Node.js API）与 `https://momme.center/` 官网 |
| 微信侧前提 | 已具备**微信认证服务号**，已开通网页授权（`snsapi_userinfo`）、带参二维码、模板消息能力 |
| 参考源码 | `YunaiV/ruoyi-vue-pro`（芋道），**MIT License**，仅借鉴业务模型与表设计，不整站部署 |

---

## 1. 背景与目标

### 1.1 现状（基于对 `momme.center` 的实测）

- 后台 `/admin/` 为 Vue 3 + Vite/Rolldown + Element Plus SPA，接口前缀 `/api`，`X-Powered-By: Express`，统一响应 `{code,msg,data}`，未登录返回 `{"code":-1,"msg":"登录已过期或未登录","data":null}`；管理员 token 存 `momme_admin_token`，请求头 `Authorization: Bearer <token>`。
- 后台接口约 130 个，集中在 `/api/v1/admin/*`，采用 `page/limit` 分页并返回 `{list,total}`，RBAC 权限码如 `child:list`、`activity:list`。官网公开接口为 `/api/momme/website`、`/api/momme/website/inquiries`。非 `/api` 路径仍返回 ThinkPHP 错误页，系统处于「PHP 旧站 → Express 新站」迁移期（工作台可见「P1.5 兼容接口 + 数据迁移 + nginx 切流量」）。
- 已有模块：儿童档案、班级/课程/排课/课时、请假/打卡/健康、亲子活动、课程中心、商品/订单/优惠券、官网/横幅/消息/WiFi 配置与认证日志、园区/账号/角色权限/操作日志、食谱留样。
- **关键缺口**：无微信 OAuth、无 C 端家长会员体系、无邀请/上级关系、无裂变活动、无奖励发放与审核能力。因此不存在可直接「安装即用的裂变插件」，需以独立模块方式接入现有 Express 服务。

### 1.2 业务目标

1. 家长通过**扫码 + 微信授权登录**进入 momme，系统自动建立/识别家长微信身份。
2. 系统**永久记录首次邀请人（上级）信息**，后台可查看任意用户的上级、邀请链及邀请人数。
3. 后台可按活动配置奖励规则，覆盖**优惠券/课时、积分、现金/实物（后台审核发放）、自定义类型**四类以上奖励。
4. 后台提供**邀请统计、排行榜、奖励明细、审核发放、导出**，作为 reward 发放依据。
5. 全流程幂等、可追溯、可审计，满足微信平台合规与财务对账要求。

### 1.3 成功指标（建议）

| 指标 | 目标 |
|---|---|
| 扫码 → 授权完成率 | ≥ 70% |
| 授权 → 有效邀请转化率 | ≥ 30%（按有效门槛口径） |
| 上级关系绑定准确率 | 100%（零自绑、零环绑、零错绑） |
| 奖励重复发放次数 | 0 |
| 审核工单平均处理时长 | ≤ 1 个工作日 |

---

## 2. 源码选型结论与授权合规

### 2.1 选定源码

**`YunaiV/ruoyi-vue-pro`（芋道，https://github.com/YunaiV/ruoyi-vue-pro）**

- **License**：MIT License（`Copyright (c) 2021 ruoyi-vue-pro`），已核验 `LICENSE` 原文，无附加商用限制、无「不得去除版权」类额外声明。
- 仓库 README 明确声明：「**严肃声明：现在、未来都不会有商业版本，所有代码全部开源**」「个人与企业可 100% 免费使用」。
- MIT 的唯一义务：在副本或实质部分中保留版权声明与许可声明；**允许商用、闭源、修改、再分发**，无开源传染性。内部改造使用无需公开源码。
- 配套前端 `yudaocode/yudao-mall-uniapp` 同为 MIT，管理端 Vue 3 + Element Plus，与 momme 后台前端栈一致。

### 2.2 为什么放弃其他候选

| 候选 | 协议与核验结果 | 不选原因 |
|---|---|---|
| `crmeb/CRMEB` | Apache-2.0，但源码文件头额外声明「未经许可不能去掉 CRMEB 相关版权」 | 存在商用授权模糊地带，不满足「避开源码商用授权」要求 |
| `likeadmin-likeshop/likeshop` | 纯 Apache-2.0 | 无额外限制，但要求保留 NOTICE、修改文件标注变更，且 ThinkPHP 商城耦合重、迁移成本高于芋道业务模型 |
| `Joolun/JooLun-wx` | 纯 MIT | 公众号管理与优惠券/积分完整，但 README 明确开源版「功能简单」，实际代码无分销关系表（`joolun-mall` entity 仅含 Coupon/MemberPointLog 等） |
| `gongfuxiang/shopxo` | MIT | 商城功能强，但无对应的邀请裂变关系与多类型奖励引擎 |
| `2792273/programmer-makemoney` | 无有效源码 | 仅 README 引流 |

### 2.3 从芋道直接借鉴的核心实现（已核验真实文件）

| 源码路径 | 可复用业务设计 |
|---|---|
| `yudao-module-mall/yudao-module-trade/.../service/brokerage/BrokerageUserServiceImpl.java` | `bindBrokerageUser()`：校验推广资格、禁止自绑、沿上级链遍历禁止环绑、记录 `bindUserTime`；`getChildUserIdsByLevel()` 支持一级/二级下级统计与排行 |
| `.../enums/brokerage/BrokerageBindModeEnum.java` | 三种绑定模式：`ANYTIME(1, 首次绑定)`、`REGISTER(2, 注册绑定)`、`OVERRIDE(3, 覆盖绑定)` |
| `.../dal/dataobject/brokerage/BrokerageUserDO.java` | 表 `trade_brokerage_user`：`bindUserId`、`bindUserTime`、`brokerageEnabled`、`brokeragePrice`、`frozenPrice` |
| `.../service/brokerage/BrokerageRecordServiceImpl.java`、`BrokerageWithdrawServiceImpl.java` | 佣金流水（冻结/解冻/结算）、提现审核状态机 |
| `yudao-module-mall/yudao-module-promotion/.../service/{coupon,point,reward}` | 优惠券、积分、奖励发放三类能力的抽象 |
| `yudao-module-mp`、`yudao-module-member` | 公众号用户与会员主体分离的设计思路 |

> **落地方式**：不整站安装 Java 服务；在 momme 现有 Express + Vue 3 后台中新增 `referral` 模块，移植上述**表结构与业务规则**，并按第 6 章扩展多类型奖励。Node 侧微信 OAuth2 使用 `node-webot/wechat-oauth`（MIT）或直接封装微信官方接口即可，不引入任何带商用限制的组件。

---

## 3. 范围、角色与术语

### 3.1 范围

**In Scope（本期）**
- 认证服务号带参二维码、扫码事件处理、网页授权登录、家长身份建档
- 首次上级绑定与邀请关系维护、邀请有效性判定与风控
- 活动配置、奖励规则配置（优惠券/课时/积分/现金/实物/自定义）
- 自动发放与后台审核发放、幂等与冲正
- 后台统计看板、排行榜、明细查询、导出、权限控制与操作日志

**Out of Scope（本期）**
- 微信小程序登录、微信开放平台网站应用扫码登录（预留扩展位）
- 现金红包自动打款到微信零钱（涉及微信支付商户号与资金合规，本期仅后台审核 + 线下履约，P2 再评估）
- 三级及以上分销与团队佣金（合规禁止）
- 旧 ThinkPHP 站用户数据全量迁移（仅做已有关联字段兼容）

### 3.2 角色

| 角色 | 权限与职责 |
|---|---|
| 家长（未授权） | 扫码进入授权页，完成微信授权与手机号绑定 |
| 家长（已授权/邀请人） | 获取专属海报与邀请链接、查看邀请进度与奖励、领取自动发放奖励 |
| 运营人员 | 配置活动、二维码渠道、奖励规则；查看统计与排行；导出数据 |
| 审核员 / 财务 | 审核现金/实物/自定义奖励，登记履约凭证，驳回或冲正 |
| 超级管理员 | 微信参数配置、权限分配、上级关系人工修正、风控白/黑名单 |

### 3.3 术语

| 术语 | 定义 |
|---|---|
| 邀请人（上级 / `inviter`） | 分享专属二维码或链接的家长 |
| 被邀请人（下级 / `invitee`） | 通过该二维码/链接首次授权进入的家长 |
| `scene` / 邀请码 | 带参二维码中的场景值，携带活动 ID 与邀请人 ID |
| 有效邀请 | 满足活动设定的有效性门槛（授权 + 手机号/到访/报名等）且通过风控 |
| 幂等键 | 唯一标识一次「某活动 + 某邀请人 + 某被邀请人 + 某规则」的发奖尝试 |

---

## 4. 业务设计

### 4.1 端到端主流程

```mermaid
flowchart TD
    A[邀请人生成专属带参二维码/分享链接<br/>scene=activityId_inviterUid] --> B[被邀请人微信扫码]
    B --> C{是否已关注服务号}
    C -- 否 --> D[引导关注服务号<br/>收到带 scene 的订阅事件]
    C -- 是 --> E[网页授权 snsapi_userinfo]
    D --> E
    E --> F[换取 openid / unionid<br/>建立或合并 referral_wx_user]
    F --> G{是否已存在上级关系}
    G -- 是 --> H[沿用原上级<br/>不改绑，记录本次扫码来源]
    G -- 否 --> I[校验绑定规则<br/>非自绑/非环绑/邀请人有资格/活动有效]
    I -- 通过 --> J[写入 referral_relation<br/>锁定 inviter_uid 与 bind_time]
    I -- 拒绝 --> K[记为无主用户并入风控日志]
    J --> L[触发有效性门槛<br/>手机号绑定 / 预约到访 / 报名活动]
    L --> M{是否达标且风控通过}
    M -- 否 --> N[状态 PENDING<br/>不计入奖励]
    M -- 是 --> O[状态 VALID<br/>有效邀请数 +1]
    O --> P[匹配活动奖励规则<br/>计算应发奖励]
    P --> Q{发放方式}
    Q -- AUTO --> R[事务内幂等发放<br/>优惠券/课时/积分]
    Q -- MANUAL / HYBRID --> S[生成待审核工单]
    S --> T[后台审核通过/驳回]
    T -- 通过 --> U[执行发放并登记履约凭证]
    R --> V[微信模板消息通知双方]
    U --> V
```

### 4.2 上级绑定规则（移植自芋道 `BrokerageBindModeEnum`）

系统支持按活动配置三种绑定模式，默认 **`FIRST_BIND`**：

| 模式 | 规则 | 适用场景 |
|---|---|---|
| `FIRST_BIND` 首次绑定 | 用户无上级时绑定，已有上级则永久锁定 | 默认推荐，关系最稳定 |
| `REGISTER_ONLY` 注册绑定 | 仅建档后 30 秒窗口内可绑定（对齐芋道 `isNewRegisterUser`） | 严格归因、防延迟绑定 |
| `OVERRIDE` 覆盖绑定 | 每次扫码覆盖上级，仅限活动期内且后台显式开启 | 短期冲量活动，需配风控 |

**强校验（全部必须实现）**
1. **禁止自绑**：`invitee_uid === inviter_uid` 直接拒绝。
2. **禁止环绑**：沿 `inviter_uid` 向上遍历（带最大深度与 visited 集合防死循环），若遇到 `invitee_uid` 则拒绝。
3. **邀请人资格**：邀请人须为有效家长用户，且活动允许其参与邀请（未被风控拉黑、未超邀请上限）。
4. **活动有效期**：二维码与活动均在有效期内。
5. **唯一锁定**：`referral_relation.invitee_uid` 建唯一索引，数据库层兜底防止并发重复绑定。
6. **人工修正**：仅超级管理员可在后台修改上级，必须填写原因、记录 `referral_audit_log`，并同步重算受影响的待发奖励（已发奖励不撤回，另行冲正）。

### 4.3 邀请有效性状态机与风控

```
PENDING(已绑定未达标) ──达标且风控通过──> VALID(有效邀请)
      │                                      │
      └─超期未达标/风控命中─> INVALID(无效)    └─退款/取消/作弊复核─> REVOKED(已撤销)
```

**有效性门槛（活动可组合配置）**
- 基础门槛：完成微信授权（获得 `unionid` 或 `openid`）
- 可选增强：绑定手机号、关联儿童档案、完成预约到访、报名亲子活动、产生首笔订单/课时核销
- 时效：扫码后 `N` 天内达标方计有效（默认 7 天），超时自动转 `INVALID`

**反作弊规则**
- 同一 `openid` / `unionid` / 手机号 / 设备指纹仅计一次有效邀请
- 同手机号或同儿童档案重复注册不重复计奖
- 单邀请人单日/单活动有效邀请上限（默认 50 人/日，可配置）
- 异常聚集检测：同 IP 短时大量授权、相同设备批量注册 → 标记 `INVALID` 并进入后台风控列表

### 4.4 奖励类型与规则引擎（核心扩展）

统一抽象 `reward_type`，所有类型共用同一张 `referral_reward_record` 流水与审核状态机，便于统计成本与对账。

| 类型码 | 名称 | 发放目标与对接 | 默认方式 | 所需配置 |
|---|---|---|---|---|
| `COUPON` | 优惠券 | 对接现有 `/api/v1/admin/coupons` 发放券码 | AUTO | `coupon_id`、数量、有效期 |
| `LESSON` | 课时 | 写入 momme 课时账户/课包（需与现有课时表字段对齐） | AUTO / MANUAL | `lesson_package_id` 或课时数、备注 |
| `POINTS` | 积分 | 新增 `referral_points_account` + `referral_points_log` | AUTO | 积分值、兑换规则说明 |
| `CASH` | 现金/红包 | 后台审核 → 财务线下转账或微信企业付款（P2） | MANUAL | 金额(分)、收款人实名/账户、审批流 |
| `PHYSICAL` | 实物礼品 | 后台审核 → 收集收货地址 → 发货/到园核销 | MANUAL | 礼品名称/SKU、库存、地址开关 |
| `CUSTOM` | 自定义类型 | 由后台定义履约内容 | AUTO / MANUAL | `custom_label`、`payload_schema`（JSON Schema）、履约指引、是否需审核 |

**`CUSTOM` 示例**：「免费亲子活动名额」「绘本借阅月卡」「专属课程体验券」「园区开放日 VIP 席位」——运营只需填写名称、履约说明与是否需审核，无需改代码；若需结构化字段（如活动场次、核销码），通过 `payload_schema` 动态渲染表单。

**触发方式**
- `PER_VALID_INVITE`：每达成 1 个有效邀请发一次
- `TIER_CUMULATIVE`：累计有效邀请达到阶梯值（如 3/5/10/20 人）各发一次
- `ONE_TIME`：活动期内仅达标一次
- `RANK_REWARD`：按活动排行榜名次发奖（活动结束后结算，人工审核）

**发放方式与状态机**

```
PENDING_REVIEW(待审核) ─通过─> ISSUING(发放中) ─成功─> ISSUED(已发放)
       │                          │                      │
       └驳回─> REJECTED(已驳回)    └失败─> FAILED(失败可重试) └退款/撤销─> REVOKED(已冲正)
```

**幂等与一致性**
- 唯一键 `idempotency_key = sha256(activity_id + rule_id + inviter_uid + invitee_uid + tier)`（`RANK_REWARD` 用 `activity_id + rule_id + inviter_uid + rank`）
- 发奖在数据库事务内完成：插入 `referral_reward_record` → 执行目标发放（券/课时/积分）→ 更新状态；任一失败整体回滚并置 `FAILED`
- 外部系统（微信接口/课时服务）超时时以幂等键查询补偿，禁止盲目重试
- 撤销有效邀请时：已发奖励生成**冲正记录**（负数流水），不直接物理删除，保证财务可追溯

### 4.5 合规约束

1. **分销层级**：默认仅**一级**计入奖励；如需二级，仅作排行榜/荣誉统计，**不发放现金或高价值奖励**；严禁三级及以上多级分销与「拉人头」收费模式。
2. **奖励价值**：单活动单人奖励总额设置上限；现金/实物发放须实名登记并留存审批记录，涉及个税按财务制度处理。
3. **隐私合规**：授权页明示「获取昵称、头像、openid 用于邀请归因与奖励发放」，提供隐私政策链接；手机号需用户主动填写并留存授权时间；支持用户撤回授权后停止触达。
4. **消息触达**：仅使用认证服务号模板消息/订阅通知，字段与场景与审核通过模板一致，不超范围推送。

---

## 5. 功能需求清单

优先级：`P0` MVP 必备，`P1` 完整运营，`P2` 增强。

### 5.1 C 端（服务号内 H5，微信浏览器）

| 编号 | 功能 | 说明 | 优先级 |
|---|---|---|---|
| FR-C01 | 扫码进入与微信授权 | 解析 `scene` → 引导关注 → `snsapi_userinfo` 授权 → 建/合并家长用户 → 绑定上级 | P0 |
| FR-C02 | 手机号与档案绑定 | 授权后补全手机号（微信手机号能力或短信验证码），可关联已有儿童档案 | P0 |
| FR-C03 | 我的专属海报 | 生成带 `scene` 的公众号带参二维码 + 分享文案/海报图，支持过期自动刷新与下载 | P0 |
| FR-C04 | 邀请进度页 | 展示已邀请人数（总/有效/待生效）、阶梯达标进度、当前可领奖励、排行榜名次 | P0 |
| FR-C05 | 奖励中心 | 我的优惠券/课时/积分/待审核/已发放记录，自定义奖励的核销凭证展示 | P1 |
| FR-C06 | 规则与隐私页 | 活动规则、奖励说明、隐私告知、授权撤回入口 | P0 |
| FR-C07 | 消息通知 | 授权成功、邀请达标、奖励发放/审核结果、活动即将结束提醒 | P1 |

### 5.2 后台管理（`/admin/`，Vue 3 + Element Plus）

| 模块 | 功能点 | 优先级 |
|---|---|---|
| **活动管理** | 活动列表/新建/编辑/启停、活动时间、适用园区、绑定模式、有效期门槛、风控阈值、单人奖励上限 | P0 |
| **渠道二维码** | 按邀请人批量/单个生成带参二维码，查看各码扫码/授权/有效转化，支持二维码失效与重建 | P0 |
| **奖励规则配置** | 阶梯/单次/排名触发；6 种奖励类型配置；自动或审核发放；库存与总量上限；`CUSTOM` 的 JSON Schema 动态表单 | P0 |
| **邀请关系管理** | 家长列表展示上级/下级/绑定时间/来源活动；邀请链树；风控标记；管理员修正上级（强制填原因） | P0 |
| **邀请统计看板** | 总扫码、授权数、建档数、有效邀请数、有效转化率、发奖数量与成本；按活动/时间/园区/渠道筛选；趋势图 | P0 |
| **排行榜** | 邀请人数排行、有效邀请排行、奖励排行，支持导出 CSV/Excel | P1 |
| **奖励审核与发放** | 待审工单、批量通过/驳回、自定义履约字段填写、凭证上传、发放失败重试、冲正 | P0 |
| **资产台账** | 积分流水、课时发放记录、优惠券发放记录、现金/实物台账与对账单导出 | P1 |
| **微信配置** | AppID/AppSecret、Token、EncodingAESKey、网页授权回调域名、JS 安全域名、模板消息 ID、IP 白名单 | P0 |
| **风控与日志** | 黑名单/白名单、异常邀请记录、全量操作日志（谁在何时改了什么） | P1 |

### 5.3 与 momme 现有系统的集成点

| 现有能力 | 集成方式 | 改造说明 |
|---|---|---|
| `/api/v1/admin/coupons` | 复用发券服务，由奖励引擎以服务端内部调用触发 | 需暴露内部发券方法并记录 `coupon_id + user_id` 映射 |
| 课时/课包与儿童档案 | 奖励 `LESSON` 写入现有课时账户 | 确认课时表主键、增减流水与幂等字段，新增 `source=referral` 标识 |
| `/api/v1/admin/children`、`/api/v1/admin/activity` | 关联儿童档案、亲子活动报名作为有效性门槛 | 只读查询，不改动主数据 |
| RBAC 权限体系 | 新增权限码与菜单（见第 8 章） | 沿用现有角色-权限-菜单模型 |
| 统一响应与日志 | 所有新接口沿用 `{code,msg,data}`、`page/limit`、操作日志写入 | 保持前端 request 封装零改动 |
| 官网 `/api/momme/*` | 可复用官网落地页承接扫码入口 | 新增活动专题页跳转至服务号授权链路 |

---

## 6. 数据模型（MySQL 8，示意 DDL）

> 命名统一 `referral_` 前缀，与现有 `fa_*` / Express 新表隔离；字符集 `utf8mb4`，引擎 InnoDB。

```sql
-- 1. 家长微信用户（C 端身份）
CREATE TABLE referral_wx_user (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  openid VARCHAR(64) NOT NULL COMMENT '服务号 openid',
  unionid VARCHAR(64) NULL COMMENT '微信开放平台 unionid，有则用于跨端合并',
  nickname VARCHAR(128) DEFAULT NULL,
  avatar VARCHAR(512) DEFAULT NULL,
  phone VARCHAR(20) DEFAULT NULL COMMENT '主动授权手机号',
  momme_child_id BIGINT UNSIGNED DEFAULT NULL COMMENT '关联现有儿童档案ID',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1正常 2禁用 3风控冻结',
  authorized_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_openid (openid),
  KEY uk_unionid (unionid),
  KEY idx_phone (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-家长微信用户';

-- 2. 邀请关系（移植自芋道 trade_brokerage_user，强化锁定与风控）
CREATE TABLE referral_relation (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  invitee_uid BIGINT UNSIGNED NOT NULL COMMENT '被邀请人',
  inviter_uid BIGINT UNSIGNED NOT NULL COMMENT '上级邀请人',
  activity_id BIGINT UNSIGNED NOT NULL COMMENT '首次归因活动',
  scene VARCHAR(128) DEFAULT NULL COMMENT '扫码场景值',
  bind_mode VARCHAR(20) NOT NULL DEFAULT 'FIRST_BIND',
  valid_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/VALID/INVALID/REVOKED',
  invalid_reason VARCHAR(255) DEFAULT NULL,
  valid_at DATETIME DEFAULT NULL COMMENT '达标转为有效的时间',
  bind_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_invitee (invitee_uid),
  KEY idx_inviter_status (inviter_uid, valid_status),
  KEY idx_activity (activity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-邀请关系';

-- 3. 活动配置
CREATE TABLE referral_activity (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(128) NOT NULL,
  start_time DATETIME NOT NULL,
  end_time DATETIME NOT NULL,
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0草稿 1上线 2下线 3结束',
  bind_mode VARCHAR(20) NOT NULL DEFAULT 'FIRST_BIND',
  validity_rules JSON DEFAULT NULL COMMENT '有效性门槛组合，如 {"phone":true,"child_profile":false}',
  valid_days INT NOT NULL DEFAULT 7 COMMENT '扫码后达标时限(天)',
  max_invites_per_day INT NOT NULL DEFAULT 50,
  max_reward_amount_fen BIGINT UNSIGNED DEFAULT NULL COMMENT '单人奖励总额上限(分)',
  rank_reward_enabled TINYINT NOT NULL DEFAULT 0,
  rules_text TEXT COMMENT '面向家长的活动规则说明',
  created_by BIGINT UNSIGNED DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-活动配置';

-- 4. 渠道二维码
CREATE TABLE referral_qrcode (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  activity_id BIGINT UNSIGNED NOT NULL,
  inviter_uid BIGINT UNSIGNED NOT NULL,
  scene_str VARCHAR(128) NOT NULL COMMENT '格式: act_{activityId}_inv_{inviterUid}_{rand}',
  wx_ticket VARCHAR(512) DEFAULT NULL,
  qrcode_url VARCHAR(512) DEFAULT NULL,
  expire_at DATETIME DEFAULT NULL COMMENT 'NULL 表示永久二维码',
  scan_count INT UNSIGNED NOT NULL DEFAULT 0,
  authorize_count INT UNSIGNED NOT NULL DEFAULT 0,
  status TINYINT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_scene (scene_str),
  KEY idx_inviter (inviter_uid),
  KEY idx_activity (activity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-渠道二维码';

-- 5. 奖励规则
CREATE TABLE referral_reward_rule (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  activity_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(128) NOT NULL,
  trigger_type VARCHAR(30) NOT NULL COMMENT 'PER_VALID_INVITE/TIER_CUMULATIVE/ONE_TIME/RANK_REWARD',
  threshold INT UNSIGNED DEFAULT NULL COMMENT '阶梯人数或排名',
  reward_type VARCHAR(20) NOT NULL COMMENT 'COUPON/LESSON/POINTS/CASH/PHYSICAL/CUSTOM',
  reward_payload JSON NOT NULL COMMENT '奖励参数，如 coupon_id/lesson_count/points/amount_fen/custom_label',
  custom_schema JSON DEFAULT NULL COMMENT 'CUSTOM 类型的动态表单 schema 与履约说明',
  issue_mode VARCHAR(20) NOT NULL DEFAULT 'AUTO' COMMENT 'AUTO/MANUAL/HYBRID',
  stock INT UNSIGNED DEFAULT NULL COMMENT '总库存，NULL不限',
  issued_count INT UNSIGNED NOT NULL DEFAULT 0,
  status TINYINT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_activity_trigger (activity_id, trigger_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-奖励规则';

-- 6. 奖励发放流水（幂等 + 审核 + 冲正）
CREATE TABLE referral_reward_record (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  idempotency_key VARCHAR(128) NOT NULL COMMENT '唯一幂等键',
  activity_id BIGINT UNSIGNED NOT NULL,
  rule_id BIGINT UNSIGNED NOT NULL,
  inviter_uid BIGINT UNSIGNED NOT NULL,
  invitee_uid BIGINT UNSIGNED DEFAULT NULL COMMENT '触发的下级；排名奖可为NULL',
  reward_type VARCHAR(20) NOT NULL,
  reward_payload JSON NOT NULL,
  amount_fen BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '折算成本(分)，用于统计',
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING_REVIEW' COMMENT 'PENDING_REVIEW/ISSUING/ISSUED/REJECTED/FAILED/REVOKED',
  review_by BIGINT UNSIGNED DEFAULT NULL,
  review_time DATETIME DEFAULT NULL,
  review_remark VARCHAR(500) DEFAULT NULL,
  fulfillment_proof VARCHAR(512) DEFAULT NULL COMMENT '履约凭证/转账单号/快递单号',
  issued_at DATETIME DEFAULT NULL,
  error_msg VARCHAR(500) DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_idempotency (idempotency_key),
  KEY idx_status_created (status, created_at),
  KEY idx_inviter (inviter_uid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-奖励发放流水';

-- 7. 积分账户与流水
CREATE TABLE referral_points_account (
  uid BIGINT UNSIGNED PRIMARY KEY,
  balance INT NOT NULL DEFAULT 0,
  frozen INT NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-积分账户';

CREATE TABLE referral_points_log (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  uid BIGINT UNSIGNED NOT NULL,
  delta INT NOT NULL COMMENT '正为增加，负为扣减/冲正',
  balance_after INT NOT NULL,
  biz_type VARCHAR(30) NOT NULL COMMENT 'REFERRAL_REWARD/ADMIN_ADJUST/REVOKE',
  biz_id VARCHAR(64) NOT NULL COMMENT '关联 referral_reward_record.id',
  remark VARCHAR(255) DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_uid (uid, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-积分流水';

-- 8. 审计日志
CREATE TABLE referral_audit_log (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  operator_id BIGINT UNSIGNED DEFAULT NULL,
  operator_name VARCHAR(64) DEFAULT NULL,
  action VARCHAR(64) NOT NULL COMMENT 'BIND_OVERRIDE/REWARD_APPROVE/REWARD_REVOKE/RISK_BLOCK 等',
  target_type VARCHAR(32) NOT NULL,
  target_id VARCHAR(64) NOT NULL,
  before_data JSON DEFAULT NULL,
  after_data JSON DEFAULT NULL,
  reason VARCHAR(500) DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_target (target_type, target_id),
  KEY idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='裂变-审计日志';
```

---

## 7. 接口规范

### 7.1 通用约定（与 momme 现有接口一致）

- 响应体：`{ "code": 0, "msg": "ok", "data": ... }`；未登录 `code: -1`；参数错误 `code: 400`；业务错误 `code: 4xxxx`。
- 分页入参 `page`（从 1 开始）、`limit`（默认 20，最大 100），返回 `{ "list": [], "total": 0 }`。
- 后台鉴权：`Authorization: Bearer <momme_admin_token>`，并按权限码鉴权；C 端鉴权：`Authorization: Bearer <referral_user_token>`（微信授权后签发，独立于管理员 token）。

### 7.2 微信回调与 C 端接口

| Method | Path | 说明 |
|---|---|---|
| GET | `/api/momme/wechat/callback` | 服务号服务器验证（`signature/timestamp/nonce/echostr`） |
| POST | `/api/momme/wechat/callback` | 接收 `subscribe` / `SCAN` 事件，解析 `scene`、统计扫码、回复关注引导 |
| GET | `/api/momme/referral/oauth` | 拼接网页授权 URL（带 `state` 防 CSRF，内含 `scene` 与回跳地址） |
| GET | `/api/momme/referral/oauth/callback` | `code` 换 `access_token/openid`，拉取用户信息，建档并绑定上级，签发用户 token |
| POST | `/api/momme/referral/profile` | 绑定手机号、关联儿童档案（触发有效性门槛校验） |
| GET | `/api/momme/referral/me` | 我的身份、上级信息、邀请统计与阶梯进度 |
| POST | `/api/momme/referral/qrcode` | 生成/刷新我的专属带参二维码与海报 |
| GET | `/api/momme/referral/invitees` | 我的邀请列表（脱敏昵称/头像、达标状态、时间） |
| GET | `/api/momme/referral/rewards` | 我的奖励记录 |
| GET | `/api/momme/referral/activity/:id` | 活动规则与隐私告知 |

### 7.3 后台接口（`/api/v1/admin/referral/*`）

| Method | Path | 权限码 | 说明 |
|---|---|---|---|
| GET/POST | `/referral/activities` | `referral:activity:list` / `:edit` | 活动列表 / 新建 |
| GET/PUT | `/referral/activities/:id` | `referral:activity:edit` | 详情 / 编辑 |
| POST | `/referral/activities/:id/status` | `referral:activity:edit` | 启停活动 |
| GET/POST | `/referral/rules` | `referral:rule:list` / `:edit` | 奖励规则列表 / 配置 |
| POST | `/referral/qrcodes/batch` | `referral:qrcode:edit` | 批量生成渠道二维码 |
| GET | `/referral/qrcodes` | `referral:qrcode:list` | 二维码效果统计 |
| GET | `/referral/relations` | `referral:relation:list` | 邀请关系查询（按上级/下级/层级/状态） |
| PUT | `/referral/relations/:id/bind` | `referral:relation:adjust` | 人工修正上级（必填 reason，写审计日志） |
| GET | `/referral/stats/overview` | `referral:stats:list` | 总览指标与趋势 |
| GET | `/referral/stats/rank` | `referral:stats:list` | 邀请排行榜 |
| GET | `/referral/stats/export` | `referral:stats:export` | 导出统计/明细 CSV |
| GET | `/referral/rewards` | `referral:reward:list` | 奖励发放流水 |
| POST | `/referral/rewards/:id/approve` | `referral:reward:review` | 审核通过并执行发放 |
| POST | `/referral/rewards/:id/reject` | `referral:reward:review` | 驳回 |
| POST | `/referral/rewards/batch-approve` | `referral:reward:review` | 批量审核 |
| POST | `/referral/rewards/:id/revoke` | `referral:reward:revoke` | 冲正已发奖励 |
| GET/PUT | `/referral/wechat/config` | `referral:config:edit` | 服务号参数配置 |
| GET | `/referral/audit-logs` | `referral:audit:list` | 审计日志 |
| GET/POST | `/referral/risk/list` | `referral:risk:edit` | 风控名单维护 |

**错误码建议**：`41001` 活动不存在或已结束、`41002` 绑定模式不允许、`41003` 禁止自绑、`41004` 禁止环绑、`41005` 邀请人无资格、`41006` 上级已锁定、`41007` 有效性未达标、`41008` 幂等重复发放、`41009` 奖励库存不足、`41010` 风控拦截、`41011` 微信接口调用失败。

---

## 8. 权限与菜单

新增后台一级菜单「裂变邀请」，子菜单与权限码：

| 子菜单 | 权限码 |
|---|---|
| 活动管理 | `referral:activity:list`、`referral:activity:edit` |
| 奖励规则 | `referral:rule:list`、`referral:rule:edit` |
| 渠道二维码 | `referral:qrcode:list`、`referral:qrcode:edit` |
| 邀请关系 | `referral:relation:list`、`referral:relation:adjust` |
| 统计与排行 | `referral:stats:list`、`referral:stats:export` |
| 奖励审核 | `referral:reward:list`、`referral:reward:review`、`referral:reward:revoke` |
| 微信配置 | `referral:config:edit` |
| 风控与日志 | `referral:risk:edit`、`referral:audit:list` |

角色建议：运营授予 `list + edit + stats`；审核员/财务授予 `reward:list + reward:review`；仅超管持有 `relation:adjust`、`reward:revoke`、`config:edit`。

---

## 9. 非功能需求

| 维度 | 要求 |
|---|---|
| 并发与一致性 | 绑定与发奖均在事务内完成；唯一索引与幂等键兜底；并发扫码同一用户以先到绑定为准 |
| 性能 | 授权回调 P95 ≤ 500ms；统计看板常规查询 ≤ 2s；排行榜与明细支持分页与索引覆盖 |
| 可靠性 | 微信 API 失败重试 3 次（指数退避）+ 死信记录；每日对账任务校验 `referral_reward_record` 与目标系统实际发放 |
| 安全 | 微信回调校验 `signature` 且支持消息加解密；OAuth `state` 防 CSRF；接口防重放；手机号等 PII 展示脱敏；C 端只能查本人数据 |
| 可观测 | 关键节点打日志（扫码/授权/绑定/达标/发奖/审核），异常告警推送到运维群 |
| 兼容性 | 新接口全部在 `/api/momme/referral/*` 与 `/api/v1/admin/referral/*`，不改动现有 PHP 路径；支持灰度开关一键关闭裂变入口 |
| 可扩展 | 奖励类型以 `reward_type + payload + custom_schema` 注册式扩展，新增类型无需改表 |

---

## 10. 统计口径与埋点

| 指标 | 定义 |
|---|---|
| 扫码次数 / 扫码 UV | `referral_qrcode.scan_count` 累加 / 去重 `openid` |
| 授权建档数 | `referral_wx_user` 新增数（按 `authorized_at`） |
| 关系绑定数 | `referral_relation` 新增数 |
| 有效邀请数 | `valid_status = 'VALID'` 的关系数（按 `valid_at` 归属日期） |
| 有效转化率 | 有效邀请数 ÷ 授权建档数 |
| 奖励发放数 / 成本 | `status = 'ISSUED'` 的记录数 / `SUM(amount_fen)`；冲正记录计负值 |
| 邀请排行 | 按 `inviter_uid` 聚合 `VALID`（不含 `INVALID/REVOKED`）关系数，同数按最早达标时间排序 |
| 埋点事件 | `qr_scan`、`oauth_start`、`oauth_success`、`bind_success`、`validity_pass`、`reward_trigger`、`reward_issued`、`reward_reviewed` |

---

## 11. 验收标准（Given / When / Then）

| # | 场景 | 验收条件 |
|---|---|---|
| 1 | 首次扫码授权 | Given 未在库中的家长扫邀请码 → When 完成 `snsapi_userinfo` 授权 → Then 建档成功，`referral_relation` 锁定上级，`inviter_uid` 与 `scene` 一致 |
| 2 | 重复扫码 | Given 已有上级的用户再扫他人码（默认 FIRST_BIND）→ Then 上级不变，仅记录扫码来源与日志 |
| 3 | 禁止自绑 | Given 邀请人扫自己码 → Then 拒绝绑定并记 `41003` |
| 4 | 禁止环绑 | Given A 邀请 B、B 邀请 C，C 扫码绑定 A → Then 沿链检测出环并拒绝（`41004`） |
| 5 | 并发绑定 | Given 同一用户同时扫两个不同邀请码 → Then 数据库唯一索引保证仅一条关系生效 |
| 6 | 有效性门槛 | Given 活动要求绑定手机号 → When 授权未填手机号 → Then 状态 `PENDING`，邀请人数与奖励不变；填手机号后转 `VALID` 并触发发奖 |
| 7 | 阶梯奖励 | Given 规则为累计 3 人发券 → When 第 3 个有效邀请达成 → Then 生成唯一幂等记录并发券成功，第 4 人不重复触发 |
| 8 | 优惠券/课时/积分 | Given `COUPON`/`LESSON`/`POINTS` 规则 → Then 对应系统余额或券码实际增加且流水可查 |
| 9 | 现金/实物审核 | Given `CASH`/`PHYSICAL` 规则 → Then 进入 `PENDING_REVIEW`，后台通过后登记凭证才置 `ISSUED`；驳回不留资产变动 |
| 10 | 自定义奖励 | Given 配置 `CUSTOM` 类型与 `payload_schema` → Then 后台按 schema 填写履约信息并可审核发放 |
| 11 | 幂等 | Given 同一幂等键重复请求或回调重试 → Then 仅产生一条成功发放记录 |
| 12 | 冲正 | Given 有效邀请被判定作弊并撤销 → Then 关联已发奖励生成冲正流水（积分/课时回退，券标记失效），历史记录保留 |
| 13 | 权限隔离 | Given 运营账号访问 `referral:relation:adjust` 接口 → Then 返回 403；审计日志完整记录超管修正动作 |
| 14 | 回调安全 | Given 伪造签名或非法 `state` 的回调 → Then 拒绝处理并记录安全日志 |
| 15 | 统计一致性 | Given 任意统计周期 → Then 看板有效邀请数与 `referral_relation` 明细汇总一致，奖励成本与流水汇总一致 |

---

## 12. 实施计划与前置依赖

### 12.1 阶段划分

| 阶段 | 内容 | 交付 |
|---|---|---|
| P0 MVP（约 2 周） | 微信配置、扫码/授权/建档、首次上级绑定、有效性门槛、活动与规则配置、券/课时/积分自动发放、关系与统计看板、权限接入 | 可上线跑通完整邀新闭环 |
| P1 完整运营（约 1.5 周） | 现金/实物/自定义奖励与审核流、排行榜与导出、渠道码效果、风控规则、模板消息、审计日志 | 运营与财务可独立闭环 |
| P2 增强（按需） | 冲正自动化、微信企业付款、小程序码/开放平台 unionid 打通、推荐关系可视化大屏 | 扩展能力 |

### 12.2 上线前置检查清单

- [ ] 认证服务号 AppID / AppSecret、服务器配置（Token / EncodingAESKey / 回调 URL）、网页授权回调域名、JS 接口安全域名已配置
- [ ] 服务号已开通带参二维码（临时/永久配额确认）与模板消息，模板 ID 已审核通过
- [ ] 确认 momme 课时账户表结构及「发放课时」的幂等写入方式
- [ ] 确认现有优惠券发放接口是否可从服务端内部调用及券库存口径
- [ ] 确认现金/实物的审批人、实名信息收集范围与财务履约流程
- [ ] 隐私政策与微信授权告知文案已完成法务/业务确认

---

## 13. 风险与对策

| 风险 | 对策 |
|---|---|
| 微信带参二维码 `scene_str` 长度与数量限制 | `scene_str` 控制在 64 字符内，采用 `act{id}_inv{uid}_{rand}` 短编码；临时码 30 天过期前自动刷新 |
| `unionid` 缺失（未绑定开放平台） | 以 `openid` 为主键建档，保留 `unionid` 字段；后续接入开放平台时按 unionid 合并账号并保留关系映射 |
| 刷邀请导致奖励成本失控 | 有效性门槛 + 日上限 + 设备/手机号去重 + 单人奖励总额上限 + 高风险自动转人工审核 |
| 分销合规风险 | 仅一级计奖、不收费入门、不设三级及以上层级；活动文案避免「发展下线」「团队收益」等表述 |
| 与旧 ThinkPHP 站数据割裂 | 新家长表独立，通过 `momme_child_id` 关联档案；切流量后按需做一次性关系回填，不做双向强同步 |
| 源码授权误用 | 仅移植芋道 MIT 模块的业务设计与 SQL 结构，保留 MIT 版权与许可声明；不引入 CRMEB 等带额外版权限制的代码 |

---

## 附录 A：MIT 授权使用说明

芋道 `LICENSE` 原文为标准 MIT：允许免费使用、复制、修改、合并、出版、分发、再许可与销售，唯一条件是「上述版权声明与本许可声明应包含在所有副本或实质部分中」。本项目在 Express 服务中自研实现裂变模块、参考其表设计与绑定校验逻辑，需在模块 README 或版权头中注明：

```
Referential design inspired by YunaiV/ruoyi-vue-pro (MIT License)
Copyright (c) 2021 ruoyi-vue-pro
```

对外分发完整产品时附带 MIT 许可文本即可；不产生任何授权费或开源义务。

## 附录 B：关键参考源码链接

- 主仓库：https://github.com/YunaiV/ruoyi-vue-pro （MIT）
- 分销用户绑定与统计：`yudao-module-mall/yudao-module-trade/src/main/java/cn/iocoder/yudao/module/trade/service/brokerage/BrokerageUserServiceImpl.java`
- 绑定模式枚举：`.../enums/brokerage/BrokerageBindModeEnum.java`
- 分销用户表实体：`.../dal/dataobject/brokerage/BrokerageUserDO.java`
- 优惠券/积分/奖励服务：`yudao-module-mall/yudao-module-promotion/src/main/java/cn/iocoder/yudao/module/promotion/service/{coupon,point,reward}`
- 公众号模块：`yudao-module-mp`
- 商城 uni-app 前端（MIT）：https://github.com/yudaocode/yudao-mall-uniapp
- Node 侧 OAuth2 可选库：`node-webot/wechat-oauth`（MIT）
