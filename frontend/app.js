const state = {
  token: null,
  user: null,
  farmId: 'farm-oakridge',
  farmData: null,
  mares: [],
  cameras: [],
  alerts: [],
  healthRecordsByMare: {},
  selectedMareId: 'mare-luna',
  activeView: 'dashboard',
  alertFilter: 'ALL',
  canvasTimers: []
};

// --- Helpers ---
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRelativeTime(iso) {
  if (!iso) return '—';
  const diffMin = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

function showToast(msg) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function clearCanvasAnimations() {
  for (const id of state.canvasTimers) cancelAnimationFrame(id);
  state.canvasTimers = [];
}

// --- Boot & Data Loading ---
async function init() {
  // Sign in automatically as Owner for instant command-center preview
  const auth = await api('/auth/demo-switch', {
    method: 'POST',
    body: JSON.stringify({ userId: 'user-owner' })
  });
  state.token = auth.token;
  state.user = auth.user;

  setupEventListeners();
  await refreshAll();
  render();
}

async function refreshAll() {
  const [farmRes, maresRes, camsRes, alertsRes] = await Promise.all([
    api(`/farms/${state.farmId}`),
    api(`/farms/${state.farmId}/mares`),
    api(`/farms/${state.farmId}/cameras`),
    api(`/farms/${state.farmId}/alerts`)
  ]);
  state.farmData = farmRes;
  state.mares = maresRes.mares;
  state.cameras = camsRes.cameras;
  state.alerts = alertsRes.alerts;

  if (!state.mares.find((m) => m.id === state.selectedMareId) && state.mares.length) {
    state.selectedMareId = state.mares[0].id;
  }
  updateShellChrome();
}

function updateShellChrome() {
  document.getElementById('farm-name-label').textContent = state.farmData?.farm?.name || 'Oakridge Thoroughbreds';
  document.getElementById('current-user-name').textContent = state.user?.name || '';
  document.getElementById('current-user-role').textContent = state.user?.permissions?.label || state.user?.role || '';
  document.getElementById('quick-role-select').value = state.user?.id || 'user-owner';

  const fgCount = state.mares.filter((m) => m.foalguard_mode).length;
  const unackCount = state.alerts.filter((a) => !a.acknowledged_at).length;
  document.getElementById('foalguard-count-badge').textContent = fgCount;
  document.getElementById('alerts-count-badge').textContent = unackCount;
}

function setupEventListeners() {
  document.getElementById('nav-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (!btn) return;
    state.activeView = btn.dataset.view;
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n === btn));
    document.querySelector('.sidebar').classList.remove('open');
    render();
  });

  document.getElementById('mobile-menu-btn').addEventListener('click', () => {
    document.querySelector('.sidebar').classList.toggle('open');
  });

  document.getElementById('quick-role-select').addEventListener('change', async (e) => {
    const auth = await api('/auth/demo-switch', {
      method: 'POST',
      body: JSON.stringify({ userId: e.target.value })
    });
    state.token = auth.token;
    state.user = auth.user;
    updateShellChrome();
    showToast(`Switched role to ${auth.user.name} (${auth.user.permissions.label})`);
    render();
  });

  document.getElementById('btn-primary-action').addEventListener('click', () => {
    if (state.activeView === 'videowall') {
      openAddCameraModal();
    } else {
      openAddMareModal();
    }
  });

  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
}

// --- View Router ---
async function render() {
  clearCanvasAnimations();
  const container = document.getElementById('view-container');
  const titleEl = document.getElementById('page-title');
  const subEl = document.getElementById('page-subtitle');
  const primaryBtn = document.getElementById('btn-primary-action');

  const meta = {
    dashboard: ['Mare Command Dashboard', 'Due dates, foaling windows, and active stall monitoring', '+ Add Mare'],
    foalguard: ['FoalGuard Mode', 'Birth-critical foaling watch · distractions hidden', '+ Add Mare'],
    mares: ['Mare Profiles & Vet Export', 'Gestation records, notes, and shareable veterinary summaries', '+ Add Mare'],
    videowall: ['Barn Video Wall', 'Multi-vendor RTSP, ONVIF & official SDK live feeds', '+ Add Camera'],
    alerts: ['Alerts & Escalation Timeline', 'Tiered Info / Watch / Urgent / Critical event log', '+ Add Mare'],
    health: ['Health & Environment Trends', 'Weight, mare temperature, barn climate, and feeding logs', '+ Add Mare'],
    settings: ['Settings, Roles & Audit Log', 'Role-based permissions, escalation rules, and integrations', '+ Add Mare']
  }[state.activeView];

  titleEl.textContent = meta[0];
  subEl.textContent = meta[1];
  primaryBtn.textContent = meta[2];
  primaryBtn.disabled =
    state.activeView === 'videowall' ? !state.user?.permissions?.canManageCameras : !state.user?.permissions?.canEditMares;

  if (state.activeView === 'dashboard') renderDashboard(container);
  else if (state.activeView === 'foalguard') renderFoalGuardMode(container);
  else if (state.activeView === 'mares') await renderMareProfiles(container);
  else if (state.activeView === 'videowall') renderVideoWall(container);
  else if (state.activeView === 'alerts') renderAlertsTimeline(container);
  else if (state.activeView === 'health') await renderHealthTrends(container);
  else if (state.activeView === 'settings') renderSettings(container);
}

