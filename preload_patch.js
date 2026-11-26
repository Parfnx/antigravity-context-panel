// BEGIN LOCAL CONTEXT PANEL
;
/* Sidebar Memory & Rules button + theme-adaptive popover above MCP / Fast switch / Settings. */
;(() => {
  'use strict';
  if (window.self !== window.top) return;
  if (window.__agyCtxPanelInstalled) return;
  window.__agyCtxPanelInstalled = true;

  const ipc = typeof electron_1 !== 'undefined' ? electron_1.ipcRenderer : null;

  let alive = true;
  let open = false;
  let activeTab = 'memories';
  let filterText = '';
  let loading = false;
  let busyId = '';
  let confirmDeleteId = '';
  let errorText = '';
  let expanded = new Set();

  let memories = [];
  let rules = [];
  let skills = [];
  let workflows = [];

  let csrf = '';
  let host = null;
  let shadow = null;
  let btnHost = null;
  let btnShadow = null;
  let observer = null;
  let mountTimer = 0;
  let syncTimer = 0;

  const clean = (v) => {
    const s = String(v || '').trim();
    return s && s !== '[REDACTED]' ? s : '';
  };

  async function getCsrf(force = false) {
    const find = (s) => clean(String(s || '').match(/"?csrfToken"?\s*:\s*"([^"]+)"/)?.[1]);
    const fromStore = (skip = '') => {
      const out = [];
      try { out.push(clean(localStorage.getItem('agy_session_csrf_token'))); } catch {}
      if (typeof document.cookie === 'string') {
        try {
          const hit = document.cookie.split('; ').find((x) => x.startsWith('csrfToken='));
          if (hit) out.push(clean(hit.slice(10)));
        } catch {}
      }
      return out.find((v) => v && v !== skip) || '';
    };
    const prev = force ? csrf : '';
    if (force) csrf = '';
    if (!csrf && !force) {
      csrf = fromStore() || [...document.scripts].map((s) => find(s.textContent)).find(Boolean) || '';
    }
    if (!csrf) {
      try {
        const r = await fetch('/', { cache: 'no-store' });
        if (r.ok) csrf = find(await r.text());
      } catch {}
    }
    if (!csrf && force) csrf = fromStore(prev);
    return csrf;
  }

  async function lsRpc(method, body = '{}') {
    if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(location.origin)) return null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getCsrf(attempt > 0);
      if (!token) return null;
      const r = await fetch('/exa.language_server_pb.LanguageServerService/' + method, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': token,
        },
        body,
      }).catch(() => null);
      if (!r) return null;
      if (r.status === 401 || r.status === 403) {
        csrf = '';
        continue;
      }
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(txt || `RPC ${method} failed (${r.status})`);
      }
      return r.json().catch(() => ({}));
    }
    return null;
  }

  function extractScope(item) {
    const sc = item?.scope || {};
    if (sc.globalScope) return 'global';
    if (sc.projectScope) return 'project';
    if (sc.localScope) return 'local';
    if (sc.allScope) return 'all';
    if (item?.customizationScope) {
      return String(item.customizationScope)
        .replace(/^CUSTOMIZATION_SCOPE_/, '')
        .toLowerCase();
    }
    return '';
  }

  function extractPath(item) {
    return (
      item?.absolutePath ||
      item?.scope?.globalScope?.absoluteFilePath ||
      item?.path ||
      ''
    );
  }

  function formatDate(ts) {
    if (!ts) return '';
    try {
      const d = new Date(ts);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch {
      return '';
    }
  }

  function normalizeMemory(m) {
    const content = String(m?.textMemory?.content || '').trim();
    const title = String(m?.title || '').trim() || 'Untitled memory';
    const scope = extractScope(m);
    const filePath = extractPath(m);
    const updated = formatDate(m?.metadata?.lastModified || m?.metadata?.createdAt);
    return {
      key: `mem:${m?.memoryId || title}:${filePath}`,
      id: String(m?.memoryId || '').trim(),
      title,
      content,
      scope,
      filePath,
      updated,
      discoveredIn: String(m?.discoveredIn || '').trim(),
    };
  }

  function normalizeWorkflow(w, kind) {
    const name = String(w?.displayName || w?.name || 'Unnamed').trim();
    const desc = String(w?.description || '').trim();
    const content = String(w?.content || '').trim();
    const filePath = String(w?.path || '').trim();
    const badge = w?.isBuiltin
      ? 'builtin'
      : w?.pluginName
        ? String(w.pluginName)
        : extractScope(w) || (w?.discoveredIn ? String(w.discoveredIn) : kind);
    return {
      key: `${kind}:${filePath || name}`,
      id: filePath || name,
      title: name,
      desc,
      content,
      filePath,
      badge,
      isBuiltin: Boolean(w?.isBuiltin),
    };
  }

  async function getWorkspaceUris() {
    const uris = new Set();
    const [wsRes, wdRes] = await Promise.all([
      lsRpc('GetWorkspaceInfos', '{}').catch(() => null),
      lsRpc('GetWorkingDirectories', '{}').catch(() => null),
    ]);
    for (const w of wsRes?.workspaceInfos || []) {
      const u = w?.workspaceUri || w?.uri;
      if (u) uris.add(String(u));
    }
    for (const d of wdRes?.directories || []) {
      const u = d?.uri || d?.directoryUri;
      if (u) uris.add(String(u));
    }
    return [...uris];
  }

  async function refreshState(showSpinner = false) {
    if (!alive) return;
    if (showSpinner) {
      loading = true;
      render();
    }
    try {
      const workspaceUris = await getWorkspaceUris();
      const wsBody = JSON.stringify({ workspaceUris, enablePersonal: true });
      const skillsBody = JSON.stringify({ workspaceUris, includeShadowed: false, enablePersonal: true });

      const [memRes, ruleRes, skillRes, wfRes] = await Promise.all([
        lsRpc('GetCascadeMemories', '{}').catch((err) => {
          errorText = String(err?.message || err);
          return null;
        }),
        lsRpc('GetAllRules', wsBody).catch(() => null),
        lsRpc('GetAllSkills', skillsBody).catch(() => null),
        lsRpc('GetAllWorkflows', wsBody).catch(() => null),
      ]);

      if (memRes) {
        errorText = '';
        memories = (Array.isArray(memRes.memories) ? memRes.memories : []).map(normalizeMemory);
      }
      if (ruleRes) {
        rules = (Array.isArray(ruleRes.memories) ? ruleRes.memories : []).map(normalizeMemory);
      }
      if (skillRes) {
        skills = (Array.isArray(skillRes.skills) ? skillRes.skills : []).map((s) => normalizeWorkflow(s, 'skill'));
      }
      if (wfRes) {
        workflows = (Array.isArray(wfRes.workflows) ? wfRes.workflows : []).map((w) => normalizeWorkflow(w, 'workflow'));
      }
    } finally {
      loading = false;
      render();
    }
  }

  async function deleteMemory(mem) {
    if (!mem.id || busyId) return;
    busyId = mem.id;
    confirmDeleteId = '';
    errorText = '';
    render();
    try {
      await lsRpc('DeleteCascadeMemory', JSON.stringify({ memoryId: mem.id }));
      memories = memories.filter((m) => m.id !== mem.id);
    } catch (err) {
      errorText = String(err?.message || err || 'Delete failed');
    } finally {
      busyId = '';
      render();
    }
  }

  async function openFilePath(filePath) {
    if (!filePath || !ipc || typeof ipc.invoke !== 'function') return;
    try {
      const res = await ipc.invoke('ctx-panel:open-path', { filePath });
      if (res && !res.ok && res.error) {
        errorText = res.error;
        render();
      }
    } catch (err) {
      errorText = String(err?.message || err);
      render();
    }
  }

  async function openGeminiDir(sub) {
    if (!ipc || typeof ipc.invoke !== 'function') return;
    try {
      const res = await ipc.invoke('ctx-panel:open-gemini-dir', { sub });
      if (res && !res.ok && res.error) {
        errorText = res.error;
        render();
      }
    } catch (err) {
      errorText = String(err?.message || err);
      render();
    }
  }

  function readThemePalette() {
    const shell = document.querySelector('.agy-shell') || document.body;
    const cs = getComputedStyle(shell);
    const bodyCs = getComputedStyle(document.body);
    const pick = (name, fallback) => {
      const v = cs.getPropertyValue(name).trim() || bodyCs.getPropertyValue(name).trim();
      return v || fallback;
    };
    const isLight = document.body.dataset.awMode === 'light';
    return {
      isLight,
      panel: pick('--popover', isLight ? '#f6f7fb' : '#0a081e'),
      card: pick('--card', isLight ? '#ffffff' : '#181436'),
      border: pick('--border', isLight ? '#d0d5e2' : '#3c3570'),
      fg: pick('--foreground', isLight ? '#171923' : '#eeeaff'),
      muted: pick('--muted-foreground', isLight ? '#5a6275' : '#b8b0d8'),
      accent: pick('--primary', isLight ? '#5b46c4' : '#b9a3ff'),
      font: bodyCs.fontFamily || 'system-ui, -apple-system, sans-serif',
    };
  }

  function findSettingsButton() {
    const sidebar =
      document.querySelector('[aria-label="Sidebar"]') ||
      document.querySelector('nav.bg-sidebar') ||
      document.querySelector('.agy-inset-shell > div:first-child');
    const root = sidebar || document;
    const candidates = root.querySelectorAll('button, a, [role="button"]');
    let best = null;
    for (const el of candidates) {
      if (
        el.id === 'agy-ctx-panel-btn-host' ||
        el.closest('#agy-ctx-panel-btn-host') ||
        el.id === 'agy-mcp-panel-btn-host' ||
        el.closest('#agy-mcp-panel-btn-host') ||
        el.id === 'agy-fast-switch-btn-host' ||
        el.closest('#agy-fast-switch-btn-host')
      ) {
        continue;
      }
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^Settings$/i.test(txt)) {
        const r = el.getBoundingClientRect();
        if (r.width > 16 && r.height > 16 && r.left < 380 && r.top > window.innerHeight * 0.45) {
          best = el;
        }
      }
    }
    return best;
  }

  function svgEl(paths, size = 15, strokeWidth = 1.65) {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('width', String(size));
    s.setAttribute('height', String(size));
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', String(strokeWidth));
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(ns, d.tag || 'path');
      for (const [k, v] of Object.entries(d)) {
        if (k !== 'tag') p.setAttribute(k, String(v));
      }
      s.appendChild(p);
    }
    return s;
  }

  function iconBrain(size = 15) {
    return svgEl([
      { d: 'M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z' },
      { d: 'M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z' },
      { d: 'M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4' },
    ], size);
  }

  function iconRefresh(size = 13) {
    return svgEl([
      { d: 'M21 12a9 9 0 1 1-2.64-6.36' },
      { d: 'M21 3v6h-6' },
    ], size);
  }

  function iconTrash(size = 13) {
    return svgEl([
      { d: 'M3 6h18' },
      { d: 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2' },
      { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' },
    ], size);
  }

  function iconCheck(size = 12) {
    return svgEl([{ d: 'M20 6L9 17l-5-5' }], size, 2);
  }

  function iconX(size = 12) {
    return svgEl([{ d: 'M18 6L6 18' }, { d: 'M6 6l12 12' }], size, 2);
  }

  function iconOpen(size = 12) {
    return svgEl([
      { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' },
      { d: 'M15 3h6v6' },
      { d: 'M10 14L21 3' },
    ], size);
  }

  function iconChevron(down = true, size = 13) {
    return svgEl([{ d: down ? 'M6 9l6 6 6-6' : 'M18 15l-6-6-6 6' }], size, 1.8);
  }

  function iconFolder(size = 13) {
    return svgEl([
      { d: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' },
    ], size);
  }

  function ensurePopoverHost() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.id = 'agy-ctx-panel-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483002;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        *, *::before, *::after { box-sizing: border-box; }
        .cp-panel {
          position: fixed;
          pointer-events: auto;
          width: 376px;
          max-width: calc(100vw - 20px);
          max-height: min(520px, calc(100vh - 88px));
          display: flex;
          flex-direction: column;
          gap: 8px;
          padding: 10px;
          border-radius: 10px;
          font-family: var(--cp-font);
          color: var(--cp-fg);
          background: color-mix(in srgb, var(--cp-panel) 92%, transparent);
          backdrop-filter: blur(24px);
          -webkit-backdrop-filter: blur(24px);
          border: 1px solid color-mix(in srgb, var(--cp-border) 55%, transparent);
          box-shadow: 0 14px 40px rgba(0,0,0,0.48), 0 0 0 1px color-mix(in srgb, var(--cp-accent) 14%, transparent);
          transform-origin: bottom left;
        }
        .cp-panel[hidden] { display: none; }
        .cp-panel:not([hidden]) { animation: cp-pop .14s cubic-bezier(.16,1,.3,1); }
        @keyframes cp-pop {
          from { opacity: 0; transform: translateY(6px) scale(.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .cp-head {
          display: flex;
          align-items: center;
          gap: 7px;
          padding: 2px 4px 6px;
          border-bottom: 1px solid color-mix(in srgb, var(--cp-border) 35%, transparent);
        }
        .cp-head-title {
          font-size: 12.5px;
          font-weight: 600;
          letter-spacing: -0.01em;
        }
        .cp-spacer { flex: 1; }
        .cp-tabs {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 4px;
          padding: 3px;
          border-radius: 8px;
          background: color-mix(in srgb, var(--cp-card) 55%, transparent);
          border: 1px solid color-mix(in srgb, var(--cp-border) 30%, transparent);
        }
        .cp-tab {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
          border: 0;
          border-radius: 6px;
          padding: 5px 4px;
          background: transparent;
          color: var(--cp-muted);
          font: inherit;
          font-size: 11px;
          font-weight: 500;
          cursor: pointer;
          transition: background .12s ease, color .12s ease;
        }
        .cp-tab:hover { color: var(--cp-fg); }
        .cp-tab[data-active="true"] {
          background: color-mix(in srgb, var(--cp-accent) 20%, var(--cp-card));
          color: var(--cp-fg);
          font-weight: 600;
        }
        .cp-tab-cnt {
          font-size: 9.5px;
          opacity: 0.78;
          font-variant-numeric: tabular-nums;
        }
        .cp-search {
          width: 100%;
          height: 28px;
          padding: 0 9px;
          border-radius: 7px;
          border: 1px solid color-mix(in srgb, var(--cp-border) 45%, transparent);
          background: color-mix(in srgb, var(--cp-card) 65%, transparent);
          color: var(--cp-fg);
          font: inherit;
          font-size: 11.5px;
          outline: none;
        }
        .cp-search:focus {
          border-color: color-mix(in srgb, var(--cp-accent) 70%, transparent);
        }
        .cp-search::placeholder { color: var(--cp-muted); opacity: 0.75; }
        .cp-icon-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 24px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: var(--cp-muted);
          cursor: pointer;
          transition: background .12s ease, color .12s ease;
        }
        .cp-icon-btn:hover {
          background: color-mix(in srgb, var(--cp-fg) 10%, transparent);
          color: var(--cp-fg);
        }
        .cp-icon-btn.danger:hover {
          background: color-mix(in srgb, #ff5d73 16%, transparent);
          color: #ff7b8d;
        }
        .cp-list {
          display: flex;
          flex-direction: column;
          gap: 6px;
          overflow-y: auto;
          max-height: 300px;
          padding-right: 2px;
          scrollbar-width: thin;
        }
        .cp-card {
          display: flex;
          flex-direction: column;
          gap: 5px;
          padding: 8px 9px;
          border-radius: 8px;
          border: 1px solid color-mix(in srgb, var(--cp-border) 34%, transparent);
          background: color-mix(in srgb, var(--cp-card) 60%, transparent);
        }
        .cp-card-top {
          display: flex;
          align-items: center;
          gap: 6px;
          min-width: 0;
        }
        .cp-title {
          flex: 1;
          min-width: 0;
          font-size: 12px;
          font-weight: 600;
          color: var(--cp-fg);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .cp-badge {
          flex-shrink: 0;
          font-size: 9.5px;
          font-weight: 500;
          padding: 1px 5px;
          border-radius: 4px;
          color: var(--cp-accent);
          background: color-mix(in srgb, var(--cp-accent) 14%, transparent);
          border: 1px solid color-mix(in srgb, var(--cp-accent) 26%, transparent);
        }
        .cp-date {
          flex-shrink: 0;
          font-size: 10px;
          color: var(--cp-muted);
        }
        .cp-actions {
          display: flex;
          align-items: center;
          gap: 2px;
          flex-shrink: 0;
        }
        .cp-preview {
          font-size: 11px;
          color: var(--cp-muted);
          line-height: 1.38;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          word-break: break-word;
        }
        .cp-body {
          font-size: 11px;
          color: var(--cp-fg);
          line-height: 1.42;
          white-space: pre-wrap;
          word-break: break-word;
          max-height: 170px;
          overflow-y: auto;
          padding: 6px 7px;
          border-radius: 6px;
          background: color-mix(in srgb, var(--cp-fg) 5%, transparent);
          border-top: 1px solid color-mix(in srgb, var(--cp-border) 25%, transparent);
        }
        .cp-path {
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 9.5px;
          color: var(--cp-muted);
          word-break: break-all;
        }
        .cp-empty {
          padding: 18px 10px;
          text-align: center;
          font-size: 11.5px;
          color: var(--cp-muted);
          line-height: 1.45;
        }
        .cp-foot {
          display: flex;
          align-items: center;
          gap: 6px;
          padding-top: 4px;
          border-top: 1px solid color-mix(in srgb, var(--cp-border) 35%, transparent);
        }
        .cp-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          height: 29px;
          padding: 0 10px;
          border-radius: 7px;
          font: inherit;
          font-size: 11.5px;
          font-weight: 500;
          cursor: pointer;
          transition: background .12s ease, border-color .12s ease;
        }
        .cp-btn-primary {
          flex: 1;
          color: var(--cp-fg);
          background: color-mix(in srgb, var(--cp-accent) 16%, var(--cp-card));
          border: 1px solid color-mix(in srgb, var(--cp-accent) 42%, transparent);
        }
        .cp-btn-primary:hover {
          background: color-mix(in srgb, var(--cp-accent) 24%, var(--cp-card));
          border-color: var(--cp-accent);
        }
        .cp-btn-ghost {
          color: var(--cp-muted);
          background: transparent;
          border: 1px solid color-mix(in srgb, var(--cp-border) 40%, transparent);
        }
        .cp-btn-ghost:hover {
          color: var(--cp-fg);
          background: color-mix(in srgb, var(--cp-fg) 8%, transparent);
        }
        .cp-status {
          font-size: 10.5px;
          color: #ff8596;
          padding: 2px 4px 0;
          word-break: break-word;
        }
      </style>
      <div class="cp-panel" hidden role="dialog" aria-label="Context and Memory Manager">
        <div class="cp-head"></div>
        <div class="cp-tabs"></div>
        <input class="cp-search" type="search" placeholder="Filter by name, content, or path..." />
        <div class="cp-list"></div>
        <div class="cp-foot"></div>
        <div class="cp-status" hidden></div>
      </div>
    `;

    const searchInput = shadow.querySelector('.cp-search');
    searchInput.addEventListener('input', (e) => {
      filterText = String(e.target.value || '');
      renderList();
    });

    document.body.appendChild(host);
  }

  function applyPaletteVars() {
    const p = readThemePalette();
    const apply = (el) => {
      if (!el) return;
      el.style.setProperty('--cp-panel', p.panel);
      el.style.setProperty('--cp-card', p.card);
      el.style.setProperty('--cp-border', p.border);
      el.style.setProperty('--cp-fg', p.fg);
      el.style.setProperty('--cp-muted', p.muted);
      el.style.setProperty('--cp-accent', p.accent);
      el.style.setProperty('--cp-font', p.font);
    };
    apply(host);
    apply(btnHost);
  }

  function positionPanel() {
    if (!shadow || !open) return;
    const panel = shadow.querySelector('.cp-panel');
    if (!panel || !btnHost) return;
    const r = btnHost.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 386));
    const bottom = Math.max(12, window.innerHeight - r.top + 8);
    panel.style.left = Math.round(left) + 'px';
    panel.style.bottom = Math.round(bottom) + 'px';
  }

  function togglePanel(next) {
    open = typeof next === 'boolean' ? next : !open;
    confirmDeleteId = '';
    errorText = '';
    if (open) {
      ensurePopoverHost();
      applyPaletteVars();
      render();
      positionPanel();
      void refreshState(true);
    } else {
      render();
    }
  }

  function renderButton() {
    if (!btnShadow) return;
    const btn = btnShadow.querySelector('.cp-nav-btn');
    if (!btn) return;
    btn.setAttribute('aria-expanded', String(open));
    btn.toggleAttribute('data-open', open);
    const narrow = btnHost && btnHost.getBoundingClientRect().width < 96;
    const label = btnShadow.querySelector('.cp-nav-label');
    const pill = btnShadow.querySelector('.cp-nav-pill');
    if (label) label.hidden = Boolean(narrow);
    if (pill) {
      pill.textContent = `${memories.length}·${rules.length}`;
      pill.hidden = Boolean(narrow);
      pill.title = `${memories.length} memories, ${rules.length} rules, ${skills.length} skills, ${workflows.length} workflows`;
    }
  }

  function renderList() {
    if (!shadow) return;
    const list = shadow.querySelector('.cp-list');
    if (!list) return;

    const q = filterText.trim().toLowerCase();
    const rawItems =
      activeTab === 'memories'
        ? memories
        : activeTab === 'rules'
          ? rules
          : activeTab === 'skills'
            ? skills
            : workflows;

    const items = q
      ? rawItems.filter((it) => {
          const hay = [it.title, it.content, it.desc, it.filePath, it.badge, it.scope].join(' ').toLowerCase();
          return hay.includes(q);
        })
      : rawItems;

    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'cp-empty';
      empty.textContent = loading
        ? 'Loading workspace context...'
        : q
          ? `Nothing matches "${filterText}".`
          : `No ${activeTab} found in current workspace.`;
      list.replaceChildren(empty);
      return;
    }

    const cards = [];
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'cp-card';

      const top = document.createElement('div');
      top.className = 'cp-card-top';

      const title = document.createElement('span');
      title.className = 'cp-title';
      title.textContent = item.title;
      title.title = item.title;
      top.appendChild(title);

      const badgeText = item.scope || item.badge;
      if (badgeText) {
        const badge = document.createElement('span');
        badge.className = 'cp-badge';
        badge.textContent = badgeText;
        top.appendChild(badge);
      }

      if (item.updated) {
        const dt = document.createElement('span');
        dt.className = 'cp-date';
        dt.textContent = item.updated;
        top.appendChild(dt);
      }

      const actions = document.createElement('div');
      actions.className = 'cp-actions';

      if (item.filePath && !item.isBuiltin && ipc && typeof ipc.invoke === 'function') {
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'cp-icon-btn';
        openBtn.title = 'Open file';
        openBtn.appendChild(iconOpen(12));
        openBtn.onclick = (e) => {
          e.stopPropagation();
          void openFilePath(item.filePath);
        };
        actions.appendChild(openBtn);
      }

      const isExp = expanded.has(item.key);
      const hasMore = Boolean(item.content || item.filePath);
      if (hasMore) {
        const expBtn = document.createElement('button');
        expBtn.type = 'button';
        expBtn.className = 'cp-icon-btn';
        expBtn.title = isExp ? 'Collapse' : 'Inspect content';
        expBtn.appendChild(iconChevron(!isExp, 13));
        expBtn.onclick = (e) => {
          e.stopPropagation();
          if (expanded.has(item.key)) expanded.delete(item.key);
          else expanded.add(item.key);
          renderList();
        };
        actions.appendChild(expBtn);
      }

      if (activeTab === 'memories' && item.id) {
        if (confirmDeleteId === item.id) {
          const okBtn = document.createElement('button');
          okBtn.type = 'button';
          okBtn.className = 'cp-icon-btn danger';
          okBtn.title = 'Confirm delete memory';
          okBtn.appendChild(iconCheck(12));
          okBtn.onclick = (e) => {
            e.stopPropagation();
            void deleteMemory(item);
          };
          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'cp-icon-btn';
          cancelBtn.title = 'Cancel';
          cancelBtn.appendChild(iconX(12));
          cancelBtn.onclick = (e) => {
            e.stopPropagation();
            confirmDeleteId = '';
            renderList();
          };
          actions.append(okBtn, cancelBtn);
        } else {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'cp-icon-btn danger';
          delBtn.title = 'Delete memory';
          delBtn.disabled = busyId === item.id;
          delBtn.appendChild(iconTrash(13));
          delBtn.onclick = (e) => {
            e.stopPropagation();
            confirmDeleteId = item.id;
            renderList();
          };
          actions.appendChild(delBtn);
        }
      }

      top.appendChild(actions);
      card.appendChild(top);

      const snippet = item.desc || item.content;
      if (!isExp && snippet) {
        const prev = document.createElement('div');
        prev.className = 'cp-preview';
        prev.textContent = snippet.replace(/\s+/g, ' ');
        card.appendChild(prev);
      }

      if (isExp) {
        if (item.content) {
          const body = document.createElement('div');
          body.className = 'cp-body';
          body.textContent = item.content;
          card.appendChild(body);
        } else if (item.desc) {
          const body = document.createElement('div');
          body.className = 'cp-body';
          body.textContent = item.desc;
          card.appendChild(body);
        }
        if (item.filePath) {
          const pathEl = document.createElement('div');
          pathEl.className = 'cp-path';
          pathEl.textContent = item.filePath;
          card.appendChild(pathEl);
        }
      }

      cards.push(card);
    }

    list.replaceChildren(...cards);
  }

  function render() {
    applyPaletteVars();
    renderButton();
    if (!shadow) return;
    const panel = shadow.querySelector('.cp-panel');
    if (!panel) return;
    panel.hidden = !open;
    if (!open) return;

    const head = shadow.querySelector('.cp-head');
    const title = document.createElement('span');
    title.className = 'cp-head-title';
    title.textContent = 'Memories & Rules';
    const spacer = document.createElement('span');
    spacer.className = 'cp-spacer';
    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'cp-icon-btn';
    refBtn.title = 'Refresh';
    refBtn.appendChild(iconRefresh(13));
    refBtn.onclick = () => void refreshState(true);
    head.replaceChildren(iconBrain(14), title, spacer, refBtn);

    const tabsEl = shadow.querySelector('.cp-tabs');
    const tabDefs = [
      { id: 'memories', label: 'Memories', count: memories.length },
      { id: 'rules', label: 'Rules', count: rules.length },
      { id: 'skills', label: 'Skills', count: skills.length },
      { id: 'workflows', label: 'Flows', count: workflows.length },
    ];
    const tabNodes = tabDefs.map((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cp-tab';
      b.dataset.active = String(activeTab === t.id);
      const l = document.createElement('span');
      l.textContent = t.label;
      const c = document.createElement('span');
      c.className = 'cp-tab-cnt';
      c.textContent = String(t.count);
      b.append(l, c);
      b.onclick = () => {
        activeTab = t.id;
        confirmDeleteId = '';
        render();
      };
      return b;
    });
    tabsEl.replaceChildren(...tabNodes);

    renderList();

    const foot = shadow.querySelector('.cp-foot');
    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'cp-btn cp-btn-primary';
    reloadBtn.append(iconRefresh(13), document.createTextNode(loading ? 'Syncing...' : 'Refresh'));
    reloadBtn.onclick = () => void refreshState(true);

    const footNodes = [reloadBtn];
    if (ipc && typeof ipc.invoke === 'function') {
      const dirBtn = document.createElement('button');
      dirBtn.type = 'button';
      dirBtn.className = 'cp-btn cp-btn-ghost';
      dirBtn.title = 'Open ~/.gemini/antigravity';
      dirBtn.append(iconFolder(13), document.createTextNode(activeTab === 'memories' ? 'Memories dir' : '~/.gemini'));
      dirBtn.onclick = () => void openGeminiDir(activeTab === 'memories' ? 'memories' : 'root');
      footNodes.push(dirBtn);
    }
    foot.replaceChildren(...footNodes);

    const stEl = shadow.querySelector('.cp-status');
    stEl.hidden = !errorText;
    stEl.textContent = errorText;

    positionPanel();
  }

  function mountButton() {
    if (!alive) return;
    const settingsEl = findSettingsButton();
    if (!settingsEl) return;

    const scs = getComputedStyle(settingsEl);
    if (!btnHost) {
      btnHost = document.createElement('div');
      btnHost.id = 'agy-ctx-panel-btn-host';
      btnHost.style.cssText = 'display:block;width:100%;margin-bottom:2px;';
      btnShadow = btnHost.attachShadow({ mode: 'open' });
      btnShadow.innerHTML = `
        <style>
          :host { all: initial; display: block; width: 100%; }
          *, *::before, *::after { box-sizing: border-box; }
          .cp-nav-btn {
            display: flex;
            align-items: center;
            width: 100%;
            border: 0;
            background: transparent;
            color: var(--cp-muted);
            font-family: var(--cp-font);
            font-size: var(--cp-btn-size, 13px);
            font-weight: var(--cp-btn-weight, 500);
            line-height: 1.3;
            padding: var(--cp-btn-pad, 6px 10px);
            min-height: var(--cp-btn-h, 30px);
            border-radius: var(--cp-btn-rad, 6px);
            gap: 8px;
            cursor: pointer;
            text-align: left;
            transition: background .12s ease, color .12s ease;
            overflow: hidden;
          }
          .cp-nav-btn:hover, .cp-nav-btn[data-open="true"] {
            background: color-mix(in srgb, var(--cp-fg) 8%, transparent);
            color: var(--cp-fg);
          }
          .cp-nav-ico {
            display: inline-flex;
            align-items: center;
            flex-shrink: 0;
          }
          .cp-nav-ico svg { opacity: 0.9; }
          .cp-nav-label {
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .cp-nav-pill {
            margin-left: auto;
            font-size: 10.5px;
            color: var(--cp-muted);
            opacity: 0.8;
            font-variant-numeric: tabular-nums;
          }
        </style>
        <button class="cp-nav-btn" type="button" aria-expanded="false">
          <span class="cp-nav-ico"></span>
          <span class="cp-nav-label">Memory</span>
          <span class="cp-nav-pill">0·0</span>
        </button>
      `;
      btnShadow.querySelector('.cp-nav-ico').appendChild(iconBrain(15));
      btnShadow.querySelector('.cp-nav-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        togglePanel();
      });
    }

    btnHost.style.setProperty('--cp-btn-size', scs.fontSize || '13px');
    btnHost.style.setProperty('--cp-btn-weight', scs.fontWeight || '500');
    btnHost.style.setProperty('--cp-btn-pad', scs.padding || '6px 10px');
    btnHost.style.setProperty('--cp-btn-h', scs.height && parseFloat(scs.height) >= 24 ? scs.height : '30px');
    btnHost.style.setProperty('--cp-btn-rad', scs.borderRadius || '6px');

    const parent = settingsEl.parentElement;
    if (!parent) return;
    let anchor = settingsEl;
    const pcs = getComputedStyle(parent);
    if (pcs.display.includes('flex') && pcs.flexDirection === 'row' && parent.parentElement) {
      anchor = parent;
    }
    const container = anchor.parentElement;
    if (!container) return;

    // Stack above MCP (if installed), else above Fast switch, else above Settings.
    const mcpHost = document.getElementById('agy-mcp-panel-btn-host');
    const fsHost = document.getElementById('agy-fast-switch-btn-host');
    const targetBefore =
      mcpHost && mcpHost.parentElement === container
        ? mcpHost
        : fsHost && fsHost.parentElement === container
          ? fsHost
          : anchor;

    if (btnHost.parentElement !== container || btnHost.nextSibling !== targetBefore) {
      container.insertBefore(btnHost, targetBefore);
    }

    applyPaletteVars();
    renderButton();
  }

  function start() {
    ensurePopoverHost();
    mountButton();
    void refreshState(false);
    observer = new MutationObserver(() => {
      if (!mountTimer) {
        mountTimer = setTimeout(() => {
          mountTimer = 0;
          mountButton();
          applyPaletteVars();
        }, 160);
      }
    });
    observer.observe(document.getElementById('root') || document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-aw-theme', 'data-aw-mode'],
    });
    syncTimer = setInterval(() => void refreshState(false), 30000);
    window.addEventListener('resize', () => {
      positionPanel();
      renderButton();
    });
    document.addEventListener('pointerdown', (e) => {
      if (!open) return;
      const path = e.composedPath();
      if (path.includes(host) || path.includes(btnHost)) return;
      togglePanel(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        togglePanel(false);
      }
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
// END LOCAL CONTEXT PANEL
