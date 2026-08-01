// ===========================================
// 调解员训练原型 - 交互逻辑
// 纯前端演示,无后端 / 无 OpenAI API
// 图标通过 ICONS 库 (icons.js) 渲染
// ===========================================

const state = {
  currentView: 'cases',
  currentRound: 1,
  activeNpc: 'consumer',
  transcript: [],
  isPttPressed: false,
  isEvaluatorExpanded: false,
  currentHistoryId: null,
  speakingTimer: null
};

const VIEW_META = {
  cases: { crumb: '剧本库', cta: true },
  history: { crumb: '训练历史', cta: false },
  'case-detail': { crumb: '剧本详情', cta: false },
  'history-detail': { crumb: '训练详情', cta: false },
  training: { crumb: '训练进行中', cta: false }
};

// ===========================================
// 视图切换
// ===========================================
function switchView(viewName, params = {}) {
  state.currentView = viewName;
  const meta = VIEW_META[viewName] || VIEW_META.cases;

  const isTraining = viewName === 'training';
  document.getElementById('main-header').hidden = isTraining;
  document.getElementById('main-body').hidden = isTraining;
  document.getElementById('view-training').classList.toggle('active', isTraining);

  document.querySelectorAll('.view-section').forEach(v => v.classList.remove('active'));
  if (!isTraining) {
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add('active');
  }

  document.getElementById('add-case-btn').hidden = !meta.cta;
  document.getElementById('history-btn').hidden = isTraining || viewName === 'history';
  document.getElementById('breadcrumb-current').textContent = meta.crumb;

  if (isTraining) loadRound(1);
  else stopNpcSpeaking();

  if (viewName === 'history') updateHistoryView(params.caseId);
  if (viewName === 'history-detail' && params.sessionId) loadHistoryDetail(params.sessionId);
  if (viewName === 'case-detail' && params.caseId) loadCaseDetail(params.caseId);

  const body = document.getElementById('main-body');
  if (body) body.scrollTop = 0;
}

function updateHistoryView(filterCaseId) {
  const backRow = document.getElementById('history-back-row');
  const backBtn = document.getElementById('history-back-btn');
  const backLabel = document.getElementById('history-back-label');
  const title = document.getElementById('history-title');
  const subtitle = document.getElementById('history-subtitle');

  if (filterCaseId) {
    const c = DEMO_CASES.find(x => x.case_id === filterCaseId);
    const caseTitle = c ? c.title : '剧本';
    backRow.hidden = false;
    backBtn.dataset.caseId = filterCaseId;
    backLabel.textContent = `返回「${caseTitle}」`;
    title.textContent = `${caseTitle} · 训练历史`;
    subtitle.textContent = '查看该剧本的全部训练记录';
  } else {
    backRow.hidden = true;
    backBtn.dataset.caseId = '';
    title.textContent = '训练历史';
    subtitle.textContent = '回看往期训练记录,复盘对话与评委提示';
  }

  renderHistory(filterCaseId);
}

// ===========================================
// 初始化
// ===========================================
function init() {
  document.getElementById('round-total').textContent = DEMO_CASE_DETAIL.rounds.length;
  renderCases();
  renderHistory();
  bindNavigation();
  bindSpeakerTabs();
  bindPttButton();
  bindRoundButtons();
  bindEvaluatorSheet();
  bindScrollDetection();
}

// ===========================================
// 剧本库渲染
// ===========================================
function renderCases() {
  const grid = document.getElementById('case-grid');
  if (!grid) return;

  if (DEMO_CASES.length === 0) {
    grid.innerHTML = emptyStateHTML(ICONS.document(44), '暂无可用剧本');
    return;
  }

  renderCaseGrid(grid, DEMO_CASES);
}

function caseIconTone(c) {
  if (c.locked) return 'evaluator';
  return c.difficulty === 'beginner' ? 'consumer'
    : c.difficulty === 'advanced' ? 'evaluator'
    : 'primary';
}

