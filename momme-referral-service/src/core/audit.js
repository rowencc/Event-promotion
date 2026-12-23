const { stringifyJson, now } = require('../db');

async function log(db, entry) {
  await db.run(
    `INSERT INTO referral_audit_log
     (operator_id, operator_name, action, target_type, target_id, before_data, after_data, reason, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      entry.operatorId || null,
      entry.operatorName || null,
      entry.action,
      entry.targetType || 'system',
      String(entry.targetId || ''),
      stringifyJson(entry.before ?? null),
      stringifyJson(entry.after ?? null),
      entry.reason || null,
      now()
    ]
  );
}

async function emit(db, event, payload, channel = 'local') {
  await db.run(
    'INSERT INTO referral_event_log (event, payload, channel, status, created_at) VALUES (?,?,?,?,?)',
    [event, stringifyJson(payload), channel, 'ok', now()]
  );
}

module.exports = { log, emit };
