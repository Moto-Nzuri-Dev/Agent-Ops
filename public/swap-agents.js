(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => Number(v || 0).toLocaleString();
  const when = v => v ? new Date(v).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const ROLE = { admin: 'Administrator', representative: 'Representative', driver: 'Driver', agent: 'Swap Agent', unknown: 'Opening / import' };
  const MOVE = { opening: 'Opening stock', allocation: 'Stock in', stock_out: 'Stock out', return: 'Return', adjustment: 'Adjustment' };
  const SIGN = t => (t === 'stock_out' ? '−' : '+');
  const POLL_MS = 20000;
  const TOKEN_KEYS = ['mn_swap_token', 'mn_admin_token', 'mn_rep_token', 'mn_driver_token'];

  let token = '', role = '', profile = null, timer = null, lastBalance = null;
  let roster = [], dash = null, tab = '';
  const selected = new Set(), qty = new Map();

  const store = {
    get: k => { try { return sessionStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } },
    del: k => { try { sessionStorage.removeItem(k); } catch { /* ignore */ } }
  };

  async function api(url, opts = {}) {
    const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) }, cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && token) { signOut(false); throw Error('Your session expired. Please sign in again.'); }
    if (!r.ok && r.status !== 207) throw Error(j.error || 'Request failed');
    return j;
  }
  function msg(id, t, bad = false) { const el = $(id); el.textContent = t; el.className = 'msg' + (bad ? ' bad' : ''); }
  let toastTimer;
  function toast(t, bad = false) {
    const el = $('toast'); el.textContent = t; el.className = 'toast' + (bad ? ' bad' : ''); el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 4500);
  }
  function show(which) { ['login', 'agentView', 'staffView'].forEach(x => { $(x).hidden = x !== which; }); }
  const visible = () => document.visibilityState === 'visible';

  /* ---------- session ---------- */
  // One sign-in for every portal: also store the token where the matching portal looks for it.
  const SHARED = { admin: { mn_admin_token: 't', mn_admin_email: 'e', mn_admin_id: 'i' }, representative: { mn_rep_token: 't', mn_rep_email: 'e' }, driver: { mn_driver_token: 't', mn_driver_email: 'e' } };
  function shareSession(t, r, u) { const m = SHARED[r]; if (!m) return; Object.entries(m).forEach(([k, w]) => store.set(k, w === 't' ? t : w === 'e' ? (u?.email || '') : (u?.id || ''))); }
  function clearShared(r) { Object.keys(SHARED[r] || {}).forEach(k => store.del(k)); }
  function startSession(t, r, p, u) {
    token = t; role = r; profile = p; store.set('mn_swap_token', t); store.del('mn_swap_signed_out'); shareSession(t, r, u);
    $('roleTag').textContent = (ROLE[r] || r).toUpperCase();
    clearInterval(timer);
    if (r === 'agent') { lastBalance = null; show('agentView'); loadAgent(); timer = setInterval(() => { if (visible()) loadAgent(true).catch(() => {}); }, POLL_MS); }
    else { openStaff(); timer = setInterval(() => { if (visible()) tick().catch(() => {}); }, POLL_MS); }
  }
  function signOut(flag = true) {
    clearInterval(timer); clearShared(role); token = ''; role = ''; store.del('mn_swap_token'); if (flag) store.set('mn_swap_signed_out', '1');
    selected.clear(); qty.clear(); show('login'); $('roleTag').textContent = 'STOCK MANAGEMENT';
  }
  async function boot() {
    if (!store.get('mn_swap_signed_out')) {
      for (const k of TOKEN_KEYS) {
        const t = store.get(k); if (!t) continue;
        try {
          const r = await fetch('/api/swap-agents/session', { headers: { Authorization: `Bearer ${t}` }, cache: 'no-store' });
          if (r.ok) { const j = await r.json(); startSession(t, j.role, j.profile, j.user); return; }
        } catch { /* try next */ }
        if (k === 'mn_swap_token') store.del(k);
      }
    }
    show('login');
  }
  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault(); const form = e.currentTarget, b = e.submitter; b.disabled = true; msg('loginMsg', 'Signing in…');
    try {
      const d = await api('/api/swap-agents/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      form.reset(); msg('loginMsg', ''); startSession(d.access_token, d.role, d.profile, d.user);
    } catch (x) { msg('loginMsg', x.message, true); } finally { b.disabled = false; }
  });
  $('agentLogout').onclick = () => signOut();
  $('staffLogout').onclick = () => signOut();

  /* ---------- swap agent view ---------- */
  async function loadAgent(quiet) {
    const d = await api('/api/swap-agents/me');
    profile = d.profile;
    $('agentName').textContent = profile.full_name;
    $('agentShop').textContent = `${profile.shop_name} · ${profile.agent_code}`;
    const bal = Number(d.balance);
    $('balance').textContent = num(bal);
    if (quiet && lastBalance !== null && bal !== lastBalance) toast(`Your balance changed: ${num(lastBalance)} → ${num(bal)} canisters`);
    lastBalance = bal;
    $('balanceNote').textContent = `Live balance · updated ${new Date().toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit' })}`;
    $('agentRows').innerHTML = (d.transactions || []).map(t => `<tr><td>${esc(when(t.created_at))}</td><td>${esc(MOVE[t.transaction_type] || t.transaction_type)}</td><td>${SIGN(t.transaction_type)}${esc(t.quantity)}</td><td>${esc(t.reference || '—')}</td><td>${esc(ROLE[t.recorded_by_role || 'unknown'] || t.recorded_by_role)}</td><td>${esc(t.notes || '—')}</td></tr>`).join('') || '<tr><td colspan="6">No stock movements recorded.</td></tr>';
  }
  $('movementForm').addEventListener('submit', async e => {
    e.preventDefault(); const form = e.currentTarget, b = e.submitter; b.disabled = true;
    try { await api('/api/swap-agents/movement', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) }); form.reset(); msg('movementMsg', 'Stock movement saved.'); await loadAgent(); }
    catch (x) { msg('movementMsg', x.message, true); } finally { b.disabled = false; }
  });
  $('agentRefresh').onclick = () => loadAgent().catch(x => msg('movementMsg', x.message, true));

  /* ---------- staff shell ---------- */
  function openStaff() {
    const admin = role === 'admin';
    $('staffKicker').textContent = admin ? 'ADMINISTRATION' : (role === 'driver' ? 'DRIVER STOCK DESK' : 'REPRESENTATIVE STOCK DESK');
    $('staffTitle').textContent = admin ? 'Swap Agents Control Centre' : 'Swap Agents Stock';
    $('staffWho').textContent = `${ROLE[role]} · ${profile?.email || profile?.full_name || ''}`;
    document.querySelectorAll('[data-admin]').forEach(el => { el.hidden = !admin; });
    show('staffView');
    setTab(admin ? 'dashboard' : 'stock');
  }
  function setTab(name) {
    tab = name;
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.tabpane').forEach(p => { p.hidden = p.id !== 'tab-' + name; });
    tick(true).catch(x => toast(x.message, true));
  }
  $('tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b && !b.hidden) setTab(b.dataset.tab); });
  async function tick(force) {
    if (tab === 'dashboard') return loadDashboard();
    // do not redraw the table while someone is typing a quantity
    if (!force && document.activeElement && document.activeElement.closest && document.activeElement.closest('.tabpane') && ['INPUT'].includes(document.activeElement.tagName)) return;
    return loadRoster();
  }
  async function loadRoster() {
    const d = await api(role === 'admin' && tab === 'roster' ? '/api/admin/swap-agents' : '/api/swap/roster');
    roster = d.data || [];
    if (tab === 'roster') renderRoster(); else renderStock();
  }

  /* ---------- quick stock ---------- */
  const lowAt = () => Number($('lowThreshold').value || 3);
  function stockFiltered() {
    const q = $('qsSearch').value.trim().toLowerCase(), f = $('qsFilter').value;
    return roster.filter(a => a.active !== false).filter(a => {
      if (f === 'low' && !(a.balance > 0 && a.balance <= lowAt())) return false;
      if (f === 'zero' && a.balance > 0) return false;
      return !q || [a.agent_code, a.shop_name, a.agent_name, a.location].some(x => String(x || '').toLowerCase().includes(q));
    });
  }
  function renderStock() {
    const rows = stockFiltered();
    $('qsRows').innerHTML = rows.map(a => {
      const cls = a.balance <= 0 ? 'bal zero' : a.balance <= lowAt() ? 'bal low' : 'bal';
      const canAdjust = role === 'admin';
      return `<tr data-id="${esc(a.id)}"><td><input type="checkbox" class="sel" data-sel="${esc(a.id)}" ${selected.has(a.id) ? 'checked' : ''} aria-label="Select ${esc(a.shop_name)}"></td><td>${esc(a.agent_code)}</td><td><b>${esc(a.shop_name)}</b><br><span class="muted">${esc(a.agent_name)}${a.location ? ' · ' + esc(a.location) : ''}</span></td><td><span class="${cls}">${num(a.balance)}</span></td><td><input class="q" type="number" min="1" step="1" inputmode="numeric" value="${esc(qty.get(a.id) ?? '')}" placeholder="Qty" data-q="${esc(a.id)}" aria-label="Quantity for ${esc(a.shop_name)}"></td><td><div class="actions"><button data-act="allocation" data-id="${esc(a.id)}">+ In</button><button class="out" data-act="stock_out" data-id="${esc(a.id)}">− Out</button><button class="light" data-act="return" data-id="${esc(a.id)}">Return</button>${canAdjust ? `<button class="light" data-act="adjustment" data-id="${esc(a.id)}" title="Admin correction: adds to the balance">Adjust +</button>` : ''}</div></td></tr>`;
    }).join('') || '<tr><td colspan="6">No agents match.</td></tr>';
    $('qsAll').checked = rows.length > 0 && rows.every(a => selected.has(a.id));
    updateBulk();
  }
  function updateBulk() { const n = selected.size; $('bulkBar').hidden = n === 0; $('bulkCount').textContent = `${n} selected`; }
  ['qsSearch', 'qsFilter'].forEach(id => $(id).addEventListener('input', renderStock));
  $('qsRows').addEventListener('input', e => { const q = e.target.dataset.q; if (q) qty.set(q, e.target.value); });
  $('qsRows').addEventListener('change', e => {
    const id = e.target.dataset.sel; if (!id) return;
    e.target.checked ? selected.add(id) : selected.delete(id); updateBulk();
  });
  $('qsAll').addEventListener('change', e => { stockFiltered().forEach(a => e.target.checked ? selected.add(a.id) : selected.delete(a.id)); renderStock(); });
  $('bulkClear').onclick = () => { selected.clear(); renderStock(); };
  $('qsRows').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.q) { e.preventDefault(); const row = e.target.closest('tr'); row.querySelector('[data-act="allocation"]').click(); } });

  $('qsRows').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.dataset.id, type = b.dataset.act, a = roster.find(x => x.id === id);
    const q = Number(qty.get(id)); if (!Number.isInteger(q) || q <= 0) { msg('qsMsg', 'Enter a whole number of canisters first.', true); const inp = b.closest('tr').querySelector('.q'); inp && inp.focus(); return; }
    if (type === 'stock_out' && q > a.balance) { msg('qsMsg', `${a.shop_name} only has ${num(a.balance)} canisters.`, true); return; }
    if (!confirm(`${MOVE[type]}: ${q} canister${q === 1 ? '' : 's'} — ${a.shop_name} (${a.agent_code})?`)) return;
    b.disabled = true;
    try {
      const r = await api('/api/swap/movement', { method: 'POST', body: JSON.stringify({ agent_id: id, transaction_type: type, quantity: q, reference: $('qsRef').value }) });
      qty.delete(id); msg('qsMsg', ''); toast(`${MOVE[type]} ${q} saved for ${a.shop_name}. New balance: ${num(r.data?.balance)}`);
      await loadRoster();
    } catch (x) { msg('qsMsg', x.message, true); } finally { b.disabled = false; }
  });
  $('bulkApply').onclick = async () => {
    const type = $('bulkType').value, q = Number($('bulkQty').value), ids = [...selected];
    if (!Number.isInteger(q) || q <= 0) { msg('qsMsg', 'Enter a whole number of canisters for each agent.', true); return; }
    if (!confirm(`${MOVE[type]}: ${q} canister${q === 1 ? '' : 's'} for each of ${ids.length} agent${ids.length === 1 ? '' : 's'}?`)) return;
    const b = $('bulkApply'); b.disabled = true;
    try {
      const d = await api('/api/swap/movements/bulk', { method: 'POST', body: JSON.stringify({ transaction_type: type, reference: $('qsRef').value, items: ids.map(agent_id => ({ agent_id, quantity: q })) }) });
      const failed = (d.results || []).filter(r => !r.ok);
      (d.results || []).filter(r => r.ok).forEach(r => selected.delete(r.agent_id));
      if (failed.length) { const name = id => roster.find(x => x.id === id)?.shop_name || id; msg('qsMsg', `${(d.results.length - failed.length)} saved, ${failed.length} failed: ` + failed.map(f => `${name(f.agent_id)} (${f.error})`).join('; '), true); }
      else { msg('qsMsg', ''); toast(`${MOVE[type]} saved for ${ids.length} agents.`); }
      await loadRoster();
    } catch (x) { msg('qsMsg', x.message, true); } finally { b.disabled = false; }
  };

  /* ---------- roster (admin) ---------- */
  function renderRoster() {
    const q = $('rosterSearch').value.trim().toLowerCase();
    const rows = roster.filter(a => !q || [a.agent_code, a.shop_name, a.agent_name, a.location, a.phone].some(x => String(x || '').toLowerCase().includes(q)));
    $('rosterRows').innerHTML = rows.map(a => {
      const acct = Array.isArray(a.swap_agent_accounts) ? a.swap_agent_accounts[0] : a.swap_agent_accounts;
      return `<tr class="${a.active ? '' : 'inactive'}"><td>${esc(a.agent_code)}</td><td><b>${esc(a.shop_name)}</b><br><span class="muted">${esc(a.agent_name)}${a.active ? '' : ' · inactive'}</span></td><td>${esc(a.location || '—')}</td><td>${esc(a.phone || '—')}</td><td>${num(a.initial_stock)}</td><td><b>${num(a.balance)}</b></td><td>${acct ? `<span class="pill">Login active</span><br><span class="muted">${esc(acct.email)}</span>` : '<span class="muted">No login yet</span>'}</td><td><div class="actions">${acct ? '' : `<button data-create="${esc(a.id)}">Create login</button>`}<button class="light" data-edit="${esc(a.id)}">Edit</button><button class="light" data-history="${esc(a.id)}">History</button><button class="light" data-toggle="${esc(a.id)}">${a.active ? 'Deactivate' : 'Activate'}</button></div></td></tr>`;
    }).join('') || '<tr><td colspan="8">No agents found.</td></tr>';
  }
  $('rosterSearch').addEventListener('input', renderRoster);
  $('rosterRefresh').onclick = () => loadRoster().catch(x => msg('rosterMsg', x.message, true));

  const agentDlg = $('agentDialog'), agentForm = $('agentForm');
  let editingId = null;
  function openAgentDialog(a) {
    editingId = a ? a.id : null; agentForm.reset(); msg('agentDlgMsg', '');
    $('agentDlgTitle').textContent = a ? `Edit ${a.shop_name}` : 'Add Swap Agent';
    $('agentDlgHint').textContent = a ? 'Stock levels are changed through stock movements, not here.' : 'A code (SA-###) is assigned automatically. Opening stock is posted to the stock ledger.';
    $('openingRow').hidden = !!a; $('agentSave').textContent = a ? 'Save changes' : 'Add agent';
    if (a) { agentForm.agent_name.value = a.agent_name || ''; agentForm.shop_name.value = a.shop_name || ''; agentForm.location.value = a.location || ''; agentForm.phone.value = a.phone || ''; }
    agentDlg.showModal(); agentForm.agent_name.focus();
  }
  $('addAgentBtn').onclick = () => openAgentDialog(null);
  agentForm.addEventListener('submit', async e => {
    e.preventDefault(); const b = $('agentSave'); b.disabled = true; msg('agentDlgMsg', '');
    const body = Object.fromEntries(new FormData(agentForm));
    try {
      if (editingId) { delete body.opening_stock; await api(`/api/admin/swap-agents/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) }); toast('Agent details updated.'); }
      else { const r = await api('/api/admin/swap-agents', { method: 'POST', body: JSON.stringify(body) }); toast(`${body.shop_name} added as ${r.data.agent_code} with ${num(r.data.balance)} canisters.`); }
      agentDlg.close(); await loadRoster();
    } catch (x) { msg('agentDlgMsg', x.message, true); } finally { b.disabled = false; }
  });
  const accountDlg = $('accountDialog'), accountForm = $('accountForm');
  let accountFor = null;
  accountForm.addEventListener('submit', async e => {
    e.preventDefault(); msg('accountMsg', '');
    try { await api(`/api/admin/swap-agents/${accountFor}/account`, { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(accountForm))) }); accountDlg.close(); toast('Login created. Share the details with the agent privately.'); await loadRoster(); }
    catch (x) { msg('accountMsg', x.message, true); }
  });
  document.addEventListener('click', e => { const c = e.target.closest('[data-close]'); if (c) c.closest('dialog').close(); });

  $('rosterRows').addEventListener('click', async e => {
    const c = e.target.closest('[data-create]'), ed = e.target.closest('[data-edit]'), h = e.target.closest('[data-history]'), t = e.target.closest('[data-toggle]');
    try {
      if (c) { const a = roster.find(x => x.id === c.dataset.create); accountFor = a.id; accountForm.reset(); accountForm.full_name.value = a.agent_name; $('accountFor').textContent = `${a.shop_name} (${a.agent_code})`; msg('accountMsg', ''); accountDlg.showModal(); }
      else if (ed) openAgentDialog(roster.find(x => x.id === ed.dataset.edit));
      else if (h) {
        const a = roster.find(x => x.id === h.dataset.history), d = await api(`/api/admin/swap-agents/${a.id}/transactions`);
        $('historyTitle').textContent = `${a.shop_name} (${a.agent_code}) — balance ${num(a.balance)}`;
        $('historyRows').innerHTML = (d.data || []).map(x => `<tr><td>${esc(when(x.created_at))}</td><td>${esc(MOVE[x.transaction_type] || x.transaction_type)}</td><td>${SIGN(x.transaction_type)}${esc(x.quantity)}</td><td>${esc(x.reference || '—')}</td><td>${esc(ROLE[x.recorded_by_role || 'unknown'] || x.recorded_by_role)}${x.recorded_by_email ? '<br><span class="muted">' + esc(x.recorded_by_email) + '</span>' : ''}</td><td>${esc(x.notes || '—')}</td></tr>`).join('') || '<tr><td colspan="6">No movements yet.</td></tr>';
        $('historyDialog').showModal();
      } else if (t) {
        const a = roster.find(x => x.id === t.dataset.toggle);
        if (!confirm(a.active ? `Deactivate ${a.shop_name}? It keeps its history but cannot receive or record stock.` : `Reactivate ${a.shop_name}?`)) return;
        await api(`/api/admin/swap-agents/${a.id}`, { method: 'PATCH', body: JSON.stringify({ active: !a.active }) }); await loadRoster();
      }
    } catch (x) { msg('rosterMsg', x.message, true); }
  });
  $('exportCsv').onclick = async () => {
    try {
      const r = await fetch('/api/admin/swap-agents/export/ledger.csv', { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw Error('Export failed');
      const url = URL.createObjectURL(await r.blob()), a = document.createElement('a');
      a.href = url; a.download = `swap-agent-ledger-${new Date().toISOString().slice(0, 10)}.csv`; document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } catch (x) { msg('rosterMsg', x.message, true); }
  };

  /* ---------- dashboard (admin) ---------- */
  const kpi = (label, value, note, cls = '') => `<div class="kpi ${cls}"><span>${esc(label)}</span><b>${esc(value)}</b>${note ? `<em>${esc(note)}</em>` : ''}</div>`;
  async function loadDashboard() {
    dash = await api(`/api/admin/swap-agents/dashboard?low=${encodeURIComponent(lowAt())}&days=${encodeURIComponent($('chartDays').value)}`);
    renderDashboard();
  }
  function renderDashboard() {
    const d = dash, t = d.totals || {}, p = d.periods || {}, z = { allocated: 0, stock_out: 0, returned: 0, movements: 0 };
    const td = p.today || z, w = p.last_7_days || z, m = p.last_30_days || z;
    $('dashStamp').textContent = `Updated ${new Date(d.generated_at).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit', second: '2-digit' })} · refreshes every 20s`;
    $('kpis').innerHTML = [
      kpi('Canisters in stock', num(t.canisters_in_stock), `${num(t.opening_stock)} opening · ${num(t.allocated_total)} added since`, 'primary'),
      kpi('Active swap agents', num(t.active_agents), `${num(t.agents)} registered`),
      kpi('Agents with logins', `${num(t.agents_with_accounts)} / ${num(t.active_agents)}`, ''),
      kpi('Stock out today', num(td.stock_out), `${num(td.movements)} movements today`),
      kpi('Stock out · 7 days', num(w.stock_out), `${num(w.allocated)} added · ${num(w.returned)} returned`),
      kpi('Stock out · 30 days', num(m.stock_out), `${num(m.allocated)} added · ${num(m.returned)} returned`),
      kpi('Low stock', num(t.low_stock_agents), `at or below ${num(d.low_threshold)}`, t.low_stock_agents ? 'warn' : ''),
      kpi('Out of stock', num(t.out_of_stock_agents), 'zero canisters', t.out_of_stock_agents ? 'bad' : ''),
      kpi('No movement · 14 days', num(t.no_movement_14_days), 'active agents'),
      kpi('Lifetime issued', num(t.stock_out_total), `${num(t.returned_total)} returned`)
    ].join('');
    $('chart').innerHTML = chartSvg(d.daily || []);
    $('lowNote').textContent = `Active agents with ${num(d.low_threshold)} or fewer canisters`;
    $('lowRows').innerHTML = (d.low_stock || []).map(a => `<tr><td><b>${esc(a.shop_name)}</b><br><span class="muted">${esc(a.agent_code)} · ${esc(a.agent_name)}</span></td><td><span class="bal ${Number(a.balance) <= 0 ? 'zero' : 'low'}">${num(a.balance)}</span></td><td>${num(a.stock_out_30d)}</td><td>${a.phone ? `<a href="tel:${esc(String(a.phone).replace(/[^0-9+]/g, ''))}">${esc(a.phone)}</a>` : '—'}</td><td><button class="light" data-restock="${esc(a.agent_code)}">Add stock</button></td></tr>`).join('') || '<tr><td colspan="5">Every active agent is above the threshold.</td></tr>';
    const max = Math.max(1, ...(d.top_movers || []).map(a => Number(a.stock_out_30d)));
    $('topMovers').innerHTML = (d.top_movers || []).map(a => `<div class="mover"><div><b>${esc(a.shop_name)}</b><span class="muted"> ${esc(a.agent_code)}</span></div><svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="6" rx="3"/><rect class="fill" width="${Math.max(2, (Number(a.stock_out_30d) / max) * 100).toFixed(1)}" height="6" rx="3"/></svg><span>${num(a.stock_out_30d)} out · ${num(a.balance)} left</span></div>`).join('') || '<p class="muted">No stock-out activity in the last 30 days.</p>';
    $('recorderRows').innerHTML = (d.by_recorder || []).map(r => `<tr><td>${esc(ROLE[r.role] || r.role)}</td><td>${esc(r.email)}</td><td>${num(r.entries)}</td><td>${num(r.canisters)}</td><td>${esc(when(r.last_entry))}</td></tr>`).join('') || '<tr><td colspan="5">No entries yet.</td></tr>';
    $('recentRows').innerHTML = (d.recent || []).map(r => `<tr><td>${esc(when(r.created_at))}</td><td>${esc(r.shop_name)}</td><td>${esc(MOVE[r.transaction_type] || r.transaction_type)}</td><td>${SIGN(r.transaction_type)}${num(r.quantity)}</td><td>${esc(ROLE[r.role || 'unknown'] || r.role)}</td></tr>`).join('') || '<tr><td colspan="5">No movements yet.</td></tr>';
  }
  function chartSvg(days) {
    if (!days.length) return '<p class="muted">No data.</p>';
    const W = 760, H = 240, L = 36, B = 28, T = 10, R = 8, iw = W - L - R, ih = H - T - B;
    const rawMax = Math.max(1, ...days.flatMap(x => [x.allocation, x.stock_out, x.returned].map(Number)));
    const niceMax = Math.max(4, Math.ceil(rawMax / 4) * 4);
    const gw = iw / days.length, bw = Math.min(14, (gw - 6) / 3);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily stock in, stock out and returns">`;
    for (let i = 0; i <= 4; i++) { const y = T + ih - (ih * i) / 4, v = Math.round((niceMax * i) / 4); s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text class="ax" x="${L - 6}" y="${y + 4}" text-anchor="end">${v}</text>`; }
    days.forEach((x, i) => {
      const cx = L + gw * i + gw / 2, label = String(x.day).slice(5).replace('-', '/');
      [['k-in', x.allocation], ['k-out', x.stock_out], ['k-ret', x.returned]].forEach(([cls, val], j) => {
        const h = (Number(val) / niceMax) * ih; if (h <= 0) return;
        s += `<rect class="${cls}" x="${(cx - bw * 1.5 + j * bw).toFixed(1)}" y="${(T + ih - h).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${h.toFixed(1)}" rx="2"><title>${esc(x.day)}: ${num(val)}</title></rect>`;
      });
      if (days.length <= 14 || i % 2 === 0) s += `<text class="ax" x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(label)}</text>`;
    });
    return s + '</svg>';
  }
  $('dashRefresh').onclick = () => loadDashboard().catch(x => toast(x.message, true));
  $('chartDays').addEventListener('change', () => loadDashboard().catch(x => toast(x.message, true)));
  $('lowThreshold').addEventListener('change', () => { if (tab === 'dashboard') loadDashboard().catch(x => toast(x.message, true)); });
  $('lowRows').addEventListener('click', e => {
    const b = e.target.closest('[data-restock]'); if (!b) return;
    $('qsSearch').value = b.dataset.restock; $('qsFilter').value = 'all'; setTab('stock');
  });

  document.addEventListener('visibilitychange', () => { if (visible() && token) { role === 'agent' ? loadAgent(true).catch(() => {}) : tick().catch(() => {}); } });
  if (/[?&]embed=1/.test(location.search)) document.body.classList.add('embed');
  boot();
})();
