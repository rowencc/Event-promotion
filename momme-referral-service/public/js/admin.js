const $ = s => document.querySelector(s);
const TOKEN_KEY = 'momme_admin_token';
const BASE = '/api/v1/admin/referral';
let TOKEN = localStorage.getItem(TOKEN_KEY) || '';
let STATE = { admin: null, activities: [], mode: 'standalone' };

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dt = v => String(v || '').replace('T', ' ').slice(0, 19);
const yuan = fen => '¥' + (Number(fen || 0) / 100).toFixed(2);

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2800);
}
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json();
  if (json.code !== 0) { toast(json.msg || '请求失败'); throw new Error(json.msg); }
  return json.data;
}
function table(cols, rows, emptyText = '暂无数据') {
  if (!rows.length) return `<div class="empty">${emptyText}</div>`;
  return `<div class="scroll"><table><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>` +
    rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
}
function openModal(title, html, onSave, opts = {}) {
  $('#modalBox').className = 'modal' + (opts.wide ? ' wide' : '');
  $('#modalBox').innerHTML = `<h3>${esc(title)}</h3>${html}<div class="modal-actions"><button class="btn ghost" id="modalCancel">取消</button><button class="btn" id="modalSave">保存</button></div>`;
  $('#modalMask').classList.add('show');
  $('#modalCancel').onclick = closeModal;
  $('#modalSave').onclick = async () => { try { await onSave(); closeModal(); } catch (e) { toast(e.message); } };
}
function closeModal() { $('#modalMask').classList.remove('show'); }
$('#modalMask').onclick = e => { if (e.target.id === 'modalMask') closeModal(); };

async function login() {
  const d = await api(BASE + '/login', { method: 'POST', body: { username: $('#loginUser').value, password: $('#loginPass').value } });
  TOKEN = d.token; localStorage.setItem(TOKEN_KEY, TOKEN);
  STATE.admin = d.admin;
  enterAdmin();
}
async function enterAdmin() {
  $('#loginView').style.display = 'none';
  $('#adminView').style.display = 'flex';
  const me = await api(BASE + '/me');
  STATE.admin = me;
  STATE.mode = me.mode || 'standalone';
  $('#adminName').textContent = `${me.username || '管理员'} · ${me.role || 'admin'}`;
  $('#modeLabel').textContent = STATE.mode;
  await loadActivities(false);
  await loadDashboard();
}