function historyCountFor(caseId) {
  return DEMO_HISTORY.filter(h => h.case_id === caseId).length;
}

function renderCaseGrid(grid, list) {
  grid.innerHTML = '';

  list.forEach(c => {
    const card = document.createElement('div');
    card.className = 'case-card' + (c.locked ? ' locked' : '');
    card.dataset.caseId = c.case_id;
    const hCount = historyCountFor(c.case_id);
    card.innerHTML = `
      <div class="case-card-head">
        <div class="case-card-icon ${caseIconTone(c)}">
          ${c.locked ? ICONS.lock(20) : ICONS.briefcase(20)}
        </div>
        <div class="case-card-actions">
          <button class="case-card-icon-btn${c.starred ? ' starred' : ''}" data-action="star" aria-label="收藏">
            ${starIcon(14, c.starred)}
          </button>
          <button class="case-card-icon-btn" data-action="more" aria-label="更多">
            ${ICONS.more(14)}
          </button>
        </div>
      </div>

      <div class="case-card-title">${escapeHtml(c.title)}</div>
      <div class="case-card-summary">${escapeHtml(c.summary)}</div>

      <div class="case-card-meta">
        <span class="case-card-difficulty" data-difficulty="${c.difficulty}">${c.difficulty_label}</span>
        <span class="case-card-meta-item">${ICONS.clock(12)} ${c.estimated_minutes} 分钟</span>
      </div>

      <div class="case-card-npcs">
        ${c.npc_names.map((n, i) => `<span class="npc-avatar-sm ${i === 0 ? 'consumer' : 'operator'}" title="${escapeHtml(n)}">${escapeHtml(n.charAt(0))}</span>`).join('')}
      </div>

      <div class="case-card-footer">
        <button class="case-card-footer-btn" data-action="detail" ${c.locked ? 'disabled' : ''}>
          ${ICONS.info(13)}<span>详情</span>
        </button>
        <button class="case-card-footer-btn" data-action="history" ${c.locked || hCount === 0 ? 'disabled' : ''}>
          ${ICONS.clock(13)}<span>历史</span>${hCount > 0 ? `<span class="footer-btn-badge">${hCount}</span>` : ''}
        </button>
        <button class="case-card-footer-btn primary" data-action="start" ${c.locked ? 'disabled' : ''}>
          ${ICONS.play(12)}<span>开始训练</span>
        </button>
      </div>
    `;

    bindCaseActions(card, c);
    grid.appendChild(card);
  });
}

function bindCaseActions(root, c) {
  const detailBtn = root.querySelector('[data-action="detail"]');
  const startBtn = root.querySelector('[data-action="start"]');
  const historyBtn = root.querySelector('[data-action="history"]');
  const starBtn = root.querySelector('[data-action="star"]');
  const moreBtn = root.querySelector('[data-action="more"]');

  if (starBtn) {
    starBtn.addEventListener('click', e => {
      e.stopPropagation();
      c.starred = !c.starred;
      starBtn.classList.toggle('starred', !!c.starred);
      starBtn.innerHTML = starIcon(14, c.starred);
      showToast(c.starred ? '已加入收藏' : '已取消收藏');
    });
  }
  if (moreBtn) {
    moreBtn.addEventListener('click', e => {
      e.stopPropagation();
      showToast('更多操作开发中');
    });
  }

  if (c.locked) {
    root.addEventListener('click', () => showToast('该剧本即将推出'));
    return;
  }

  if (detailBtn) {
    detailBtn.addEventListener('click', e => {
      e.stopPropagation();
      switchView('case-detail', { caseId: c.case_id });
    });
  }
  if (startBtn) {
    startBtn.addEventListener('click', e => {
      e.stopPropagation();
      switchView('training', { caseId: c.case_id });
    });
  }
  if (historyBtn && !historyBtn.disabled) {
    historyBtn.addEventListener('click', e => {
      e.stopPropagation();
      switchView('history', { caseId: c.case_id });
    });
  }
  root.addEventListener('click', () => switchView('case-detail', { caseId: c.case_id }));
}

