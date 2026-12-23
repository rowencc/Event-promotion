const $ = s => document.querySelector(s);
const TOKEN_KEY = 'referral_user_token';
const params = new URLSearchParams(location.search);
const scene = params.get('scene') || '';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = { token: localStorage.getItem(TOKEN_KEY) || '', landing: null, me: null, poster: null, posterUrl: '', pendingShare: false };

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2600);
}
async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers['X-Referral-Token'] = state.token;
  const r = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await r.json();
  if (json.code !== 0) { toast(json.msg || '请求失败'); throw new Error(json.msg); }
  return json.data;
}

const DEMO_USERS = [
  ['wx_demo_ada', '安安妈妈'],
  ['wx_demo_bob', '豆豆爸爸'],
  ['wx_demo_cindy', '糖糖妈妈']
];

async function init() {
  // 微信 OAuth 回调回跳携带的 token
  const urlToken = params.get('token') || '';
  if (urlToken) {
    state.token = urlToken;
    localStorage.setItem(TOKEN_KEY, urlToken);
    params.delete('token');
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params.toString() : ''));
  }
  const justOauth = params.get('oauth') === '1';
  if (justOauth) {
    params.delete('oauth');
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params.toString() : ''));
  }

  // 公开活动落地页：扫码打开即可见，不需要先授权
  try {
    state.landing = await api('/api/momme/referral/landing' + (scene ? `?scene=${encodeURIComponent(scene)}` : ''));
    renderLanding(state.landing);
  } catch (e) {
    $('#rewardSteps').innerHTML = '<div class="empty">活动加载失败，请刷新重试</div>';
    return;
  }

  if (state.token) {
    try { await loadMe(); }
    catch { state.token = ''; localStorage.removeItem(TOKEN_KEY); }
  }
  if (justOauth && state.token) await generatePoster();
}

function renderLanding(d) {
  const act = d.activity || {};
  $('#actBadge').textContent = 'momme 托育 · ' + (act.name || '好友同行邀请计划');
  if (d.inviter) {
    $('#inviterBanner').style.display = 'flex';
    $('#inviterAvatar').textContent = (d.inviter.nickname || '好')[0];
    $('#inviterName').textContent = d.inviter.nickname || '好友';
  }
  const icons = ['🎁', '📚', '🌟', '🎈'];
  const short = r => String((r.reward_payload && r.reward_payload.title) || r.name || '专属礼遇').replace(/^邀请/, '');
  const rewards = d.rewards || [];
  const per = rewards.filter(r => r.trigger_type === 'PER_VALID_INVITE');
  const tiers = rewards.filter(r => r.trigger_type === 'TIER_CUMULATIVE').sort((a, b) => Number(a.threshold) - Number(b.threshold));
  const steps = [];
  if (per.length) steps.push({ prefix: '每邀 1 位', title: per.map(short).join(' + '), issue_mode: 'AUTO' });
  for (const t of tiers.slice(0, 2)) steps.push({ prefix: `邀 ${t.threshold} 位`, title: short(t), issue_mode: t.issue_mode });
  $('#rewardSteps').innerHTML = steps.length
    ? steps.map((r, i) => `<div class="step"><span class="step-icon">${icons[i % icons.length]}</span><div><b>${esc(r.prefix)}</b><span>${esc(r.title)}</span></div><span class="badge ${r.issue_mode === 'AUTO' ? 'green' : 'teal'} right">${r.issue_mode === 'AUTO' ? '达标自动到账' : '园区审核发放'}</span></div>`).join('')
    : '<div class="empty">礼遇规则准备中</div>';
  $('#actRules').textContent = act.rulesText || '同一好友只计一次邀请，默认只计直接邀请。';
}