// --- 1. Dashboard ---
function renderDashboard(container) {
  const fgCount = state.mares.filter((m) => m.foalguard_mode).length;
  const unackAlerts = state.alerts.filter((a) => !a.acknowledged_at).length;
  const onlineCams = state.cameras.filter((c) => c.status === 'online').length;
  const urgentMares = state.mares.filter((m) => m.risk_status === 'Urgent' || m.risk_status === 'Watch').length;

  container.innerHTML = `
    <section class="kpi-strip">
      <div class="kpi-card">
        <div class="kpi-label">Active FoalGuard Watch</div>
        <div class="kpi-value">${fgCount} <span style="font-size:14px;font-weight:500;color:var(--text-muted)">/ ${state.mares.length} mares</span></div>
        <div class="kpi-foot">Birth-critical monitoring enabled</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Unacknowledged Alerts</div>
        <div class="kpi-value" style="color:${unackAlerts > 0 ? '#b91c1c' : 'var(--text-primary)'}">${unackAlerts}</div>
        <div class="kpi-foot">Auto-escalates after ${state.farmData?.farm?.escalation_minutes || 5}m</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Watch / Urgent Mares</div>
        <div class="kpi-value">${urgentMares}</div>
        <div class="kpi-foot">Within 14-day foaling window</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Barn Cameras Online</div>
        <div class="kpi-value">${onlineCams} <span style="font-size:14px;font-weight:500;color:var(--text-muted)">/ ${state.cameras.length}</span></div>
        <div class="kpi-foot">RTSP / ONVIF / Official SDK</div>
      </div>
    </section>

    <section class="mare-grid">
      ${state.mares.map((m) => {
        const pillClass = m.risk_status === 'Urgent' ? 'pill-urgent' : m.risk_status === 'Watch' ? 'pill-watch' : 'pill-normal';
        const gestationPct = Math.min(100, Math.max(5, Math.round(((340 - m.days_until_due) / 340) * 100)));
        const dueLabel = m.days_until_due <= 0 ? 'Due Now' : `${m.days_until_due}d left`;
        return `
          <article class="card mare-card">
            <div class="mare-card-head">
              <div>
                <div class="mare-name">${escapeHtml(m.name)}</div>
                <div class="mare-meta">${escapeHtml(m.breed)} · ${m.age} yrs · ${escapeHtml(m.stall_number)}</div>
              </div>
              <span class="pill ${pillClass}">${escapeHtml(m.risk_status)}</span>
            </div>

            <div class="countdown-box">
              <div>
                <div style="font-size:11px;color:var(--text-muted)">Expected Foaling</div>
                <div class="mono" style="font-size:13px;font-weight:600">${escapeHtml(m.due_date)}</div>
              </div>
              <div class="countdown-days" style="color:${m.days_until_due <= 3 ? '#b91c1c' : 'var(--text-primary)'}">${dueLabel}</div>
            </div>

            <div>
              <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted)">
                <span>Gestation Window</span>
                <span>${gestationPct}%</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${gestationPct}%"></div></div>
            </div>

            <p class="mare-notes">${escapeHtml(m.notes)}</p>

            <div class="mare-card-actions">
              <button class="btn btn-sm ${m.foalguard_mode ? 'btn-primary' : 'btn-secondary'}" data-toggle-fg="${m.id}" ${!state.user?.permissions?.canTriggerWatch ? 'disabled' : ''}>
                ${m.foalguard_mode ? '◉ FoalGuard ON' : '○ Start Watch'}
              </button>
              <div style="display:flex;gap:6px">
                <button class="btn btn-sm btn-secondary" data-open-mare="${m.id}">Profile</button>
              </div>
            </div>
          </article>
        `;
      }).join('')}
    </section>
  `;

  container.querySelectorAll('[data-toggle-fg]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mare = state.mares.find((x) => x.id === btn.dataset.toggleFg);
      try {
        await api(`/mares/${mare.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ foalguard_mode: !mare.foalguard_mode })
        });
        await refreshAll();
        showToast(`${mare.name}: FoalGuard Mode ${!mare.foalguard_mode ? 'enabled' : 'disabled'}`);
        render();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  container.querySelectorAll('[data-open-mare]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedMareId = btn.dataset.openMare;
      state.activeView = 'mares';
      document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.view === 'mares'));
      render();
    });
  });
}

// --- 2. FoalGuard Mode ---
function renderFoalGuardMode(container) {
  const watchMares = state.mares.filter((m) => m.foalguard_mode);
  const birthCriticalTypes = new Set(['foaling_suspected', 'water_breaking', 'prolonged_lying', 'restlessness', 'camera_offline', 'watch_started']);

  container.innerHTML = `
    <div class="foalguard-banner">
      <div>
        <h2><span class="live-dot"></span> FoalGuard Mode Active</h2>
        <p style="font-size:13px;color:rgba(247,245,240,0.72);margin-top:4px">
          Simplified birth-critical view: lying-down patterns, restlessness, water breaking, foaling in progress, and camera offline alerts.
        </p>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <span class="pill pill-dark">${watchMares.length} Mare(s) on Watch</span>
      </div>
    </div>

    ${
      watchMares.length === 0
        ? `<div class="card"><p>No mares are currently in FoalGuard Mode. Enable <strong>Start Watch</strong> from the Dashboard to begin overnight monitoring.</p></div>`
        : `<div class="foalguard-grid">
            ${watchMares.map((m) => {
              const cam = state.cameras.find((c) => c.mare_id === m.id);
              const mareAlerts = state.alerts.filter((a) => a.mare_id === m.id && birthCriticalTypes.has(a.type)).slice(0, 3);
              return `
                <article class="foalguard-card">
                  <div class="mare-card-head">
                    <div>
                      <div class="mare-name" style="color:#fff">${escapeHtml(m.name)}</div>
                      <div class="mare-meta">${escapeHtml(m.stall_number)} · Watch started ${formatRelativeTime(m.watch_started_at)}</div>
                    </div>
                    <span class="pill ${m.risk_status === 'Urgent' ? 'pill-urgent' : 'pill-watch'}">${escapeHtml(m.risk_status)}</span>
                  </div>

                  <div class="camera-feed-wrap" style="border-radius:10px">
                    <canvas class="camera-canvas" id="fg-canvas-${m.id}" width="640" height="360"></canvas>
                    <div class="camera-overlay-top">
                      <span class="cam-tag mono">${cam ? escapeHtml(cam.name) : 'No Camera'}</span>
                      <span class="cam-tag mono">${cam?.status === 'online' ? '● IR LIVE' : '✕ OFFLINE'}</span>
                    </div>
                    ${
                      cam?.status === 'offline'
                        ? `<div class="camera-offline-slate"><span>CAMERA OFFLINE — CRITICAL</span><span style="font-size:12px;font-weight:400">Check barn gateway immediately</span></div>`
                        : ''
                    }
                  </div>

                  <div style="display:flex;flex-direction:column;gap:8px">
                    ${
                      mareAlerts.length
                        ? mareAlerts
                            .map(
                              (a) => `
                          <div class="foalguard-alert-strip">
                            <div style="display:flex;justify-content:space-between;gap:8px">
                              <strong>${escapeHtml(a.severity)}: ${escapeHtml(a.title)}</strong>
                              <span class="mono" style="font-size:11px;opacity:0.8">${formatRelativeTime(a.timestamp)}</span>
                            </div>
                            <div style="font-size:12px;opacity:0.85;margin-top:3px">${escapeHtml(a.description)}</div>
                          </div>`
                            )
                            .join('')
                        : `<div style="font-size:13px;color:rgba(247,245,240,0.65)">No birth-critical alerts recorded yet.</div>`
                    }
                  </div>

                  <div class="foalguard-controls">
                    <button class="btn btn-sm btn-danger" data-trigger-alert="${m.id}" data-type="foaling_suspected" data-sev="Critical" ${!state.user?.permissions?.canTriggerWatch ? 'disabled' : ''}>
                      Foaling Suspected (Critical)
                    </button>
                    <button class="btn btn-sm btn-amber" data-trigger-alert="${m.id}" data-type="water_breaking" data-sev="Critical" ${!state.user?.permissions?.canTriggerWatch ? 'disabled' : ''}>
                      Water Breaking
                    </button>
                    <button class="btn btn-sm btn-secondary" data-end-fg="${m.id}" ${!state.user?.permissions?.canTriggerWatch ? 'disabled' : ''}>
                      End Watch
                    </button>
                  </div>
                </article>
              `;
            }).join('')}
          </div>`
    }
  `;

  watchMares.forEach((m, idx) => {
    const cam = state.cameras.find((c) => c.mare_id === m.id);
    if (cam?.status === 'online') {
      const canvas = document.getElementById(`fg-canvas-${m.id}`);
      if (canvas) startStallStreamAnimation(canvas, cam, idx, true);
    }
  });

  container.querySelectorAll('[data-trigger-alert]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mareId = btn.dataset.triggerAlert;
      const type = btn.dataset.type;
      const severity = btn.dataset.sev;
      const title = type === 'water_breaking' ? 'Water Breaking Observed' : 'Foaling in Progress / Suspected';
      try {
        await api(`/mares/${mareId}/alerts`, {
          method: 'POST',
          body: JSON.stringify({ type, severity, title, description: `Manual FoalGuard trigger by ${state.user.name}.` })
        });
        await refreshAll();
        showToast(`${severity} alert triggered for watch mare`);
        render();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  container.querySelectorAll('[data-end-fg]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/mares/${btn.dataset.endFg}`, { method: 'PATCH', body: JSON.stringify({ foalguard_mode: false }) });
        await refreshAll();
        showToast('FoalGuard watch ended');
        render();
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

// --- 3. Mare Profiles + Vet Export ---
async function renderMareProfiles(container) {
  const detail = await api(`/mares/${state.selectedMareId}`);
  const mare = detail.mare;

  container.innerHTML = `
    <div class="split-layout">
      <div class="list-menu">
        ${state.mares
          .map(
            (m) => `
          <button class="list-menu-item ${m.id === mare.id ? 'active' : ''}" data-select-mare="${m.id}">
            <div>
              <div style="font-weight:600;font-size:14px">${escapeHtml(m.name)}</div>
              <div style="font-size:12px;color:var(--text-secondary)">${escapeHtml(m.stall_number)} · Due ${escapeHtml(m.due_date)}</div>
            </div>
            <span class="pill ${m.risk_status === 'Urgent' ? 'pill-urgent' : m.risk_status === 'Watch' ? 'pill-watch' : 'pill-normal'}">${escapeHtml(m.risk_status)}</span>
          </button>`
          )
          .join('')}
      </div>

      <div class="card">
        <div class="mare-card-head" style="margin-bottom:16px">
          <div>
            <h2 style="font-size:22px;font-weight:700">${escapeHtml(mare.name)}</h2>
            <p style="font-size:13px;color:var(--text-secondary)">${escapeHtml(mare.breed)} · ${mare.age} years old · ${escapeHtml(mare.stall_number)}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-primary" id="btn-vet-export" ${!state.user?.permissions?.canExportVet ? 'disabled' : ''}>
              Export Vet Summary
            </button>
          </div>
        </div>

        <form id="mare-edit-form" class="form-grid">
          <div class="form-field">
            <label>Risk Status</label>
            <select name="risk_status" ${!state.user?.permissions?.canEditMares ? 'disabled' : ''}>
              <option value="Normal" ${mare.risk_status === 'Normal' ? 'selected' : ''}>Normal</option>
              <option value="Watch" ${mare.risk_status === 'Watch' ? 'selected' : ''}>Watch</option>
              <option value="Urgent" ${mare.risk_status === 'Urgent' ? 'selected' : ''}>Urgent</option>
            </select>
          </div>
          <div class="form-field">
            <label>Expected Due Date</label>
            <input type="date" name="due_date" value="${escapeHtml(mare.due_date)}" ${!state.user?.permissions?.canEditMares ? 'disabled' : ''} />
          </div>
          <div class="form-field">
            <label>Breeding Date</label>
            <input type="date" value="${escapeHtml(mare.breeding_date)}" disabled />
          </div>
          <div class="form-field">
            <label>Veterinarian Contact</label>
            <input type="text" name="vet_contact" value="${escapeHtml(mare.vet_contact)}" ${!state.user?.permissions?.canEditMares ? 'disabled' : ''} />
          </div>
          <div class="form-field full">
            <label>Clinical &amp; Barn Notes</label>
            <textarea name="notes" rows="3" ${!state.user?.permissions?.canEditMares ? 'disabled' : ''}>${escapeHtml(mare.notes)}</textarea>
          </div>
          <div class="form-field full" style="flex-direction:row;justify-content:flex-end">
            <button type="submit" class="btn btn-secondary" ${!state.user?.permissions?.canEditMares ? 'disabled' : ''}>Save Profile Changes</button>
          </div>
        </form>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-select-mare]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedMareId = btn.dataset.selectMare;
      render();
    });
  });

  document.getElementById('mare-edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/mares/${mare.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          risk_status: fd.get('risk_status'),
          due_date: fd.get('due_date'),
          vet_contact: fd.get('vet_contact'),
          notes: fd.get('notes')
        })
      });
      await refreshAll();
      showToast(`Saved profile for ${mare.name}`);
      render();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-vet-export').addEventListener('click', async () => {
    try {
      const exp = await api(`/mares/${mare.id}/export`);
      openVetExportModal(exp);
    } catch (err) {
      showToast(err.message);
    }
  });
}

// --- 4. Video Wall ---
function renderVideoWall(container) {
  container.innerHTML = `
    <div class="video-grid">
      ${state.cameras
        .map(
          (c) => `
        <article class="camera-card">
          <div class="camera-feed-wrap">
            <canvas class="camera-canvas" id="cam-canvas-${c.id}" width="640" height="360"></canvas>
            <div class="camera-overlay-top">
              <span class="cam-tag mono">${escapeHtml(c.name)} · ${escapeHtml(c.protocol)}</span>
              <span class="cam-tag mono">${c.status === 'online' ? '● STREAMING' : '✕ OFFLINE'}</span>
            </div>
            ${
              c.status === 'offline'
                ? `<div class="camera-offline-slate">
                    <span>SIGNAL LOST</span>
                    <span style="font-size:12px;font-weight:400">${escapeHtml(c.vendor)} (${escapeHtml(c.location)})</span>
                  </div>`
                : ''
            }
          </div>
          <div class="camera-body">
            <div>
              <div style="font-weight:600;font-size:14px">${escapeHtml(c.mare_name || 'Unassigned Stall')}</div>
              <div class="mono" style="font-size:11px;color:var(--text-muted)">${escapeHtml(c.stream_url_or_device_id)}</div>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-sm btn-secondary" data-token-cam="${c.id}">Token</button>
              <button class="btn btn-sm ${c.status === 'online' ? 'btn-danger' : 'btn-primary'}" data-toggle-cam="${c.id}" ${!state.user?.permissions?.canManageCameras ? 'disabled' : ''}>
                ${c.status === 'online' ? 'Simulate Offline' : 'Reconnect'}
              </button>
            </div>
          </div>
        </article>`
        )
        .join('')}
    </div>
  `;

  state.cameras.forEach((c, idx) => {
    if (c.status === 'online') {
      const canvas = document.getElementById(`cam-canvas-${c.id}`);
      if (canvas) startStallStreamAnimation(canvas, c, idx, false);
    }
  });

  container.querySelectorAll('[data-toggle-cam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cam = state.cameras.find((x) => x.id === btn.dataset.toggleCam);
      const nextStatus = cam.status === 'online' ? 'offline' : 'online';
      try {
        const res = await api(`/cameras/${cam.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus })
        });
        await refreshAll();
        if (res.generatedAlert) {
          showToast(`${res.generatedAlert.severity} Alert: ${res.generatedAlert.title}`);
        } else {
          showToast(`${cam.name} is now ${nextStatus}`);
        }
        render();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  container.querySelectorAll('[data-token-cam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const tok = await api(`/cameras/${btn.dataset.tokenCam}/stream-token`);
        showToast(`Signed HLS token issued (${tok.expires_in_seconds}s TTL)`);
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

// --- 5. Alerts & Timeline ---
function renderAlertsTimeline(container) {
  const severities = ['ALL', 'Critical', 'Urgent', 'Watch', 'Info'];
  const filtered = state.alertFilter === 'ALL' ? state.alerts : state.alerts.filter((a) => a.severity === state.alertFilter);

  container.innerHTML = `
    <div class="filter-bar">
      ${severities
        .map(
          (s) => `
        <button class="btn btn-sm ${state.alertFilter === s ? 'btn-primary' : 'btn-secondary'}" data-filter-sev="${s}">
          ${s}
        </button>`
        )
        .join('')}
    </div>

    <div class="timeline-list">
      ${filtered
        .map((a) => {
          const sevClass = `pill-${a.severity.toLowerCase()}`;
          return `
            <article class="alert-row">
              <div class="alert-row-main">
                <div class="alert-row-top">
                  <span class="pill ${sevClass}">${escapeHtml(a.severity)}</span>
                  <span class="alert-title">${escapeHtml(a.title)}</span>
                  <span style="font-size:12px;color:var(--text-secondary)">· ${escapeHtml(a.mare_name)} (${escapeHtml(a.stall_number)})</span>
                  ${a.escalated ? `<span class="pill pill-watch">Escalated to ${escapeHtml(a.escalated_to)}</span>` : ''}
                </div>
                <p class="alert-desc">${escapeHtml(a.description)}</p>
                <div class="alert-meta">
                  <span class="mono">${formatRelativeTime(a.timestamp)}</span>
                  <span>${a.acknowledged_at ? `✓ Acknowledged by ${escapeHtml(a.acknowledged_by_name || 'Staff')}` : 'Pending acknowledgment'}</span>
                  ${a.clip_url ? `<span class="mono">Clip: ${escapeHtml(a.clip_url)}</span>` : ''}
                </div>
              </div>
              <div>
                ${
                  a.acknowledged_at
                    ? `<span class="pill pill-normal">Acknowledged</span>`
                    : `<button class="btn btn-sm btn-primary" data-ack-alert="${a.id}" ${!state.user?.permissions?.canAckAlerts ? 'disabled title="Vets have read-only alert access"' : ''}>
                        Acknowledge
                      </button>`
                }
              </div>
            </article>
          `;
        })
        .join('')}
    </div>
  `;

  container.querySelectorAll('[data-filter-sev]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.alertFilter = btn.dataset.filterSev;
      render();
    });
  });

  container.querySelectorAll('[data-ack-alert]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/alerts/${btn.dataset.ackAlert}/ack`, { method: 'POST' });
        await refreshAll();
        showToast('Alert acknowledged');
        render();
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

// --- 6. Health & Environment Trends ---
async function renderHealthTrends(container) {
  const res = await api(`/mares/${state.selectedMareId}/health-records`);
  const records = res.records;
  const mare = state.mares.find((m) => m.id === state.selectedMareId) || state.mares[0];

  const tempPoints = records.filter((r) => r.type === 'temperature' && r.numeric_value != null);
  const weightPoints = records.filter((r) => r.type === 'weight' && r.numeric_value != null);
  const barnPoints = records.filter((r) => r.type === 'barn_temp' && r.numeric_value != null);

  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;gap:12px;flex-wrap:wrap">
      <div style="display:flex;align-items:center;gap:10px">
        <label for="health-mare-select" style="font-size:13px;font-weight:600">Mare:</label>
        <select id="health-mare-select" style="padding:8px 12px;border-radius:8px;border:1px solid var(--border-strong);background:#fff">
          ${state.mares.map((m) => `<option value="${m.id}" ${m.id === mare.id ? 'selected' : ''}>${escapeHtml(m.name)} (${escapeHtml(m.stall_number)})</option>`).join('')}
        </select>
      </div>
      <button class="btn btn-primary" id="btn-add-health" ${!state.user?.permissions?.canAddHealthRecords ? 'disabled' : ''}>+ Log Health / Climate Entry</button>
    </div>

    <div class="charts-grid">
      ${renderSvgChartCard('Mare Temperature (°F)', tempPoints, '#b45309', '°F')}
      ${renderSvgChartCard('Mare Weight (lbs)', weightPoints, '#1f4e37', 'lbs')}
      ${renderSvgChartCard('Barn Climate (°F)', barnPoints, '#2563eb', '°F')}
    </div>

    <div class="card">
      <h3 style="font-size:15px;font-weight:700;margin-bottom:10px">Recent Health &amp; Feeding Log — ${escapeHtml(mare.name)}</h3>
      <table class="data-table">
        <thead>
          <tr><th>Type</th><th>Value</th><th>Recorded By</th><th>Notes</th><th>Time</th></tr>
        </thead>
        <tbody>
          ${[...records]
            .reverse()
            .map(
              (r) => `
            <tr>
              <td><span class="pill pill-info">${escapeHtml(r.type)}</span></td>
              <td class="mono" style="font-weight:600">${escapeHtml(r.value)}</td>
              <td>${escapeHtml(r.recorded_by || 'Staff')}</td>
              <td>${escapeHtml(r.notes)}</td>
              <td class="mono">${formatRelativeTime(r.timestamp)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  document.getElementById('health-mare-select').addEventListener('change', (e) => {
    state.selectedMareId = e.target.value;
    render();
  });

  document.getElementById('btn-add-health').addEventListener('click', () => openAddHealthModal(mare));
}

function renderSvgChartCard(title, points, color, unit) {
  if (points.length === 0) {
    return `<div class="card"><div style="font-size:14px;font-weight:600">${title}</div><p style="font-size:12px;color:var(--text-muted);margin-top:14px">No numeric readings yet.</p></div>`;
  }
  const latest = points[points.length - 1];
  const vals = points.map((p) => p.numeric_value);
  const min = Math.min(...vals) - 1;
  const max = Math.max(...vals) + 1;
  const w = 320;
  const h = 120;
  const coords = points.map((p, i) => {
    const x = points.length === 1 ? w / 2 : 16 + (i / (points.length - 1)) * (w - 32);
    const y = h - 18 - ((p.numeric_value - min) / (max - min || 1)) * (h - 36);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:baseline">
        <div style="font-size:14px;font-weight:600">${title}</div>
        <div class="mono" style="font-size:16px;font-weight:700;color:${color}">${latest.numeric_value} ${unit}</div>
      </div>
      <svg class="chart-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${coords.join(' ')}" />
        ${coords
          .map((pt) => {
            const [cx, cy] = pt.split(',');
            return `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#fff" stroke="${color}" stroke-width="2" />`;
          })
          .join('')}
      </svg>
    </div>
  `;
}

// --- 7. Settings, Roles & Audit Log ---
function renderSettings(container) {
  const { farm, users, integrations, auditLogs } = state.farmData;

  container.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:16px;margin-bottom:18px">
      <div class="card">
        <h3 style="font-size:16px;font-weight:700;margin-bottom:10px">Farm &amp; Escalation Settings</h3>
        <div style="font-size:13px;display:flex;flex-direction:column;gap:8px">
          <div><strong>Farm:</strong> ${escapeHtml(farm.name)} (${escapeHtml(farm.timezone)})</div>
          <div><strong>Primary Contact:</strong> ${escapeHtml(farm.primary_contact)}</div>
          <div><strong>Backup Escalation:</strong> ${escapeHtml(farm.backup_contact)}</div>
          <div><strong>Escalation Window:</strong> ${farm.escalation_minutes} minutes unacknowledged</div>
        </div>
      </div>

      <div class="card">
        <h3 style="font-size:16px;font-weight:700;margin-bottom:10px">Connected Integrations</h3>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${integrations
            .map(
              (i) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:var(--bg-page);border-radius:8px">
              <div>
                <div style="font-size:13px;font-weight:600">${escapeHtml(i.vendor)}</div>
                <div style="font-size:11px;color:var(--text-muted)">${escapeHtml(i.category)}</div>
              </div>
              <span class="pill pill-normal">${escapeHtml(i.status)}</span>
            </div>`
            )
            .join('')}
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap">
        <h3 style="font-size:16px;font-weight:700">Team &amp; Role-Based Access Control</h3>
        <button class="btn btn-sm btn-secondary" id="btn-run-escalation">Run Escalation Check</button>
      </div>
      <table class="data-table">
        <thead>
          <tr><th>Name</th><th>Email</th><th>Role</th><th>Capabilities</th></tr>
        </thead>
        <tbody>
          ${users
            .map(
              (u) => `
            <tr>
              <td style="font-weight:600">${escapeHtml(u.name)}</td>
              <td class="mono">${escapeHtml(u.email)}</td>
              <td>
                <select class="role-assign-select" data-user-id="${u.id}" ${!state.user?.permissions?.canManageRoles ? 'disabled' : ''} style="padding:5px 8px;border-radius:6px;border:1px solid var(--border-strong);background:#fff;font-size:12px">
                  <option value="owner" ${u.role === 'owner' ? 'selected' : ''}>owner</option>
                  <option value="barn_manager" ${u.role === 'barn_manager' ? 'selected' : ''}>barn_manager</option>
                  <option value="staff" ${u.role === 'staff' ? 'selected' : ''}>staff</option>
                  <option value="vet" ${u.role === 'vet' ? 'selected' : ''}>vet</option>
                </select>
              </td>
              <td style="font-size:12px;color:var(--text-secondary)">
                ${
                  u.role === 'owner'
                    ? 'Full access (cameras, alerts, mares, roles, vet export)'
                    : u.role === 'barn_manager'
                    ? 'Cameras, ack alerts, edit mares, vet export'
                    : u.role === 'staff'
                    ? 'View cameras, ack alerts, trigger FoalGuard watch, log health'
                    : 'Read-only cameras & alerts, add clinical notes, vet export'
                }
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>

    <div class="card">
      <h3 style="font-size:16px;font-weight:700;margin-bottom:10px">Security &amp; Compliance Audit Log</h3>
      <table class="data-table">
        <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Details</th></tr></thead>
        <tbody>
          ${auditLogs
            .slice(0, 12)
            .map(
              (l) => `
            <tr>
              <td class="mono">${formatRelativeTime(l.timestamp)}</td>
              <td>${escapeHtml(l.user_name)} <span style="color:var(--text-muted)">(${escapeHtml(l.role)})</span></td>
              <td class="mono" style="font-size:12px">${escapeHtml(l.action)}</td>
              <td>${escapeHtml(l.details)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  container.querySelectorAll('.role-assign-select').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await api(`/farms/${state.farmId}/users/${sel.dataset.userId}/role`, {
          method: 'PATCH',
          body: JSON.stringify({ role: sel.value })
        });
        await refreshAll();
        showToast(`Updated role to ${sel.value}`);
        render();
      } catch (err) {
        showToast(err.message);
        render();
      }
    });
  });

  document.getElementById('btn-run-escalation').addEventListener('click', async () => {
    try {
      const res = await api(`/farms/${state.farmId}/escalation-sweep`, { method: 'POST' });
      await refreshAll();
      showToast(
        res.escalated_count > 0
          ? `Escalated ${res.escalated_count} unacknowledged alert(s) to backup contact`
          : 'No unacknowledged Urgent/Critical alerts past escalation window'
      );
      render();
    } catch (err) {
      showToast(err.message);
    }
  });
}