function starIcon(size, filled) {
  const fill = filled ? 'currentColor' : 'none';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
}

// ===========================================
// 历史列表
// ===========================================
function renderHistory(filterCaseId) {
  const list = document.getElementById('history-list');
  list.innerHTML = '';

  const filtered = filterCaseId
    ? DEMO_HISTORY.filter(h => h.case_id === filterCaseId)
    : DEMO_HISTORY;

  if (filtered.length === 0) {
    list.innerHTML = emptyStateHTML(ICONS.clock(44), filterCaseId ? '该剧本暂无训练记录' : '暂无训练记录');
    return;
  }

  filtered.forEach(h => {
    const card = document.createElement('div');
    card.className = 'history-card';
    const progressPct = (h.rounds_completed / h.rounds_total) * 100;
    card.innerHTML = `
      <div class="history-card-header">
        <div class="history-card-title">${escapeHtml(h.case_title)}</div>
        <span class="history-status" data-status="${h.status}">${h.status_label}</span>
      </div>
      <div class="history-card-meta">
        <span class="history-meta-item">${ICONS.calendar(13)} ${h.started_at}</span>
        <span class="history-meta-item">${ICONS.clock(13)} ${h.duration_label}</span>
      </div>
      <div class="history-progress-row">
        <span>回合进度</span>
        <div class="history-progress-bar">
          <div class="history-progress-fill" style="width: ${progressPct}%"></div>
        </div>
        <span class="history-progress-value">${h.rounds_completed}/${h.rounds_total}</span>
      </div>
      ${h.final_outcome ? `
        <div class="history-outcome">
          ${ICONS.sparkle(13)}
          <span>${escapeHtml(h.final_outcome)}</span>
        </div>
      ` : ''}
    `;
    card.addEventListener('click', () => switchView('history-detail', { sessionId: h.session_id }));
    list.appendChild(card);
  });
}