function showAuth() {
  $('#authBox').style.display = 'block';
  const inviter = state.landing && state.landing.inviter;
  $('#authHint').textContent = inviter
    ? `已记录 ${inviter.nickname} 的邀请，授权后即生成你自己的专属海报。`
    : '授权后生成带你自己二维码的活动海报，即可分享给好友。';
  const mock = state.landing ? state.landing.mockMode : true;
  $('#mockChoices').style.display = mock ? 'block' : 'none';
  $('#realAuth').style.display = mock ? 'none' : 'block';
  $('#customOpenid').parentElement.style.display = mock ? 'flex' : 'none';
  if (mock) {
    $('#mockChoices').innerHTML = '<p class="muted" style="margin-bottom:10px">演示模式：选择一个模拟微信身份授权</p>' +
      DEMO_USERS.map(([oid, name]) => `<div class="choice" data-openid="${oid}" data-nickname="${name}"><span class="avatar">${name[0]}</span><span>${name}</span><span class="right muted">${oid}</span></div>`).join('');
    document.querySelectorAll('.choice').forEach(el => el.onclick = () => doMockOauth(el.dataset.openid, el.dataset.nickname));
  }
  $('#btnRealOauth').onclick = () => location.href = `/api/momme/referral/oauth?scene=${encodeURIComponent(scene)}`;
  $('#btnCustomOauth').onclick = () => {
    const oid = $('#customOpenid').value.trim();
    if (!oid) return toast('请输入模拟微信号');
    doMockOauth(oid, '体验家长');
  };
  $('#authBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function doMockOauth(openid, nickname) {
  const data = await api('/api/momme/referral/mock/oauth', { method: 'POST', body: { openid, nickname, scene } });
  state.token = data.token; localStorage.setItem(TOKEN_KEY, data.token);
  $('#authBox').style.display = 'none';
  toast(data.bindResult && data.bindResult.bound ? '授权成功，已记录邀请关系' : '授权成功');
  await loadMe();
  if (state.pendingShare) { state.pendingShare = false; await generatePoster(); }
}

async function loadMe() {
  state.me = await api('/api/momme/referral/me');
  const u = state.me.user;
  $('#userName').textContent = u.nickname;
  $('#userAvatar').textContent = (u.nickname || '家')[0];
  $('#userMeta').textContent = `${u.phone || '未绑定手机号'}${state.me.inviter ? ' · 邀请人：' + state.me.inviter.nickname : ' · 暂无上级'}`;
  const s = state.me.summary;
  $('#sumValid').textContent = s.validInvites;
  $('#sumPending').textContent = s.pendingInvites;
  $('#sumPoints').textContent = s.points;
  const rel = state.me.relation;
  $('#validityTip').innerHTML = !rel
    ? '<div class="tip" style="margin-bottom:0">尚未绑定邀请人，可扫码好友海报建立邀请关系。</div>'
    : rel.validStatus === 'VALID'
      ? '<div class="tip" style="margin-bottom:0;background:var(--green-soft);border-color:#BFE8CF;color:#237A4E">邀请关系已生效，达标后自动发放礼遇</div>'
      : `<div class="tip" style="margin-bottom:0">当前状态：${esc(rel.validStatus)}${rel.invalidReason ? ' · ' + esc(rel.invalidReason) : ' · 请完成有效登记'}</div>`;
  $('#rulesText').textContent = (state.me.activity && state.me.activity.rulesText) || '暂无规则说明';
  $('#phoneInput').value = u.phone === '未绑定手机号' ? '' : (u.phone || '');
  $('#appBox').style.display = 'block';
}

async function generatePoster() {
  if (!state.token) { state.pendingShare = true; return showAuth(); }
  $('#btnShare').disabled = true;
  $('#btnShare').textContent = '正在生成最新二维码海报...';
  try {
    const data = await api('/api/momme/referral/poster', { method: 'POST', body: {} });
    state.poster = data;
    if (state.posterUrl) URL.revokeObjectURL(state.posterUrl);
    if (data.posterSvg) {
      state.posterUrl = URL.createObjectURL(new Blob([data.posterSvg], { type: 'image/svg+xml;charset=utf-8' }));
      $('#posterWrap').innerHTML = `<img class="poster-img" src="${state.posterUrl}" alt="专属邀请海报">`;
    } else {
      $('#posterWrap').innerHTML = `<img class="poster-img" src="${esc(data.qrcodeUrl)}" alt="邀请二维码">`;
    }
    $('#shareLink').value = data.shareLink;
    $('#posterVersion').textContent = '最新二维码 · ' + (data.generatedAt || '').slice(11, 16);
    $('#posterBox').style.display = 'block';
    $('#authBox').style.display = 'none';
    toast('已生成带最新二维码的专属海报');
    $('#posterBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } finally {
    $('#btnShare').disabled = false;
    $('#btnShare').textContent = '生成我的专属海报 · 分享给好友';
  }
}

async function savePoster() {
  if (!state.poster || !state.poster.posterSvg) return toast('海报尚未生成');
  const img = new Image();
  const url = URL.createObjectURL(new Blob([state.poster.posterSvg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
    const canvas = document.createElement('canvas');
    const w = Number(state.poster.posterWidth) || 977;
    const h = Number(state.poster.posterHeight) || 1610;
    canvas.width = w * 2; canvas.height = h * 2;
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    ctx.drawImage(img, 0, 0, w, h);
    const a = document.createElement('a');
    a.download = `momme-邀请海报-${(state.poster.inviter && state.poster.inviter.nickname) || '专属'}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
    toast('海报已保存，可发给好友（微信内也可长按图片保存）');
  } catch { toast('请长按海报图片保存'); }
  finally { URL.revokeObjectURL(url); }
}

$('#btnShare').onclick = () => {
  if (!state.token) { state.pendingShare = true; showAuth(); }
  else generatePoster();
};
$('#btnRegenerate').onclick = generatePoster;
$('#btnSavePoster').onclick = savePoster;
$('#btnCancelAuth').onclick = () => { $('#authBox').style.display = 'none'; state.pendingShare = false; };
$('#btnCopy').onclick = async () => { await navigator.clipboard.writeText($('#shareLink').value); toast('链接已复制'); };
$('#btnLogout').onclick = () => {
  state.token = ''; state.me = null; state.poster = null;
  localStorage.removeItem(TOKEN_KEY);
  $('#appBox').style.display = 'none';
  $('#posterBox').style.display = 'none';
  $('#authBox').style.display = 'none';
  toast('已切换身份，可点分享重新授权');
};

document.querySelectorAll('[data-tab]').forEach(b => b.onclick = async () => {
  document.querySelectorAll('.tab').forEach(x => x.style.display = 'none');
  const tab = $('#tab-' + b.dataset.tab);
  if (tab) tab.style.display = 'block';
  if (b.dataset.tab === 'invitees') await loadInvitees();
  if (b.dataset.tab === 'rewards') await loadRewards();
});

async function loadInvitees() {
  const d = await api('/api/momme/referral/invitees');
  $('#inviteeList').innerHTML = d.list.length
    ? d.list.map(r => `<div class="list-item"><span class="avatar">${esc((r.nickname || '好')[0])}</span><span>${esc(r.nickname || '微信家长')}<br><span class="muted">${esc(r.bind_time)}</span></span><span class="badge ${r.valid_status === 'VALID' ? 'green' : 'gray'} right">${r.valid_status === 'VALID' ? '有效' : '待生效'}</span></div>`).join('')
    : '<div class="empty">还没有好友通过你的海报登记</div>';
}

async function loadRewards() {
  const d = await api('/api/momme/referral/rewards');
  const statusMap = { ISSUED: ['已发放', 'green'], PENDING_REVIEW: ['待审核', ''], REJECTED: ['已驳回', 'red'], FAILED: ['发放失败', 'red'], REVOKED: ['已冲正', 'gray'] };
  const typeMap = { COUPON: '课程礼券', LESSON: '体验课时', POINTS: '成长积分', CASH: '现金礼遇', PHYSICAL: '实物礼品', CUSTOM: '专属礼遇' };
  $('#rewardList').innerHTML = (d.records.length
    ? d.records.map(r => {
      const [label, cls] = statusMap[r.status] || [r.status, 'gray'];
      return `<div class="list-item"><span class="badge ${cls}">${label}</span><span>${esc(r.ruleName || r.reward_type)}<br><span class="muted">${esc(typeMap[r.reward_type] || r.reward_type)} · ${esc(r.created_at)}</span></span><span class="right muted">${esc(r.fulfillment_proof || '')}</span></div>`;
    }).join('') : '<div class="empty">暂无奖励记录，邀请好友试试吧</div>') +
    (d.assets.length ? `<h3 style="margin-top:16px">已到账礼遇</h3>` + d.assets.map(a => `<div class="list-item"><span>${esc(a.title)}</span><span class="right muted">${esc(a.code || '')}</span></div>`).join('') : '');
}

$('#btnProfile').onclick = async () => {
  const phone = $('#phoneInput').value.trim();
  await api('/api/momme/referral/profile', { method: 'POST', body: { phone } });
  toast('登记成功'); await loadMe(); await loadInvitees(); await loadRewards();
};
$('#btnVisit').onclick = async () => {
  const d = await api('/api/momme/referral/visit', { method: 'POST', body: {} });
  toast(d.validity.valid ? '到访登记成功，邀请已生效' : '到访已登记');
  await loadMe(); await loadInvitees(); await loadRewards();
};
init().catch(e => toast(e.message));