const PANEL_TITLES = { dashboard: '统计看板', activities: '活动管理', rules: '奖励规则', qrcodes: '渠道二维码', relations: '邀请关系', rewards: '奖励审核', wechat: '微信配置', risk: '风控与日志' };
const PANEL_LOADERS = {};
document.querySelectorAll('.nav button').forEach(b => b.onclick = async () => {
  document.querySelectorAll('.nav button').forEach(x => x.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(x => x.classList.remove('active'));
  b.classList.add('active');
  const p = b.dataset.panel;
  $('#panelTitle').textContent = PANEL_TITLES[p];
  $('#panel-' + p).classList.add('active');
  if (PANEL_LOADERS[p]) await PANEL_LOADERS[p]();
});

// 看板
PANEL_LOADERS.dashboard = async function loadDashboard() {
  const [o, t, r] = await Promise.all([
    api(BASE + '/stats/overview'), api(BASE + '/stats/trend'), api(BASE + '/stats/rank?limit=10')
  ]);
  $('#panel-dashboard').innerHTML = `
    <div class="stats">
      <div class="stat a"><div class="k">扫码次数</div><div class="v">${o.scanCount}</div><div class="s">授权建档 ${o.authorizeCount} · 家长总数 ${o.totalUsers}</div></div>
      <div class="stat b"><div class="k">有效邀请</div><div class="v">${o.validInvites}</div><div class="s">待生效 ${o.pendingInvites} · 有效转化率 ${o.validRate}%</div></div>
      <div class="stat c"><div class="k">已发奖励</div><div class="v">${o.issuedRewards}</div><div class="s">折算成本 ${yuan(o.rewardCostFen)}</div></div>
      <div class="stat d"><div class="k">待审核</div><div class="v">${o.pendingReviews}</div><div class="s">邀请关系总数 ${o.bindCount}</div></div>
    </div>
    <section class="card"><div class="row"><h2>邀请排行榜</h2><button class="btn ghost sm right" id="btnExport">导出统计 CSV</button></div>
      ${table(['名次', '邀请人', '手机号', '有效邀请', '待生效', '最早达标'], r.list.map(x => [x.rank, esc(x.nickname || ('用户' + x.uid)), esc(x.phone || '-'), x.valid_count, x.pending_count, esc(x.first_valid_at || '-')]))}
    </section>
    <section class="card"><h2>近 30 日趋势</h2>
      ${table(['日期', '新建关系', '转为有效'], t.list.map(x => [x.day, x.binds, x.valid]))}
    </section>`;
  $('#btnExport').onclick = () => { location.href = BASE + '/stats/export'; };
};

// 活动
async function loadActivities(render = true) {
  const d = await api(BASE + '/activities?limit=100');
  STATE.activities = d.list;
  if (!render) return;
  const statusMap = { 0: ['草稿', 'gray'], 1: ['上线', 'green'], 2: ['下线', 'gray'], 3: ['结束', 'gray'] };
  $('#panel-activities').innerHTML = `
    <section class="card"><div class="row"><h2>活动列表</h2><button class="btn right" id="btnNewAct">+ 新建活动</button></div>
      ${table(['ID', '名称', '时间', '状态', '绑定模式', '操作'], d.list.map(a => [
        a.id, esc(a.name), `${esc(a.start_time)} ~ ${esc(a.end_time)}`,
        `<span class="badge ${statusMap[a.status][1]}">${statusMap[a.status][0]}</span>`,
        esc(a.bind_mode),
        `<button class="btn ghost sm act-status" data-id="${a.id}" data-status="${a.status === 1 ? 2 : 1}">${a.status === 1 ? '下线' : '上线'}</button>
         <button class="btn ghost sm act-edit" data-id="${a.id}">编辑</button>
         <button class="btn ghost sm act-rank" data-id="${a.id}">结算排行奖</button>`
      ]), '尚未创建活动')}
    </section>`;
  $('#btnNewAct').onclick = () => activityForm();
  document.querySelectorAll('.act-edit').forEach(b => b.onclick = () => activityForm(STATE.activities.find(a => a.id === Number(b.dataset.id))));
  document.querySelectorAll('.act-status').forEach(b => b.onclick = async () => {
    await api(`${BASE}/activities/${b.dataset.id}/status`, { method: 'POST', body: { status: Number(b.dataset.status) } });
    toast('状态已更新'); await loadActivities();
  });
  document.querySelectorAll('.act-rank').forEach(b => b.onclick = async () => {
    const d2 = await api(`${BASE}/activities/${b.dataset.id}/settle-rank`, { method: 'POST', body: {} });
    toast(`已生成 ${d2.created} 条排行奖励记录`); await loadActivities();
  });
}
PANEL_LOADERS.activities = () => loadActivities();

const DEFAULT_POSTER = {
  image: null, width: 977, height: 1610,
  qr: { xPct: 66.53, yPct: 69.81, sizePct: 27.02 },
  name: { show: true, xPct: 23.03, yPct: 37.39, fontPct: 3.89, color: '#2C3A47' }
};

function activityForm(a = null) {
  const v = a || { name: '', start_time: dt(new Date(Date.now() - 864e5)), end_time: dt(new Date(Date.now() + 90 * 864e5)), status: 1, bind_mode: 'FIRST_BIND', valid_days: 7, max_invites_per_day: 50, rules_text: '' };
  const rules = a && a.validity_rules ? a.validity_rules : { phone: true, childProfile: false, visit: false };
  const cfg0 = (a && a.poster_config) ? JSON.parse(JSON.stringify(a.poster_config)) : JSON.parse(JSON.stringify(DEFAULT_POSTER));
  const posterCfg = {
    ...DEFAULT_POSTER, ...cfg0,
    qr: { ...DEFAULT_POSTER.qr, ...(cfg0.qr || {}) },
    name: { ...DEFAULT_POSTER.name, ...(cfg0.name || {}) }
  };
  const baseSrc = posterCfg.image || '/assets/poster-base.jpg';
  const imgMeta = posterCfg.image ? `当前：自定义活动图 ${posterCfg.width}×${posterCfg.height}` : '当前：默认品牌活动图 977×1610';
  const html = `
    <div class="field"><label>活动名称</label><input id="f_name" value="${esc(v.name)}"></div>
    <div class="grid2"><div class="field"><label>开始时间</label><input id="f_start" value="${esc(v.start_time)}"></div>
    <div class="field"><label>结束时间</label><input id="f_end" value="${esc(v.end_time)}"></div></div>
    <div class="grid3">
      <div class="field"><label>绑定模式</label><select id="f_bind">
        ${['FIRST_BIND', 'REGISTER_ONLY', 'OVERRIDE'].map(m => `<option ${v.bind_mode === m ? 'selected' : ''}>${m}</option>`).join('')}
      </select></div>
      <div class="field"><label>达标时限(天)</label><input id="f_days" type="number" value="${v.valid_days}"></div>
      <div class="field"><label>单日邀请上限</label><input id="f_limit" type="number" value="${v.max_invites_per_day}"></div>
    </div>
    <div class="field"><label>有效性门槛</label><div class="row">
      <label><input type="checkbox" id="f_phone" ${rules.phone ? 'checked' : ''}> 绑定手机号</label>
      <label><input type="checkbox" id="f_child" ${rules.childProfile ? 'checked' : ''}> 关联儿童档案</label>
      <label><input type="checkbox" id="f_visit" ${rules.visit ? 'checked' : ''}> 预约到访</label>
    </div></div>
    <div class="field"><label>面向家长的活动说明</label><textarea id="f_text" rows="2">${esc(v.rules_text || '')}</textarea></div>
    <div class="divider"></div>
    <h4>活动分享图与二维码位置</h4>
    <div class="poster-editor">
      <div>
        <div class="poster-stage" id="posterStage">
          <img id="posterBaseImg" src="${esc(baseSrc)}" alt="活动分享底图">
          <div class="name-drag-box" id="nameBox"><span class="muted" style="font-size:10px">昵称位置</span></div>
          <div class="qr-drag-box" id="qrBox"><div class="qr-placeholder"></div><div class="qr-resize-handle" id="qrHandle" title="拖动缩放二维码大小"></div></div>
        </div>
        <p class="muted" style="font-size:11px;margin:8px 0 0">拖动橙色虚线框移动二维码，拖右下角圆点缩放；绿色框可调整「昵称 邀你一起参加」位置。坐标按百分比保存，换任意尺寸图片都能准确落位。</p>
      </div>
      <div>
        <div class="field"><label>自定义活动图（JPG / PNG / WebP，≤5MB）</label>
          <div class="row"><input type="file" id="f_posterFile" accept="image/jpeg,image/png,image/webp" style="flex:1"><button type="button" class="btn sm" id="btnUploadPoster">上传活动图</button></div>
          <div class="muted" id="posterImgMeta" style="font-size:11px;margin-top:4px">${esc(imgMeta)}</div>
          <button type="button" class="btn ghost sm" id="btnResetPoster" style="margin-top:6px;align-self:flex-start">恢复默认活动图</button>
        </div>
        <div class="divider"></div>
        <div class="field"><label>二维码位置（相对底图百分比，左上角起点）</label>
          <div class="inline-nums">
            <div class="field"><label>X %</label><input id="f_qrX" type="number" step="0.1" min="0" max="100"></div>
            <div class="field"><label>Y %</label><input id="f_qrY" type="number" step="0.1" min="0" max="100"></div>
            <div class="field"><label>大小 %</label><input id="f_qrSize" type="number" step="0.1" min="6" max="60"></div>
          </div>
          <div class="row">
            <button type="button" class="btn ghost sm" id="btnQrBottomRight">靠右下角</button>
            <button type="button" class="btn ghost sm" id="btnQrCenterBottom">底部居中</button>
            <button type="button" class="btn ghost sm" id="btnQrDefault">恢复推荐位置</button>
          </div>
        </div>
        <div class="divider"></div>
        <div class="field"><label>邀请人昵称文字</label>
          <label style="font-size:12px"><input type="checkbox" id="f_nameShow"> 在活动图上显示「{昵称} 邀你一起参加」</label>
          <div class="inline-nums">
            <div class="field"><label>X %</label><input id="f_nameX" type="number" step="0.1" min="0" max="100"></div>
            <div class="field"><label>Y %</label><input id="f_nameY" type="number" step="0.1" min="0" max="100"></div>
            <div class="field"><label>字号 %</label><input id="f_nameFont" type="number" step="0.1" min="1" max="12"></div>
          </div>
        </div>
        <div class="divider"></div>
        <div class="field"><label>实时效果预览</label>
          <div class="mini-preview"><img id="posterPreviewImg" alt="海报预览"></div>
          <div class="muted" id="posterSizeInfo" style="font-size:11px;text-align:center;margin-top:6px">正在生成预览...</div>
        </div>
      </div>
    </div>`;
  openModal(a ? '编辑活动' : '新建活动', html, async () => {
    const body = {
      name: $('#f_name').value.trim(), start_time: dt($('#f_start').value), end_time: dt($('#f_end').value),
      status: Number(v.status ?? 1), bind_mode: $('#f_bind').value,
      valid_days: Number($('#f_days').value), max_invites_per_day: Number($('#f_limit').value),
      validity_rules: { phone: $('#f_phone').checked, childProfile: $('#f_child').checked, visit: $('#f_visit').checked },
      rank_reward_enabled: true, rules_text: $('#f_text').value,
      poster_config: posterCfg
    };
    if (a) await api(`${BASE}/activities/${a.id}`, { method: 'PUT', body });
    else await api(`${BASE}/activities`, { method: 'POST', body });
    toast('已保存，家长端分享海报已同步更新'); await loadActivities();
  }, { wide: true });

  function syncBoxes() {
    const q = posterCfg.qr, n = posterCfg.name;
    const ratio = (posterCfg.width || 977) / (posterCfg.height || 1610);
    const qb = $('#qrBox');
    qb.style.left = q.xPct + '%'; qb.style.top = q.yPct + '%';
    qb.style.width = q.sizePct + '%'; qb.style.height = (q.sizePct * ratio) + '%';
    const nb = $('#nameBox');
    nb.style.display = n.show ? 'flex' : 'none';
    nb.style.left = n.xPct + '%'; nb.style.top = Math.max(0, n.yPct - 6) + '%';
    nb.style.width = '60%'; nb.style.height = (n.fontPct * 1.5 * ratio) + '%';
    $('#f_qrX').value = q.xPct; $('#f_qrY').value = q.yPct; $('#f_qrSize').value = q.sizePct;
    $('#f_nameShow').checked = n.show;
    $('#f_nameX').value = n.xPct; $('#f_nameY').value = n.yPct; $('#f_nameFont').value = n.fontPct;
  }
  let previewTimer = null, previewUrl = '';
  async function refreshPreview() {
    try {
      const d = await api(`${BASE}/activities/poster-preview`, {
        method: 'POST',
        body: { poster_config: posterCfg, nickname: $('#f_name').value.trim() || '安安妈妈' }
      });
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(new Blob([d.posterSvg], { type: 'image/svg+xml;charset=utf-8' }));
      $('#posterPreviewImg').src = previewUrl;
      $('#posterSizeInfo').textContent = `底图 ${d.width}×${d.height} · 二维码 ${d.layout.qr.x},${d.layout.qr.y} / ${d.layout.qr.size}px`;
    } catch (e) { $('#posterSizeInfo').textContent = '预览生成失败，请检查活动图'; }
  }
  function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(refreshPreview, 260); }

  function bindDrag(el, target, isQr) {
    let start = null;
    el.addEventListener('pointerdown', e => {
      const stage = $('#posterStage').getBoundingClientRect();
      if (isQr && e.target.id === 'qrHandle') {
        start = { type: 'resize', x: e.clientX, y: e.clientY, size: target.sizePct, w: stage.width };
      } else {
        start = { type: 'move', x: e.clientX, y: e.clientY, xPct: target.xPct, yPct: target.yPct, w: stage.width, h: stage.height };
      }
      try { el.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
    });
    el.addEventListener('pointermove', e => {
      if (!start) return;
      if (start.type === 'resize') {
        const d = Math.max(e.clientX - start.x, e.clientY - start.y);
        target.sizePct = Math.max(6, Math.min(60, +(start.size + d / start.w * 100).toFixed(2)));
      } else {
        const maxX = isQr ? Math.max(0, 100 - target.sizePct) : 90;
        target.xPct = Math.max(0, Math.min(maxX, +(start.xPct + (e.clientX - start.x) / start.w * 100).toFixed(2)));
        target.yPct = Math.max(0, Math.min(100, +(start.yPct + (e.clientY - start.y) / start.h * 100).toFixed(2)));
      }
      syncBoxes(); schedulePreview();
    });
    const end = () => { start = null; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }

  syncBoxes();
  bindDrag($('#qrBox'), posterCfg.qr, true);
  bindDrag($('#nameBox'), posterCfg.name, false);
  $('#f_qrX').oninput = () => { posterCfg.qr.xPct = Math.max(0, Math.min(100 - posterCfg.qr.sizePct, Number($('#f_qrX').value) || 0)); syncBoxes(); schedulePreview(); };
  $('#f_qrY').oninput = () => { posterCfg.qr.yPct = Math.max(0, Math.min(100, Number($('#f_qrY').value) || 0)); syncBoxes(); schedulePreview(); };
  $('#f_qrSize').oninput = () => { posterCfg.qr.sizePct = Math.max(6, Math.min(60, Number($('#f_qrSize').value) || 6)); syncBoxes(); schedulePreview(); };
  $('#f_nameShow').onchange = () => { posterCfg.name.show = $('#f_nameShow').checked; syncBoxes(); schedulePreview(); };
  $('#f_nameX').oninput = () => { posterCfg.name.xPct = Math.max(0, Math.min(90, Number($('#f_nameX').value) || 0)); syncBoxes(); schedulePreview(); };
  $('#f_nameY').oninput = () => { posterCfg.name.yPct = Math.max(0, Math.min(100, Number($('#f_nameY').value) || 0)); syncBoxes(); schedulePreview(); };
  $('#f_nameFont').oninput = () => { posterCfg.name.fontPct = Math.max(1, Math.min(12, Number($('#f_nameFont').value) || 1)); syncBoxes(); schedulePreview(); };
  $('#f_name').oninput = schedulePreview;
  $('#btnQrBottomRight').onclick = () => { posterCfg.qr.xPct = +(98 - posterCfg.qr.sizePct).toFixed(2); posterCfg.qr.yPct = +(98 - posterCfg.qr.sizePct * (posterCfg.width || 977) / (posterCfg.height || 1610)).toFixed(2); syncBoxes(); schedulePreview(); };
  $('#btnQrCenterBottom').onclick = () => { posterCfg.qr.xPct = +((100 - posterCfg.qr.sizePct) / 2).toFixed(2); posterCfg.qr.yPct = +(95 - posterCfg.qr.sizePct * (posterCfg.width || 977) / (posterCfg.height || 1610)).toFixed(2); syncBoxes(); schedulePreview(); };
  $('#btnQrDefault').onclick = () => { posterCfg.qr = { ...DEFAULT_POSTER.qr }; syncBoxes(); schedulePreview(); };
  $('#btnUploadPoster').onclick = async () => {
    const file = $('#f_posterFile').files[0];
    if (!file) return toast('请先选择要上传的活动图');
    const fd = new FormData(); fd.append('file', file);
    const btn = $('#btnUploadPoster'); btn.disabled = true; btn.textContent = '上传中...';
    try {
      const res = await fetch(`${BASE}/activities/poster-upload`, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN }, body: fd });
      const j = await res.json();
      if (j.code !== 0) throw new Error(j.msg || '上传失败');
      posterCfg.image = j.data.url;
      posterCfg.width = j.data.width || posterCfg.width;
      posterCfg.height = j.data.height || posterCfg.height;
      $('#posterBaseImg').src = j.data.url;
      $('#posterImgMeta').textContent = `当前：自定义活动图 ${posterCfg.width}×${posterCfg.height}`;
      syncBoxes(); await refreshPreview();
      toast('活动图已上传，请拖动橙色框设定二维码位置');
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; btn.textContent = '上传活动图'; }
  };
  $('#btnResetPoster').onclick = () => {
    posterCfg.image = null; posterCfg.width = DEFAULT_POSTER.width; posterCfg.height = DEFAULT_POSTER.height;
    posterCfg.qr = { ...DEFAULT_POSTER.qr }; posterCfg.name = { ...DEFAULT_POSTER.name };
    $('#posterBaseImg').src = '/assets/poster-base.jpg';
    $('#posterImgMeta').textContent = '当前：默认品牌活动图 977×1610';
    $('#f_posterFile').value = '';
    syncBoxes(); schedulePreview();
  };
  schedulePreview();
}