// ===========================================
// 剧本详情
// ===========================================
function loadCaseDetail(caseId) {
  const c = DEMO_CASES.find(x => x.case_id === caseId);
  if (!c) return;
  const detail = (DEMO_CASE_DETAIL && DEMO_CASE_DETAIL.case_id === caseId) ? DEMO_CASE_DETAIL : null;
  const content = document.getElementById('case-detail-content');

  const tags = (c.tags || []).map(t =>
    `<span class="case-detail-tag">${ICONS.tag(11)}<span>${escapeHtml(t)}</span></span>`
  ).join('');

  const roundsHtml = detail && detail.rounds && detail.rounds.length > 0
    ? detail.rounds.map(r => `
        <div class="round-item">
          <span class="round-num">${String(r.id).padStart(2, '0')}</span>
          <div class="round-body">
            <div class="round-title">${escapeHtml(r.title)}</div>
            <div class="round-meta">${r.transcript.length} 条对话</div>
          </div>
        </div>
      `).join('')
    : '<div class="sheet-empty">剧本回合详情即将推出</div>';

  content.innerHTML = `
    <section class="case-detail-hero">
      <div class="case-detail-title-row">
        <h1 class="case-detail-title">${escapeHtml(c.title)}</h1>
        <span class="case-card-difficulty" data-difficulty="${c.difficulty}">${c.difficulty_label}</span>
      </div>
      <p class="case-detail-summary">${escapeHtml(c.summary)}</p>
      ${tags ? `<div class="case-detail-tags">${tags}</div>` : ''}
    </section>

    <section class="case-detail-section">
      <div class="detail-section-title">基础信息</div>
      <div class="detail-stats">
        <div class="detail-stat">
          <div class="detail-stat-label">预计时长</div>
          <div class="detail-stat-value">${ICONS.clock(13)} ${c.estimated_minutes} 分钟</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">难度等级</div>
          <div class="detail-stat-value">${c.difficulty_label}</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">参与角色</div>
          <div class="detail-stat-value">${c.npc_names.length} 人</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">对话回合</div>
          <div class="detail-stat-value">${detail ? detail.rounds.length : '--'} 回合</div>
        </div>
      </div>
    </section>

    <section class="case-detail-section">
      <div class="detail-section-title">参与角色</div>
      <div class="npc-list">
        ${c.npc_names.map((n, i) => `
          <div class="npc-list-item">
            <div class="npc-list-avatar ${i === 0 ? 'consumer' : 'operator'}">${escapeHtml(n.charAt(0))}</div>
            <div class="npc-list-info">
              <div class="npc-list-name">${escapeHtml(n)}</div>
              <div class="npc-list-role">${i === 0 ? '消费者方' : '经营者方'}</div>
            </div>
          </div>
        `).join('')}
        <div class="npc-list-item">
          <div class="npc-list-avatar mediator">调</div>
          <div class="npc-list-info">
            <div class="npc-list-name">调解员 (你)</div>
            <div class="npc-list-role">居中协调 · 引导双方</div>
          </div>
        </div>
      </div>
    </section>

    <section class="case-detail-section">
      <div class="detail-section-title">调解流程</div>
      <div class="round-list">${roundsHtml}</div>
    </section>

    ${hasFullScript(caseId) ? `
      <section class="case-detail-section">
        <div class="detail-section-title">剧本原文</div>
        <button class="script-link-btn" id="view-full-script-btn">
          ${ICONS.document(16)}
          <span>查看完整剧本</span>
          ${ICONS.arrowRight(14)}
        </button>
        <p class="script-link-hint">包含案情梳理、角色提示词、调解提纲、司法判例与处罚案例等完整内容</p>
      </section>
    ` : ''}

    <div class="case-detail-cta-wrap">
      <button class="case-detail-cta" id="case-detail-start-btn" ${c.locked ? 'disabled' : ''}>
        ${ICONS.play(14)}
        <span>${c.locked ? '即将推出' : '开始训练'}</span>
      </button>
    </div>
  `;

  const startBtn = document.getElementById('case-detail-start-btn');
  if (startBtn && !c.locked) {
    startBtn.addEventListener('click', () => switchView('training', { caseId: c.case_id }));
  }
  const scriptBtn = document.getElementById('view-full-script-btn');
  if (scriptBtn) scriptBtn.addEventListener('click', () => openScriptViewer(c));
}

function hasFullScript(caseId) {
  return caseId === 'case_art_closure' && typeof FULL_SCRIPT_MD !== 'undefined';
}

function openScriptViewer(caseData) {
  const modal = document.getElementById('script-viewer-modal');
  const body = document.getElementById('script-viewer-body');
  const subtitle = document.getElementById('script-viewer-subtitle');
  if (!modal || !body) return;
  if (subtitle) subtitle.textContent = caseData.title;
  body.innerHTML = `<div class="md-content">${renderMarkdown(FULL_SCRIPT_MD)}</div>`;
  modal.hidden = false;
  setTimeout(() => modal.classList.add('visible'), 10);
  body.scrollTop = 0;
}

function closeScriptViewer() {
  const modal = document.getElementById('script-viewer-modal');
  if (!modal) return;
  modal.classList.remove('visible');
  setTimeout(() => { modal.hidden = true; }, 180);
}

// ===========================================
// 导入剧本 Modal
// ===========================================
const SAMPLE_CASE_JSON = {
  case_id: 'case_sample_001',
  title: '剧本标题 (示例)',
  summary: '简要描述纠纷背景、争议焦点及涉及的法律关系。',
  difficulty: 'intermediate',
  difficulty_label: '中级',
  estimated_minutes: 20,
  tags: ['标签1', '标签2'],
  npc_names: ['消费者姓名', '经营者名称'],
  rounds: [
    {
      id: 1,
      title: '开场导入与事实核查',
      transcript: [
        { role: 'instruction', round: 1, text: '[调解员指令] 请消费者陈述诉求。' },
        { role: 'consumer', round: 1, text: '消费者发言内容...' },
        { role: 'operator', round: 1, text: '经营者回应内容...' }
      ]
    }
  ],
  evaluator_hints: [
    { round: 1, severity: 'info', message: '提示信息示例' }
  ]
};