// --- Modals ---
function openModal(html) {
  document.getElementById('modal-card').innerHTML = html;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
}

function openAddMareModal() {
  openModal(`
    <div class="modal-header">
      <h3 style="font-size:18px;font-weight:700">Add Pregnant Mare</h3>
      <button class="btn btn-sm btn-secondary" id="modal-close-x">✕</button>
    </div>
    <form id="add-mare-form" class="form-grid">
      <div class="form-field"><label>Mare Name</label><input name="name" required placeholder="e.g. Meadow Star" /></div>
      <div class="form-field"><label>Breed</label><input name="breed" value="Thoroughbred" /></div>
      <div class="form-field"><label>Age</label><input name="age" type="number" value="7" /></div>
      <div class="form-field"><label>Stall</label><input name="stall_number" value="Stall C1" /></div>
      <div class="form-field"><label>Expected Due Date</label><input name="due_date" type="date" required /></div>
      <div class="form-field"><label>Risk Status</label>
        <select name="risk_status"><option value="Normal">Normal</option><option value="Watch">Watch</option><option value="Urgent">Urgent</option></select>
      </div>
      <div class="form-field full"><label>Vet Contact</label><input name="vet_contact" value="Dr. Julian Reyes · (859) 555-0110" /></div>
      <div class="form-field full"><label>Notes</label><textarea name="notes" rows="2"></textarea></div>
      <div class="modal-footer form-field full">
        <button type="submit" class="btn btn-primary">Create Mare Profile</button>
      </div>
    </form>
  `);
  document.getElementById('modal-close-x').onclick = closeModal;
  document.getElementById('add-mare-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/farms/${state.farmId}/mares`, {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(fd.entries()))
      });
      closeModal();
      await refreshAll();
      showToast('Mare profile created');
      render();
    } catch (err) {
      showToast(err.message);
    }
  };
}

