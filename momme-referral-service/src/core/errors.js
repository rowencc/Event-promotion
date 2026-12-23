const CODES = {
  OK: 0,
  UNAUTHORIZED: -1,
  FORBIDDEN: -3,
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  ACTIVITY_NOT_FOUND: 41001,
  BIND_MODE_DENIED: 41002,
  BIND_SELF: 41003,
  BIND_LOOP: 41004,
  INVITER_NOT_ENABLED: 41005,
  BIND_LOCKED: 41006,
  VALIDITY_NOT_PASS: 41007,
  IDEMPOTENT_DUPLICATE: 41008,
  STOCK_NOT_ENOUGH: 41009,
  RISK_BLOCKED: 41010,
  WECHAT_API_ERROR: 41011,
  REWARD_NOT_FOUND: 41012,
  INVALID_STATUS: 41013,
  CONFIG_MISSING: 41014
};

const MESSAGES = {
  41001: '活动不存在或不在有效期内',
  41002: '当前绑定模式不允许修改邀请关系',
  41003: '不能绑定自己为邀请人',
  41004: '不能形成循环邀请关系',
  41005: '邀请人资格不符合要求',
  41006: '已锁定首次邀请人，不能改绑',
  41007: '尚未达到有效邀请条件',
  41008: '该奖励已发放，请勿重复操作',
  41009: '奖励库存不足',
  41010: '触发风控限制，请联系园区核实',
  41011: '微信接口调用失败',
  41012: '奖励记录不存在',
  41013: '当前状态不允许此操作',
  41014: '微信或 momme 配置缺失'
};

class AppError extends Error {
  constructor(code, message, httpStatus = 200, data = null) {
    super(message || MESSAGES[code] || '请求失败');
    this.code = code;
    this.httpStatus = httpStatus;
    this.data = data;
  }
}

function fail(code, message, data = null, httpStatus = 200) {
  throw new AppError(code, message, httpStatus, data);
}

function ok(data = null, msg = 'ok') {
  return { code: CODES.OK, msg, data };
}

function errorResponse(err) {
  if (err instanceof AppError) {
    return { status: err.httpStatus, body: { code: err.code, msg: err.message, data: err.data } };
  }
  console.error('[UNHANDLED]', err);
  return { status: 500, body: { code: 500, msg: '服务内部错误', data: null } };
}

function wrap(fn) {
  return (req, res, next) => {
    try {
      const result = fn(req, res, next);
      if (result && typeof result.then === 'function') {
        result.then(r => { if (r !== undefined && !res.headersSent) res.json(r); }).catch(next);
      } else if (result !== undefined && !res.headersSent) {
        res.json(result);
      }
    } catch (err) { next(err); }
  };
}

module.exports = { CODES, MESSAGES, AppError, fail, ok, errorResponse, wrap };