function openAddCaseModal() {
  const modal = document.getElementById('add-case-modal');
  const code = document.getElementById('modal-sample-code');
  if (code) code.textContent = JSON.stringify(SAMPLE_CASE_JSON, null, 2);
  if (modal) {
    modal.hidden = false;
    setTimeout(() => modal.classList.add('visible'), 10);
  }
}

function closeAddCaseModal() {
  const modal = document.getElementById('add-case-modal');
  if (!modal) return;
  modal.classList.remove('visible');
  setTimeout(() => { modal.hidden = true; }, 180);
}

function handleImportJsonFile(file) {
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const data = JSON.parse(e.target.result);
      if (!data.case_id || !data.title) {
        showToast('JSON 缺少必要字段 (case_id, title)');
        return;
      }
      if (DEMO_CASES.find(c => c.case_id === data.case_id)) {
        showToast(`剧本 "${data.title}" 已存在`);
        return;
      }
      DEMO_CASES.unshift(data);
      renderCases();
      closeAddCaseModal();
      showToast(`已导入剧本: ${data.title}`);
    } catch (err) {
      showToast('JSON 解析失败: ' + err.message);
    }
  };
  reader.readAsText(file);
}

// ===========================================
// 历史详情
// ===========================================
function loadHistoryDetail(sessionId) {
  state.currentHistoryId = sessionId;
  const detail = DEMO_HISTORY_DETAIL;
  const content = document.getElementById('history-detail-content');

  content.innerHTML = `
    <div class="detail-header">
      <div class="detail-header-row">
        <h1 class="detail-title">${escapeHtml(detail.case_title)}</h1>
      </div>
      <div class="detail-stats">
        <div class="detail-stat">
          <div class="detail-stat-label">开始时间</div>
          <div class="detail-stat-value">${detail.started_at}</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">结束时间</div>
          <div class="detail-stat-value">${detail.ended_at}</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">训练时长</div>
          <div class="detail-stat-value">${detail.duration_label}</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">回合进度</div>
          <div class="detail-stat-value">${detail.rounds_completed}/${detail.rounds_total}</div>
        </div>
      </div>
      ${detail.final_outcome ? `
        <div class="detail-outcome">
          ${ICONS.sparkle(15)}
          <span>${escapeHtml(detail.final_outcome)}</span>
        </div>
      ` : ''}
    </div>

    <div class="detail-section">
      <div class="detail-section-title">对话记录</div>
      <div class="transcript-list">
        ${detail.transcript.map(t => transcriptItemHTML(t)).join('')}
      </div>
    </div>
  `;
}

function transcriptItemHTML(item) {
  if (item.role === 'instruction') {
    return `
      <div class="transcript-item instruction">
        <div class="transcript-bubble">${escapeHtml(item.text)}</div>
      </div>
    `;
  }
  return `
    <div class="transcript-item ${item.role}">
      <div class="transcript-meta">
        <span class="transcript-role">${getRoleLabel(item.role)}</span>
        <span class="transcript-round">回合 ${item.round}</span>
      </div>
      <div class="transcript-bubble">${escapeHtml(item.text)}</div>
    </div>
  `;
}

// ===========================================
// 回合管理
// ===========================================
function loadRound(roundNum) {
  const roundData = DEMO_CASE_DETAIL.rounds.find(r => r.id === roundNum);
  if (!roundData) return;

  state.currentRound = roundNum;
  state.transcript = roundData.transcript;
  stopNpcSpeaking();

  document.getElementById('round-current').textContent = roundNum;
  document.getElementById('round-title').textContent = roundData.title;

  renderTranscript();
  updateEvaluatorHints();

  document.getElementById('back-btn').disabled = (roundNum === 1);
  document.getElementById('next-btn').disabled = (roundNum >= DEMO_CASE_DETAIL.rounds.length);

  scrollToBottom();
}