// 奖励规则
PANEL_LOADERS.rules = async function loadRules() {
  const [d, acts] = await Promise.all([api(BASE + '/rules'), loadActivities(false)]);
  const aid = $('#ruleActivityFilter') ? Number($('#ruleActivityFilter').value || 0) : 0;
  const list = aid ? d.list.filter(r => r.activity_id === aid) : d.list;
  const nameOf = id => (STATE.activities.find(a => a.id === id) || {}).name || id;
  $('#panel-rules').innerHTML = `
    <section class="card"><div class="row"><h2>奖励规则（${list.length}）</h2>
      <select id="ruleActivityFilter" style="border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:12px">
        <option value="0">全部活动</option>${STATE.activities.map(a => `<option value="${a.id}" ${aid === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
      </select>
      <button class="btn right" id="btnNewRule">+ 新建规则</button></div>
      ${table(['ID', '活动', '规则', '触发', '奖励类型', '发放方式', '库存/已发', '操作'], list.map(r => [
        r.id, esc(nameOf(r.activity_id)), esc(r.name), `${esc(r.trigger_type)}${r.threshold ? ' / ' + r.threshold + '人' : ''}`,
        `<span class="badge teal">${esc(r.reward_type)}</span>`, esc(r.issue_mode),
        `${r.stock ?? '不限'} / ${r.issued_count}`,
        `<button class="btn ghost sm rule-edit" data-id="${r.id}">编辑</button>`
      ]))}
    </section>`;
  $('#ruleActivityFilter').onchange = loadRules;
  $('#btnNewRule').onclick = () => ruleForm();
  document.querySelectorAll('.rule-edit').forEach(b => b.onclick = () => ruleForm(d.list.find(r => r.id === Number(b.dataset.id))));
};

function ruleForm(r = null) {
  const v = r || { activity_id: STATE.activities[0] ? STATE.activities[0].id : '', name: '', trigger_type: 'PER_VALID_INVITE', threshold: '', reward_type: 'COUPON', issue_mode: 'AUTO', amount_fen: 0, stock: '', reward_payload: { title: '托育课程礼券', count: 1 }, custom_schema: null };
  const html = `
    <div class="grid2"><div class="field"><label>所属活动</label><select id="r_act">${STATE.activities.map(a => `<option value="${a.id}" ${Number(v.activity_id) === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>
    <div class="field"><label>规则名称</label><input id="r_name" value="${esc(v.name)}"></div></div>
    <div class="grid3">
      <div class="field"><label>触发方式</label><select id="r_trigger">${['PER_VALID_INVITE', 'TIER_CUMULATIVE', 'ONE_TIME', 'RANK_REWARD'].map(x => `<option ${v.trigger_type === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="field"><label>阈值(人数/名次)</label><input id="r_threshold" type="number" value="${esc(v.threshold ?? '')}"></div>
      <div class="field"><label>发放方式</label><select id="r_mode">${['AUTO', 'MANUAL', 'HYBRID'].map(x => `<option ${v.issue_mode === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
    </div>
    <div class="grid3">
      <div class="field"><label>奖励类型</label><select id="r_type">${['COUPON', 'LESSON', 'POINTS', 'CASH', 'PHYSICAL', 'CUSTOM'].map(x => `<option ${v.reward_type === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="field"><label>成本折算(分)</label><input id="r_amount" type="number" value="${v.amount_fen || 0}"></div>
      <div class="field"><label>库存</label><input id="r_stock" type="number" value="${esc(v.stock ?? '')}"></div>
    </div>
    <div class="field"><label>奖励配置 JSON（COUPON/LESSON/POINTS/CASH/PHYSICAL/CUSTOM 参数）</label><textarea id="r_payload" rows="3">${esc(JSON.stringify(v.reward_payload, null, 2))}</textarea></div>
    <div class="field"><label>CUSTOM 自定义表单 Schema（可选 JSON）</label><textarea id="r_schema" rows="2">${esc(v.custom_schema ? JSON.stringify(v.custom_schema, null, 2) : '')}</textarea></div>`;
  openModal(r ? '编辑奖励规则' : '新建奖励规则', html, async () => {
    let payload, schema;
    try { payload = JSON.parse($('#r_payload').value); } catch { throw new Error('奖励配置不是合法 JSON'); }
    try { schema = $('#r_schema').value.trim() ? JSON.parse($('#r_schema').value) : null; } catch { throw new Error('Schema 不是合法 JSON'); }
    const body = {
      activity_id: Number($('#r_act').value), name: $('#r_name').value.trim(),
      trigger_type: $('#r_trigger').value, threshold: $('#r_threshold').value ? Number($('#r_threshold').value) : null,
      reward_type: $('#r_type').value, issue_mode: $('#r_mode').value,
      amount_fen: Number($('#r_amount').value), stock: $('#r_stock').value ? Number($('#r_stock').value) : null,
      reward_payload: payload, custom_schema: schema, status: 1
    };
    if (r) await api(`${BASE}/rules/${r.id}`, { method: 'PUT', body });
    else await api(`${BASE}/rules`, { method: 'POST', body });
    toast('规则已保存'); await loadRules();
  });
}

// 二维码
PANEL_LOADERS.qrcodes = async function loadQrcodes() {
  const d = await api(BASE + '/qrcodes?limit=50');
  await loadActivities(false);
  $('#panel-qrcodes').innerHTML = `
    <section class="card"><div class="row"><h2>渠道二维码（${d.total}）</h2><button class="btn right" id="btnBatchQr">批量生成</button></div>
      ${table(['ID', '邀请人', '场景值', '扫码', '授权', '状态', '链接'], d.list.map(q => [
        q.id, esc(q.nickname || ('用户' + q.inviter_uid)), esc(q.scene_str), q.scan_count, q.authorize_count,
        `<span class="badge ${q.status === 1 ? 'green' : 'gray'}">${q.status === 1 ? '有效' : '已停用'}</span>`,
        `<a href="/c.html?scene=${encodeURIComponent(q.scene_str)}" target="_blank">打开</a>`
      ]))}
    </section>`;
  $('#btnBatchQr').onclick = () => {
    openModal('批量生成渠道二维码', `
      <div class="field"><label>活动</label><select id="q_act">${STATE.activities.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></div>
      <div class="field"><label>邀请人 UID 列表（逗号分隔）</label><input id="q_uids" placeholder="1,2,3"></div>`,
      async () => {
        const uids = $('#q_uids').value.split(/[,，\s]+/).filter(Boolean).map(Number);
        const res = await api(`${BASE}/qrcodes/batch`, { method: 'POST', body: { activityId: Number($('#q_act').value), uids } });
        toast(`已生成/复用 ${res.created} 张二维码`); await loadQrcodes();
      });
  };
};

// 邀请关系
PANEL_LOADERS.relations = async function loadRelations() {
  const qs = new URLSearchParams({ limit: '50' });
  if ($('#relStatus') && $('#relStatus').value) qs.set('validStatus', $('#relStatus').value);
  const d = await api(`${BASE}/relations?${qs}`);
  $('#panel-relations').innerHTML = `
    <section class="card"><div class="row"><h2>邀请关系（${d.total}）</h2>
      <select id="relStatus" style="border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:12px">
        <option value="">全部状态</option>${['PENDING', 'VALID', 'INVALID', 'REVOKED'].map(s => `<option ${qs.get('validStatus') === s ? 'selected' : ''}>${s}</option>`).join('')}
      </select></div>
      ${table(['ID', '被邀请人', '上级邀请人', '绑定模式', '状态', '绑定时间', '操作'], d.list.map(r => [
        r.id, `${esc(r.invitee_nickname || ('用户' + r.invitee_uid))} <span class="muted">${esc(r.invitee_phone || '')}</span>`,
        `${esc(r.inviter_nickname || ('用户' + r.inviter_uid))} <span class="muted">${esc(r.inviter_phone || '')}</span>`,
        esc(r.bind_mode),
        `<span class="badge ${r.valid_status === 'VALID' ? 'green' : r.valid_status === 'PENDING' ? '' : 'gray'}">${r.valid_status}</span>`,
        esc(r.bind_time),
        `<button class="btn ghost sm rel-bind" data-id="${r.id}">修正上级</button>
         ${r.valid_status === 'VALID' ? `<button class="btn ghost sm rel-revoke" data-id="${r.id}">撤销</button>` : ''}`
      ]))}
    </section>`;
  $('#relStatus').onchange = loadRelations;
  document.querySelectorAll('.rel-bind').forEach(b => b.onclick = () => {
    const rel = d.list.find(x => x.id === Number(b.dataset.id));
    openModal('人工修正上级', `<p class="muted">被邀请人：${esc(rel.invitee_nickname || rel.invitee_uid)}</p>
      <div class="field"><label>新的邀请人 UID</label><input id="rb_uid" type="number" value="${rel.inviter_uid}"></div>
      <div class="field"><label>修正原因（必填，写入审计日志）</label><input id="rb_reason"></div>`,
      async () => {
        await api(`${BASE}/relations/${rel.id}/bind`, { method: 'PUT', body: { inviter_uid: Number($('#rb_uid').value), reason: $('#rb_reason').value } });
        toast('已修正并记录审计日志'); await loadRelations();
      });
  });
  document.querySelectorAll('.rel-revoke').forEach(b => b.onclick = async () => {
    const reason = prompt('撤销原因（将同步冲正已发奖励）：', '后台判定无效邀请');
    if (!reason) return;
    const res = await api(`${BASE}/relations/${b.dataset.id}/revoke`, { method: 'POST', body: { reason } });
    toast(`已撤销并冲正 ${res.revokedRecords} 条奖励`); await loadRelations();
  });
};

// 奖励审核
PANEL_LOADERS.rewards = async function loadRewards() {
  const qs = new URLSearchParams({ limit: '50' });
  if ($('#rwStatus') && $('#rwStatus').value) qs.set('status', $('#rwStatus').value);
  const d = await api(`${BASE}/rewards?${qs}`);
  const map = { ISSUED: ['已发放', 'green'], PENDING_REVIEW: ['待审核', ''], REJECTED: ['已驳回', 'red'], FAILED: ['失败', 'red'], REVOKED: ['已冲正', 'gray'], ISSUING: ['发放中', 'teal'] };
  $('#panel-rewards').innerHTML = `
    <section class="card"><div class="row"><h2>奖励发放流水（${d.total}）</h2>
      <select id="rwStatus" style="border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:12px">
        <option value="">全部状态</option>${['PENDING_REVIEW', 'ISSUED', 'REJECTED', 'FAILED', 'REVOKED'].map(s => `<option ${qs.get('status') === s ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
      <button class="btn ghost sm right" id="btnBatchApprove">批量通过待审</button></div>
      ${table(['ID', '邀请人', '规则', '类型', '状态', '履约凭证', '操作'], d.list.map(r => {
        const [lab, cls] = map[r.status] || [r.status, 'gray'];
        return [r.id, esc(r.inviter_nickname || ('用户' + r.inviter_uid)), esc(r.rule_name || ''),
          `<span class="badge teal">${esc(r.reward_type)}</span>`, `<span class="badge ${cls}">${lab}</span>`,
          esc(r.fulfillment_proof || '-'),
          `${r.status === 'PENDING_REVIEW' || r.status === 'FAILED' ? `<button class="btn sm rw-approve" data-id="${r.id}">通过/发放</button> <button class="btn ghost sm rw-reject" data-id="${r.id}">驳回</button>` : ''}
           ${r.status === 'ISSUED' ? `<button class="btn ghost sm rw-revoke" data-id="${r.id}">冲正</button>` : ''}`];
      }))}
    </section>`;
  $('#rwStatus').onchange = loadRewards;
  document.querySelectorAll('.rw-approve').forEach(b => b.onclick = async () => {
    await api(`${BASE}/rewards/${b.dataset.id}/approve`, { method: 'POST', body: { remark: '后台审核通过' } });
    toast('已发放'); await loadRewards();
  });
  document.querySelectorAll('.rw-reject').forEach(b => b.onclick = async () => {
    const remark = prompt('驳回原因：', '不符合活动条件');
    if (!remark) return;
    await api(`${BASE}/rewards/${b.dataset.id}/reject`, { method: 'POST', body: { remark } });
    toast('已驳回'); await loadRewards();
  });
  document.querySelectorAll('.rw-revoke').forEach(b => b.onclick = async () => {
    const reason = prompt('冲正原因：', '后台复核撤销');
    if (!reason) return;
    await api(`${BASE}/rewards/${b.dataset.id}/revoke`, { method: 'POST', body: { reason } });
    toast('已冲正'); await loadRewards();
  });
  $('#btnBatchApprove').onclick = async () => {
    const pending = d.list.filter(x => x.status === 'PENDING_REVIEW').map(x => x.id);
    if (!pending.length) return toast('当前没有待审核记录');
    const res = await api(`${BASE}/rewards/batch-approve`, { method: 'POST', body: { ids: pending, remark: '批量审核通过' } });
    toast(`成功 ${res.results.filter(x => x.status === 'ok').length} 条`); await loadRewards();
  };
};

// 微信配置
PANEL_LOADERS.wechat = async function loadWechat() {
  const c = await api(BASE + '/wechat/config');
  $('#panel-wechat').innerHTML = `
    <section class="card" style="max-width:680px">
      <h2>认证服务号配置</h2>
      <div class="tip">当前：${c.mockMode ? '<b>演示模式</b>（无需真实公众号即可跑通全流程）；填写 AppID 与 AppSecret 后重启服务进入微信正式模式。' : '<b>微信正式模式</b>'}</div>
      <div class="grid2">
        <div class="field"><label>AppID</label><input id="w_appId" value="${esc(c.appId || '')}"></div>
        <div class="field"><label>AppSecret</label><input id="w_appSecret" value="${esc(c.appSecret || '')}"></div>
        <div class="field"><label>Token</label><input id="w_token" value="${esc(c.token || '')}"></div>
        <div class="field"><label>EncodingAESKey</label><input id="w_aes" value="${esc(c.encodingAESKey || '')}"></div>
        <div class="field"><label>模板消息 ID</label><input id="w_tpl" value="${esc(c.templateId || '')}"></div>
        <div class="field"><label>网页授权回调地址</label><input id="w_redirect" value="${esc(c.oauthRedirectUri || '')}"></div>
      </div>
      <div class="field"><label>服务器回调 URL（填入公众号后台）</label><input readonly value="${esc(c.callbackUrl)}"></div>
      <div class="field"><label>网页授权回调域名（填入公众号后台）</label><input readonly value="${esc(c.oauthCallbackUrl)}"></div>
      <button class="btn" id="btnSaveWx">保存配置</button>
    </section>`;
  $('#btnSaveWx').onclick = async () => {
    await api(BASE + '/wechat/config', { method: 'PUT', body: {
      appId: $('#w_appId').value, appSecret: $('#w_appSecret').value, token: $('#w_token').value,
      encodingAESKey: $('#w_aes').value, templateId: $('#w_tpl').value, oauthRedirectUri: $('#w_redirect').value
    } });
    toast('配置已保存（重启服务生效）');
  };
};

// 风控与日志
PANEL_LOADERS.risk = async function loadRisk() {
  const [r, a, e] = await Promise.all([api(BASE + '/risk/list'), api(BASE + '/audit-logs?limit=30'), api(BASE + '/events?limit=30')]);
  $('#panel-risk').innerHTML = `
    <section class="card"><h2>风控黑名单</h2><div class="row" style="margin-bottom:12px">
      <input id="riskVal" placeholder="用户 UID / openid / 手机号" style="flex:1;border:1px solid var(--line);border-radius:9px;padding:8px 10px;font-size:13px">
      <button class="btn sm" id="btnRiskAdd">加入黑名单</button></div>
      ${r.list.length ? r.list.map(x => `<span class="badge red" style="margin:3px">${esc(x)} <a href="javascript:;" class="risk-remove" data-v="${esc(x)}">×</a></span>`).join('') : '<p class="muted">暂无黑名单</p>'}
    </section>
    <section class="card"><h2>审计日志</h2>${table(['时间', '操作人', '动作', '对象', '原因'], a.list.map(x => [
      esc(x.created_at), esc(x.operator_name || '-'), `<span class="badge gray">${esc(x.action)}</span>`,
      `${esc(x.target_type)}#${esc(x.target_id)}`, esc(x.reason || '-')]))}</section>
    <section class="card"><h2>事件与通知日志</h2>${table(['时间', '事件', '通道', '内容'], e.list.map(x => [
      esc(x.created_at), `<span class="badge teal">${esc(x.event)}</span>`, esc(x.channel), esc(JSON.stringify(x.payload).slice(0, 140))]))}</section>`;
  $('#btnRiskAdd').onclick = async () => {
    const value = $('#riskVal').value.trim();
    if (!value) return toast('请输入值');
    await api(BASE + '/risk/list', { method: 'POST', body: { action: 'add', value } });
    toast('已加入黑名单'); await loadRisk();
  };
  document.querySelectorAll('.risk-remove').forEach(el => el.onclick = async () => {
    await api(BASE + '/risk/list', { method: 'POST', body: { action: 'remove', value: el.dataset.v } });
    toast('已移除'); await loadRisk();
  });
};

$('#btnLogin').onclick = () => login().catch(() => {});
$('#btnLogout').onclick = () => { TOKEN = ''; localStorage.removeItem(TOKEN_KEY); location.reload(); };
(async () => {
  if (TOKEN) { try { await enterAdmin(); return; } catch { TOKEN = ''; localStorage.removeItem(TOKEN_KEY); } }
  $('#loginView').style.display = 'block';
})();