function openAddCameraModal() {
  openModal(`
    <div class="modal-header">
      <h3 style="font-size:18px;font-weight:700">Add Barn Camera</h3>
      <button class="btn btn-sm btn-secondary" id="modal-close-x">✕</button>
    </div>
    <form id="add-cam-form" class="form-grid">
      <div class="form-field"><label>Camera Name</label><input name="name" required placeholder="e.g. Stall C1 — IR" /></div>
      <div class="form-field"><label>Protocol</label>
        <select name="protocol"><option value="RTSP">RTSP</option><option value="ONVIF">ONVIF</option><option value="VendorSDK">Vendor SDK</option></select>
      </div>
      <div class="form-field"><label>Vendor</label><input name="vendor" value="Reolink Pro" /></div>
      <div class="form-field"><label>Assign to Mare</label>
        <select name="mare_id">
          <option value="">Unassigned</option>
          ${state.mares.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-field full"><label>Stream URL or Device ID</label><input name="stream_url_or_device_id" required placeholder="rtsp://barn-gw.local:8554/stall-c1" /></div>
      <div class="modal-footer form-field full">
        <button type="submit" class="btn btn-primary">Connect Camera</button>
      </div>
    </form>
  `);
  document.getElementById('modal-close-x').onclick = closeModal;
  document.getElementById('add-cam-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/farms/${state.farmId}/cameras`, {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(fd.entries()))
      });
      closeModal();
      await refreshAll();
      showToast('Camera connected to Video Wall');
      render();
    } catch (err) {
      showToast(err.message);
    }
  };
}