function nextRound() {
  if (state.currentRound < DEMO_CASE_DETAIL.rounds.length) loadRound(state.currentRound + 1);
}

function prevRound() {
  if (state.currentRound > 1) loadRound(state.currentRound - 1);
}

// ===========================================
// 字幕渲染
// ===========================================
function renderTranscript() {
  const list = document.getElementById('transcript-list');
  list.innerHTML = '';
  state.transcript.forEach(item => {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = transcriptItemHTML(item);
    list.appendChild(wrapper.firstElementChild);
  });
}

function getRoleLabel(role) {
  const labels = {
    mediator: '调解员',
    consumer: '消费者',
    operator: '经营者',
    evaluator: '评委提示',
    instruction: '操作提示'
  };
  return labels[role] || role;
}

// ===========================================
// 导航绑定
// ===========================================
function bindNavigation() {
  document.getElementById('back-to-cases').addEventListener('click', () => switchView('cases'));
  document.getElementById('back-to-history').addEventListener('click', () => switchView('history'));
  document.getElementById('back-to-cases-from-detail').addEventListener('click', () => switchView('cases'));
  document.getElementById('export-btn').addEventListener('click', () => showToast('已导出对话记录 (JSON)'));

  document.querySelectorAll('.breadcrumb-item.clickable').forEach(el => {
    el.addEventListener('click', () => switchView(el.dataset.nav));
  });

  document.getElementById('add-case-btn').addEventListener('click', openAddCaseModal);
  document.getElementById('history-btn').addEventListener('click', () => switchView('history'));
  document.getElementById('history-back-btn').addEventListener('click', () => {
    const caseId = document.getElementById('history-back-btn').dataset.caseId;
    if (caseId) switchView('case-detail', { caseId });
    else switchView('cases');
  });
  document.getElementById('add-case-modal-close').addEventListener('click', closeAddCaseModal);
  document.getElementById('add-case-modal').addEventListener('click', e => {
    if (e.target.id === 'add-case-modal') closeAddCaseModal();
  });

  document.getElementById('script-viewer-close').addEventListener('click', closeScriptViewer);
  document.getElementById('script-viewer-modal').addEventListener('click', e => {
    if (e.target.id === 'script-viewer-modal') closeScriptViewer();
  });

  document.getElementById('add-case-copy-btn').addEventListener('click', () => {
    const text = JSON.stringify(SAMPLE_CASE_JSON, null, 2);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text)
        .then(() => showToast('已复制示例到剪贴板'))
        .catch(() => showToast('复制失败,请手动选择'));
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); showToast('已复制示例到剪贴板'); }
      catch { showToast('复制失败'); }
      document.body.removeChild(ta);
    }
  });

  document.getElementById('add-case-file-input').addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    if (file) handleImportJsonFile(file);
    e.target.value = '';
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!document.getElementById('script-viewer-modal').hidden) closeScriptViewer();
    else if (!document.getElementById('add-case-modal').hidden) closeAddCaseModal();
  });
}

// ===========================================
// Speaker Tabs
// ===========================================
function bindSpeakerTabs() {
  document.querySelectorAll('.speaker-tab').forEach(tab => {
    tab.addEventListener('click', () => switchActiveNpc(tab.dataset.npc));
  });
}

function switchActiveNpc(npc) {
  if (state.activeNpc === npc) return;
  state.activeNpc = npc;
  stopNpcSpeaking();

  document.querySelectorAll('.speaker-tab').forEach(t => {
    const isActive = t.dataset.npc === npc;
    t.classList.toggle('active', isActive);
    t.setAttribute('aria-selected', isActive);
  });

  showToast(`已切换至${npc === 'consumer' ? '消费者发言' : '经营者回应'}`);
}

