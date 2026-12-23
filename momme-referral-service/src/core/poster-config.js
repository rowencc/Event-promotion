const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_IMAGE = '/assets/poster-base.jpg';
const DEFAULT_CONFIG = {
  image: null,                 // null 表示使用默认品牌活动图
  width: 977, height: 1610,    // 默认底图原始尺寸（仅作参考，渲染时读取实际尺寸）
  qr: { xPct: 66.53, yPct: 69.81, sizePct: 27.02 },
  name: { show: true, xPct: 23.03, yPct: 37.39, fontPct: 3.89, color: '#2C3A47' }
};

const UPLOAD_RE = /^\/uploads\/[A-Za-z0-9_\-/]+\.(?:jpg|jpeg|png|webp)$/i;
const DEFAULT_RE = /^\/assets\/poster-base\.jpe?g$/i;

function clamp(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** 归一化后台保存的海报配置，防止异常坐标或路径穿越 */
function normalizePosterConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  let image = null;
  if (typeof c.image === 'string' && c.image.trim()) {
    const cleaned = c.image.trim().split('?')[0];
    if (UPLOAD_RE.test(cleaned) || DEFAULT_RE.test(cleaned)) image = cleaned;
  }
  const qr = c.qr && typeof c.qr === 'object' ? c.qr : {};
  const name = c.name && typeof c.name === 'object' ? c.name : {};
  return {
    image,
    width: clamp(c.width, 100, 8000, DEFAULT_CONFIG.width),
    height: clamp(c.height, 100, 12000, DEFAULT_CONFIG.height),
    qr: {
      xPct: clamp(qr.xPct, 0, 100, DEFAULT_CONFIG.qr.xPct),
      yPct: clamp(qr.yPct, 0, 100, DEFAULT_CONFIG.qr.yPct),
      sizePct: clamp(qr.sizePct, 5, 60, DEFAULT_CONFIG.qr.sizePct)
    },
    name: {
      show: name.show !== false,
      xPct: clamp(name.xPct, 0, 100, DEFAULT_CONFIG.name.xPct),
      yPct: clamp(name.yPct, 0, 100, DEFAULT_CONFIG.name.yPct),
      fontPct: clamp(name.fontPct, 1, 12, DEFAULT_CONFIG.name.fontPct),
      color: /^#[0-9a-fA-F]{6}$/.test(name.color || '') ? name.color : DEFAULT_CONFIG.name.color
    }
  };
}

function parsePosterConfig(value) {
  if (!value) return null;
  const obj = typeof value === 'string' ? (() => { try { return JSON.parse(value); } catch { return null; } })() : value;
  return obj && typeof obj === 'object' ? normalizePosterConfig(obj) : null;
}

/** 静态 URL → 本地文件路径（兼容本地 public/ 与线上站点根两种布局） */
function resolveStaticFile(root, urlPath) {
  const rel = String(urlPath || '').replace(/^\/+/, '');
  const candidates = [
    path.resolve(root, 'public', rel),
    path.resolve(root, '..', rel)
  ];
  const found = candidates.find(p => fs.existsSync(p));
  return found || null;
}

function defaultBaseFile(root) {
  return [
    path.resolve(root, 'public/assets/poster-base.jpg'),
    path.resolve(root, '..', DEFAULT_IMAGE.replace(/^\//, ''))
  ].find(p => fs.existsSync(p)) || null;
}

/** 纯 Node 解析 PNG / JPEG / WebP 原始宽高，无需图像编译库 */
function imageSize(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 24) return null;
  // PNG
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buf.length >= 30) {
      return { width: 1 + (buf[24] | buf[25] << 8 | buf[26] << 16), height: 1 + (buf[27] | buf[28] << 8 | buf[29] << 16) };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      const len = buf.readUInt16BE(i + 2);
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

module.exports = { DEFAULT_CONFIG, UPLOAD_RE, normalizePosterConfig, parsePosterConfig, resolveStaticFile, defaultBaseFile, imageSize };