function openAddHealthModal(mare) {
  openModal(`
    <div class="modal-header">
      <h3 style="font-size:18px;font-weight:700">Log Health / Climate — ${escapeHtml(mare.name)}</h3>
      <button class="btn btn-sm btn-secondary" id="modal-close-x">✕</button>
    </div>
    <form id="add-health-form" class="form-grid">
      <div class="form-field"><label>Record Type</label>
        <select name="type">
          <option value="temperature">Mare Temperature (°F)</option>
          <option value="weight">Weight (lbs)</option>
          <option value="barn_temp">Barn Temperature (°F)</option>
          <option value="feeding">Feeding Note</option>
          <option value="treatment">Treatment / Vet Note</option>
        </select>
      </div>
      <div class="form-field"><label>Value</label><input name="value" required placeholder="e.g. 98.9 °F or 1210 lbs" /></div>
      <div class="form-field full"><label>Notes</label><textarea name="notes" rows="2"></textarea></div>
      <div class="modal-footer form-field full">
        <button type="submit" class="btn btn-primary">Save Record</button>
      </div>
    </form>
  `);
  document.getElementById('modal-close-x').onclick = closeModal;
  document.getElementById('add-health-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/mares/${mare.id}/health-records`, {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(fd.entries()))
      });
      closeModal();
      showToast('Health record logged');
      render();
    } catch (err) {
      showToast(err.message);
    }
  };
}

