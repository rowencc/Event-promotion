PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS referral_wx_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  openid TEXT NOT NULL UNIQUE,
  unionid TEXT,
  nickname TEXT,
  avatar TEXT,
  phone TEXT,
  momme_child_id INTEGER,
  status INTEGER NOT NULL DEFAULT 1,
  authorized_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_wx_unionid ON referral_wx_user(unionid);
CREATE INDEX IF NOT EXISTS idx_wx_phone ON referral_wx_user(phone);

CREATE TABLE IF NOT EXISTS referral_relation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invitee_uid INTEGER NOT NULL UNIQUE,
  inviter_uid INTEGER NOT NULL,
  activity_id INTEGER NOT NULL,
  scene TEXT,
  bind_mode TEXT NOT NULL DEFAULT 'FIRST_BIND',
  valid_status TEXT NOT NULL DEFAULT 'PENDING',
  invalid_reason TEXT,
  valid_at TEXT,
  bind_time TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rel_inviter_status ON referral_relation(inviter_uid, valid_status);
CREATE INDEX IF NOT EXISTS idx_rel_activity ON referral_relation(activity_id);

CREATE TABLE IF NOT EXISTS referral_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  status INTEGER NOT NULL DEFAULT 0,
  bind_mode TEXT NOT NULL DEFAULT 'FIRST_BIND',
  validity_rules TEXT NOT NULL DEFAULT '{"phone":true}',
  valid_days INTEGER NOT NULL DEFAULT 7,
  max_invites_per_day INTEGER NOT NULL DEFAULT 50,
  max_reward_amount_fen INTEGER,
  rank_reward_enabled INTEGER NOT NULL DEFAULT 0,
  rules_text TEXT,
  poster_config TEXT DEFAULT NULL,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referral_qrcode (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  inviter_uid INTEGER NOT NULL,
  scene_str TEXT NOT NULL UNIQUE,
  wx_ticket TEXT,
  qrcode_url TEXT,
  expire_at TEXT,
  scan_count INTEGER NOT NULL DEFAULT 0,
  authorize_count INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_qr_inviter ON referral_qrcode(inviter_uid);
CREATE INDEX IF NOT EXISTS idx_qr_activity ON referral_qrcode(activity_id);

CREATE TABLE IF NOT EXISTS referral_reward_rule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  trigger_type TEXT NOT NULL,
  threshold INTEGER,
  reward_type TEXT NOT NULL,
  reward_payload TEXT NOT NULL,
  custom_schema TEXT,
  issue_mode TEXT NOT NULL DEFAULT 'AUTO',
  amount_fen INTEGER NOT NULL DEFAULT 0,
  stock INTEGER,
  issued_count INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rule_activity ON referral_reward_rule(activity_id, trigger_type);

CREATE TABLE IF NOT EXISTS referral_reward_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  idempotency_key TEXT NOT NULL UNIQUE,
  activity_id INTEGER NOT NULL,
  rule_id INTEGER NOT NULL,
  inviter_uid INTEGER NOT NULL,
  invitee_uid INTEGER,
  reward_type TEXT NOT NULL,
  reward_payload TEXT NOT NULL,
  amount_fen INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
  review_by INTEGER,
  review_time TEXT,
  review_remark TEXT,
  fulfillment_proof TEXT,
  issued_at TEXT,
  error_msg TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rec_status ON referral_reward_record(status, created_at);
CREATE INDEX IF NOT EXISTS idx_rec_inviter ON referral_reward_record(inviter_uid);

CREATE TABLE IF NOT EXISTS referral_points_account (
  uid INTEGER PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0,
  frozen INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referral_wx_asset (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid INTEGER NOT NULL,
  asset_type TEXT NOT NULL,
  title TEXT NOT NULL,
  code TEXT,
  amount INTEGER NOT NULL DEFAULT 0,
  expire_at TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  source_record_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_asset_uid ON referral_wx_asset(uid, status);

CREATE TABLE IF NOT EXISTS referral_points_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  biz_type TEXT NOT NULL,
  biz_id TEXT NOT NULL,
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_plog_uid ON referral_points_log(uid, created_at);

CREATE TABLE IF NOT EXISTS referral_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operator_id INTEGER,
  operator_name TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  before_data TEXT,
  after_data TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_target ON referral_audit_log(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON referral_audit_log(created_at);

CREATE TABLE IF NOT EXISTS referral_admin_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'operator',
  permissions TEXT NOT NULL DEFAULT '*',
  status INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referral_setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referral_event_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'local',
  status TEXT NOT NULL DEFAULT 'ok',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_event_name ON referral_event_log(event, created_at);