// ===========================================
// PTT
// ===========================================
function bindPttButton() {
  const btn = document.getElementById('ptt-button');
  btn.addEventListener('mousedown', startPtt);
  btn.addEventListener('mouseup', endPtt);
  btn.addEventListener('mouseleave', endPtt);
  btn.addEventListener('touchstart', e => { e.preventDefault(); startPtt(); });
  btn.addEventListener('touchend', e => { e.preventDefault(); endPtt(); });
  btn.addEventListener('touchcancel', endPtt);
}

function startPtt() {
  if (state.isPttPressed) return;
  state.isPttPressed = true;
  const btn = document.getElementById('ptt-button');
  btn.classList.add('pressed');
  btn.querySelector('.ptt-label').textContent = '正在录音...';
}

function endPtt() {
  if (!state.isPttPressed) return;
  state.isPttPressed = false;
  const btn = document.getElementById('ptt-button');
  btn.classList.remove('pressed');
  btn.querySelector('.ptt-label').textContent = '按住 说话';
  simulateNpcSpeaking(state.activeNpc);
}

// ===========================================
// 通话舞台 - 模拟 NPC 说话动画
// ===========================================
function simulateNpcSpeaking(npc) {
  if (!npc) return;
  stopNpcSpeaking();

  const participant = document.getElementById(`participant-${npc}`);
  if (!participant) return;

  participant.classList.add('speaking');
  const statusText = participant.querySelector('.status-text');
  if (statusText) {
    statusText.textContent = '正在说话...';
    statusText.dataset.state = 'speaking';
  }

  state.speakingTimer = setTimeout(() => {
    participant.classList.remove('speaking');
    if (statusText) {
      statusText.textContent = '已连接';
      statusText.dataset.state = 'idle';
    }
    state.speakingTimer = null;
  }, 4000);
}

function stopNpcSpeaking() {
  if (state.speakingTimer) {
    clearTimeout(state.speakingTimer);
    state.speakingTimer = null;
  }
  document.querySelectorAll('.participant').forEach(el => {
    el.classList.remove('speaking');
    const text = el.querySelector('.status-text');
    if (text) {
      text.textContent = '已连接';
      text.dataset.state = 'idle';
    }
  });
}

// ===========================================
// 回合按钮
// ===========================================
function bindRoundButtons() {
  document.getElementById('next-btn').addEventListener('click', nextRound);
  document.getElementById('back-btn').addEventListener('click', prevRound);
}

// ===========================================
// 评委提示
// ===========================================
function bindEvaluatorSheet() {
  const handle = document.getElementById('sheet-handle');
  const sheet = document.getElementById('evaluator-sheet');
  handle.addEventListener('click', () => {
    state.isEvaluatorExpanded = !state.isEvaluatorExpanded;
    sheet.classList.toggle('expanded', state.isEvaluatorExpanded);
  });
}

function updateEvaluatorHints() {
  const hints = DEMO_CASE_DETAIL.evaluator_hints.filter(h => h.round === state.currentRound);
  const body = document.getElementById('sheet-body');
  body.innerHTML = '';

  if (hints.length === 0) {
    body.innerHTML = '<div class="sheet-empty">当前回合暂无提示</div>';
  } else {
    hints.forEach(h => {
      const div = document.createElement('div');
      div.className = 'evaluator-hint';
      div.innerHTML = `
        <span class="hint-badge">${h.severity === 'warn' ? '提示' : (h.severity === 'critical' ? '重要' : '信息')}</span>
        <span class="hint-message">${escapeHtml(h.message)}</span>
        <button class="hint-close" aria-label="关闭提示">${ICONS.x(14)}</button>
      `;
      div.querySelector('.hint-close').addEventListener('click', e => {
        e.stopPropagation();
        div.style.display = 'none';
        updateHintCount();
      });
      body.appendChild(div);
    });
  }
  updateHintCount();
}

function updateHintCount() {
  const visible = Array.from(document.querySelectorAll('.evaluator-hint'))
    .filter(h => h.style.display !== 'none').length;
  document.getElementById('hint-count').textContent = visible;
}

