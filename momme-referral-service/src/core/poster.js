const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_CONFIG, parsePosterConfig, resolveStaticFile, defaultBaseFile, imageSize } = require('./poster-config');

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const ROOT = path.resolve(__dirname, '../..');
const baseCache = new Map();

function mimeOf(file) {
  const ext = path.extname(file).toLowerCase();
  return { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[ext] || 'image/jpeg';
}

function loadBase(root, cfg) {
  const custom = cfg && cfg.image ? resolveStaticFile(root, cfg.image) : null;
  const file = custom || defaultBaseFile(root);
  if (!file) throw new Error('活动分享底图缺失，请检查 public/assets/poster-base.jpg');
  if (!baseCache.has(file)) {
    const dim = imageSize(file) || { width: (cfg && cfg.width) || DEFAULT_CONFIG.width, height: (cfg && cfg.height) || DEFAULT_CONFIG.height };
    baseCache.set(file, {
      dataUri: 'data:' + mimeOf(file) + ';base64,' + fs.readFileSync(file).toString('base64'),
      width: dim.width,
      height: dim.height
    });
  }
  return baseCache.get(file);
}

function embedQr(qrSvg, x, y, size) {
  return String(qrSvg || '').replace(/<svg\b([^>]*)>/, (_, attrs) => {
    const clean = attrs.replace(/\s(?:width|height)="[^"]*"/g, '');
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}"${clean}>`;
  });
}

function rewardLine(rule) {
  if (!rule) return '';
  let payload = {};
  try { payload = typeof rule.reward_payload === 'string' ? JSON.parse(rule.reward_payload) : (rule.reward_payload || {}); }
  catch { payload = {}; }
  const title = payload.title || rule.name || '专属礼遇';
  const prefix = rule.trigger_type === 'TIER_CUMULATIVE'
    ? `邀 ${rule.threshold} 位`
    : rule.trigger_type === 'PER_VALID_INVITE'
      ? '每邀 1 位'
      : rule.trigger_type === 'RANK_REWARD'
        ? `排行第 ${rule.threshold} 名`
        : '参与即享';
  return `${prefix} · ${title}`;
}

/** 计算归一化配置在当前底图上的实际像素落位 */
function computeLayout(cfg, width, height) {
  const c = cfg || DEFAULT_CONFIG;
  const q = c.qr || DEFAULT_CONFIG.qr;
  const n = c.name || DEFAULT_CONFIG.name;
  return {
    width, height,
    qr: {
      x: Math.round(q.xPct / 100 * width),
      y: Math.round(q.yPct / 100 * height),
      size: Math.round(q.sizePct / 100 * width)
    },
    name: {
      show: n.show !== false,
      x: Math.round(n.xPct / 100 * width),
      y: Math.round(n.yPct / 100 * height),
      fontSize: Math.round((n.fontPct || DEFAULT_CONFIG.name.fontPct) / 100 * width),
      color: n.color || DEFAULT_CONFIG.name.color
    }
  };
}

/**
 * 以活动自定义图（或默认品牌活动图）为底，按后台配置的百分比坐标叠加昵称与最新分享二维码。
 * 所有坐标存百分比，换不同尺寸的活动图也能准确落位。
 */
function buildPoster({ activity, user, qrSvg, root = ROOT }) {
  const cfg = parsePosterConfig(activity && activity.poster_config) || DEFAULT_CONFIG;
  const base = loadBase(root, cfg);
  const layout = computeLayout(cfg, base.width, base.height);
  const inviterName = (user && user.nickname) || '好友家长';
  const nameText = layout.name.show
    ? `<text x="${layout.name.x}" y="${layout.name.y}" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif" font-size="${layout.name.fontSize}" font-weight="700" fill="${esc(layout.name.color)}">${esc(inviterName)} 邀你一起参加</text>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${base.width} ${base.height}" width="${base.width}" height="${base.height}">
  <image href="${base.dataUri}" x="0" y="0" width="${base.width}" height="${base.height}"/>
  ${nameText}
  ${embedQr(qrSvg, layout.qr.x, layout.qr.y, layout.qr.size)}
</svg>`;
  return { svg, width: base.width, height: base.height, layout, image: cfg.image || null };
}

function buildPosterSvg(args) {
  return buildPoster(args).svg;
}

module.exports = { buildPoster, buildPosterSvg, computeLayout, rewardLine, loadBase };