function openVetExportModal(exp) {
  openModal(`
    <div class="modal-header">
      <div>
        <h3 style="font-size:18px;font-weight:700">Veterinary Summary Export — ${escapeHtml(exp.mare.name)}</h3>
        <div style="font-size:12px;color:var(--text-muted)">Generated ${formatRelativeTime(exp.generated_at)} by ${escapeHtml(exp.generated_by)}</div>
      </div>
      <button class="btn btn-sm btn-secondary" id="modal-close-x">✕</button>
    </div>
    <div style="font-size:12px;background:var(--bg-subtle);padding:8px 10px;border-radius:8px;margin-bottom:12px">
      ${escapeHtml(exp.disclaimer)}
    </div>
    <div style="font-size:13px;margin-bottom:12px">
      <strong>Due Date:</strong> ${escapeHtml(exp.mare.due_date)} · <strong>Status:</strong> ${escapeHtml(exp.mare.risk_status)}<br/>
      <strong>Notes:</strong> ${escapeHtml(exp.mare.notes)}
    </div>
    <h4 style="font-size:13px;font-weight:700;margin-bottom:6px">Alert Timeline (${exp.alert_timeline.length})</h4>
    <div style="max-height:180px;overflow-y:auto;border:1px solid var(--border-light);border-radius:8px;padding:8px;margin-bottom:12px;font-size:12px">
      ${exp.alert_timeline
        .map(
          (a) => `<div style="padding:5px 0;border-bottom:1px solid var(--border-light)">
            <strong>[${escapeHtml(a.severity)}] ${escapeHtml(a.title)}</strong> · <span class="mono">${escapeHtml(a.timestamp)}</span>
            <div style="color:var(--text-secondary)">${escapeHtml(a.description)}</div>
          </div>`
        )
        .join('')}
    </div>
    <div class="modal-footer">
      <button class="btn btn-secondary" id="btn-download-export">Download JSON</button>
      <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
    </div>
  `);
  document.getElementById('modal-close-x').onclick = closeModal;
  document.getElementById('btn-download-export').onclick = () => {
    const blob = new Blob([JSON.stringify(exp, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `foalguard-vet-export-${exp.mare.id}.json`;
    a.click();
  };
}

// --- Simulated Stall IR/Daylight Canvas Feed ---
function startStallStreamAnimation(canvas, camera, seedIndex, nightMode) {
  const ctx = canvas.getContext('2d');
  let t = seedIndex * 2.1;

  function draw() {
    t += 0.02;
    const w = canvas.width;
    const h = canvas.height;

    // Stall floor & walls
    ctx.fillStyle = nightMode ? '#0f1612' : '#18211c';
    ctx.fillRect(0, 0, w, h);

    // Subtle stall planks
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 2;
    for (let y = 70; y < 220; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Straw bedding area
    ctx.fillStyle = nightMode ? 'rgba(130, 145, 120, 0.14)' : 'rgba(196, 168, 108, 0.16)';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.78, 220, 62, 0, 0, Math.PI * 2);
    ctx.fill();

    // Mare silhouette (gentle breathing / head sway)
    const swayX = Math.sin(t * 0.7) * 8;
    const swayY = Math.cos(t * 1.1) * 3;
    ctx.fillStyle = nightMode ? 'rgba(215, 230, 218, 0.42)' : 'rgba(165, 128, 92, 0.55)';
    ctx.beginPath();
    ctx.ellipse(w * 0.48 + swayX, h * 0.65 + swayY, 64, 34, -0.08, 0, Math.PI * 2);
    ctx.fill();
    // Neck & head
    ctx.beginPath();
    ctx.ellipse(w * 0.6 + swayX, h * 0.54 + swayY, 24, 14, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // Live timestamp HUD
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '12px "JetBrains Mono", monospace';
    ctx.fillText(new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC', 14, h - 14);
    ctx.fillText(`${camera.protocol} · 24fps`, w - 120, h - 14);

    const frameId = requestAnimationFrame(draw);
    state.canvasTimers.push(frameId);
  }
  draw();
}

init().catch((err) => {
  console.error(err);
  showToast('Failed to initialize FoalGuard AI: ' + err.message);
});