// ===========================================
// 滚动
// ===========================================
function bindScrollDetection() {
  const panel = document.getElementById('transcript-panel');
  const btn = document.getElementById('scroll-to-bottom');
  if (!panel || !btn) return;
  panel.addEventListener('scroll', () => {
    const isAtBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 50;
    btn.classList.toggle('visible', !isAtBottom);
  });
  btn.addEventListener('click', scrollToBottom);
}

function scrollToBottom() {
  const panel = document.getElementById('transcript-panel');
  if (!panel) return;
  setTimeout(() => panel.scrollTo({ top: panel.scrollHeight, behavior: 'smooth' }), 100);
}

// ===========================================
// 工具
// ===========================================
function showToast(message) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 1500);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ===========================================
// 简易 Markdown 渲染器 (适配本剧本格式)
// 支持: # ## ### 标题, **粗体**, *斜体*, - 列表, > 引用, --- 分隔线, [text](url) 链接
// ===========================================
function renderMarkdown(md) {
  if (!md) return '';
  md = md.replace(/\\([\\`*_{}[\]()#+\-.!>])/g, '$1');

  const lines = md.split(/\r?\n/);
  const html = [];
  let listStack = [];
  let paraBuf = [];
  let blockquoteBuf = [];

  const flushPara = () => {
    if (paraBuf.length) {
      html.push('<p>' + inlineFormat(paraBuf.join(' ').trim()) + '</p>');
      paraBuf = [];
    }
  };
  const closeLists = () => {
    while (listStack.length) {
      html.push('</li></' + listStack[listStack.length - 1] + '>');
      listStack.pop();
    }
  };
  const flushBlockquote = () => {
    if (blockquoteBuf.length) {
      const inner = blockquoteBuf.map(t => '<p>' + inlineFormat(t) + '</p>').join('');
      html.push('<blockquote>' + inner + '</blockquote>');
      blockquoteBuf = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      flushPara();
      closeLists();
      flushBlockquote();
      continue;
    }

    if (/^---+$/.test(line)) {
      flushPara();
      closeLists();
      flushBlockquote();
      html.push('<hr>');
      continue;
    }

    let m;
    if ((m = line.match(/^#{1,6}\s+(.+)$/))) {
      flushPara();
      closeLists();
      flushBlockquote();
      const level = line.match(/^#+/)[0].length;
      html.push('<h' + level + '>' + inlineFormat(m[1]) + '</h' + level + '>');
      continue;
    }

    if ((m = line.match(/^>\s?(.*)$/))) {
      flushPara();
      closeLists();
      blockquoteBuf.push(m[1]);
      continue;
    }

    if ((m = line.match(/^[-*]\s+(.+)$/))) {
      flushPara();
      flushBlockquote();
      if (!listStack.length) {
        html.push('<ul>');
        listStack.push('ul');
      } else {
        html.push('</li>');
      }
      html.push('<li>' + inlineFormat(m[1]));
      continue;
    }

    if ((m = line.match(/^\d+\.\s+(.+)$/))) {
      flushPara();
      flushBlockquote();
      if (!listStack.length) {
        html.push('<ol>');
        listStack.push('ol');
      } else {
        html.push('</li>');
      }
      html.push('<li>' + inlineFormat(m[1]));
      continue;
    }

    flushBlockquote();
    closeLists();
    paraBuf.push(line);
  }

  flushPara();
  closeLists();
  flushBlockquote();

  return html.join('\n');
}

function inlineFormat(text) {
  if (!text) return '';
  text = escapeHtml(text);
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  text = text.replace(/`([^`]+)`/g, '<code>$1</code>');
  text = text.replace(/(?<!["(])(https?:\/\/[^\s<>"]+)(?![^<]*>)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  return text;
}

function emptyStateHTML(svgString, text) {
  return `
    <div class="empty-state">
      ${svgString}
      <div class="empty-state-text">${text}</div>
    </div>
  `;
}

// ===========================================
// 启动
// ===========================================
document.addEventListener('DOMContentLoaded', init);
