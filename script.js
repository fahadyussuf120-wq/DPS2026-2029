const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = n => 'TZS ' + Number(n).toLocaleString('en-US');
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const configured = !SUPABASE_URL.includes('WEKA') && !SUPABASE_KEY.includes('WEKA');
const sb = configured ? supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;

let db, me, summary;
let tab = 'dashboard';
let fundId = '';
let query = '';
let filter = 'all';

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t.timer); t.timer = setTimeout(() => t.classList.remove('show'), 4000);
}
const must = ({ data, error }) => { if (error) throw error; return data; };
async function all(table, order) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const part = must(await sb.from(table).select('*').order(order).range(from, from + 999));
    rows.push(...part);
    if (part.length < 1000) return rows;
  }
}
async function load() {
  const user = must(await sb.auth.getSession()).session?.user;
  if (!user) return showLogin();
  const admin = must(await sb.from('admins').select('user_id')).length > 0;
  const [students, funds, payments, expenses] = await Promise.all([all('students', 'reg'), all('funds', 'name'), all('payments', 'date'), all('expenses', 'date')]);
  const own = admin ? null : students.find(s => s.user_id === user.id);
  if (!admin && !own) { await sb.auth.signOut(); toast('Akaunti hii haijasajiliwa'); return showLogin(); }
  me = { admin, student: own };
  db = { students, funds: funds.map(f => ({ ...f, due: f.due || '' })), payments: payments.map(p => ({ ...p, fund: p.fund_id })), expenses, log: admin ? must(await sb.from('log').select('*').order('id', { ascending: false }).limit(50)) : [] };
  if (own && !own.approved) return showPending();
  summary = must(await sb.rpc('class_summary'));
  render();
}
// Fanya badiliko kwenye server, kisha pakia upya
async function act(request, done = 'Imehifadhiwa') {
  try { const data = must(await request); toast(done); await load(); return { data }; }
  catch (e) { toast('Imeshindikana: ' + e.message); return false; }
}

function screen(html) {
  $('#nav').hidden = true; $('#logoutBtn').hidden = true; $('#who').textContent = 'Darasa la 26DPS';
  $('#view').innerHTML = `<div class="card login">${html}</div>`;
}
function showLogin(role = 'student') {
  screen(`<div class="row"><button type="button" class="${role === 'student' ? '' : 'ghost'}" data-role="student">Mwanafunzi</button><button type="button" class="${role === 'admin' ? '' : 'ghost'}" data-role="admin">Admin</button></div>
    <h2>Ingia</h2><form id="loginForm" data-kind="${role}">
    ${role === 'student' ? field('Reg No', 'user', '', 'text', 'required autocomplete="username" placeholder="26DPS001"') : field('Email', 'user', '', 'email', 'required autocomplete="username"')}
    ${field('Password', 'pass', '', 'password', 'required autocomplete="current-password"')}
    <button type="submit">Ingia</button></form>
    ${role === 'student' ? '<p>Huna akaunti? <button type="button" class="ghost small" data-screen="register">Tengeneza akaunti</button></p><p><small>Umesahau password? Muone mweka hazina.</small></p>' : ''}`);
}
function showRegister() {
  screen(`<h2>Tengeneza akaunti</h2><form id="registerForm">
    ${field('Reg No', 'user', '', 'text', 'required autocomplete="username" placeholder="26DPS001"')}
    ${passwordFields()}<button type="submit">Tengeneza akaunti</button></form>
    <p>Tayari una akaunti? <button type="button" class="ghost small" data-role="student">Ingia</button></p>`);
}
function showPending() {
  screen(`<h2>Akaunti inasubiri idhini</h2><p>Mjulishe mweka hazina aidhinishe akaunti yako, kisha ingia tena.</p><button type="button" data-screen="signout">Toka</button>`);
}
const passwordFields = () => field('Password mpya (angalau herufi 8)', 'pass', '', 'password', 'required minlength="8" autocomplete="new-password"') + field('Rudia password', 'again', '', 'password', 'required minlength="8" autocomplete="new-password"');
async function changePassword(d) {
  if (d.pass !== d.again) return toast('Password hazifanani');
  const { error } = await sb.auth.updateUser({ password: d.pass });
  if (error) return toast('Imeshindikana: ' + error.message);
  toast('Password imebadilishwa');
}

/* ---------- hesabu ---------- */
const sum = list => list.reduce((a, x) => a + x.amount, 0);
const student = reg => db.students.find(s => s.reg === reg);
const fund = () => db.funds.find(f => f.id === fundId) || db.funds[db.funds.length - 1];
const paid = (reg, id) => sum(db.payments.filter(p => p.reg === reg && p.fund === id));
function status(reg, f) {
  const p = paid(reg, f.id);
  if (p >= f.amount) return { key: 'full', label: 'Amelipa', cls: 'green', paid: p, debt: 0 };
  if (p > 0) return { key: 'part', label: 'Sehemu', cls: 'amber', paid: p, debt: f.amount - p };
  return { key: 'none', label: 'Hajalipa', cls: 'red', paid: 0, debt: f.amount };
}

/* ---------- dirisha la fomu ---------- */
let onSubmit = null;
function openModal(title, body, handler, okText = 'Hifadhi') {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = body;
  $('#modalOk').textContent = okText;
  $('#modalOk').hidden = !handler;
  onSubmit = handler;
  $('#modal').showModal();
}
$('#modalCancel').onclick = () => $('#modal').close();
$('#modalForm').onsubmit = async e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  for (const k in data) data[k] = data[k].trim();
  if (!onSubmit) return;
  $('#modalOk').disabled = true;
  if (await onSubmit(data) !== false) $('#modal').close();
  $('#modalOk').disabled = false;
};
const field = (label, name, value = '', type = 'text', extra = 'required') =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const options = (list, selected) =>
  list.map(([v, t]) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(t)}</option>`).join('');
const select = (label, name, list, selected) =>
  `<label>${label}<select name="${name}" required>${options(list, selected)}</select></label>`;
const amountField = (label, value) => field(label, 'amount', value, 'number', 'required min="1" step="1" inputmode="numeric"');

function fundForm(id) {
  const f = db.funds.find(x => x.id === id) || { name: '', amount: '', due: '' };
  openModal(id ? 'Hariri mchango' : 'Aina mpya ya mchango',
    field('Jina la mchango', 'name', f.name) + amountField('Kiasi kwa kila mwanafunzi (TZS)', f.amount) +
    field('Tarehe ya mwisho (hiari)', 'due', f.due, 'date', ''),
    d => {
      if (!d.name) return false;
      const row = { name: d.name, amount: Number(d.amount), due: d.due || null };
      return act(id ? sb.from('funds').update(row).eq('id', id) : sb.from('funds').insert(row));
    });
}

function paymentForm(id, reg) {
  if (!db.funds.length) { toast('Anza kwa kuongeza aina ya mchango'); return fundForm(); }
  const p = db.payments.find(x => x.id === id) || { reg: reg || '', fund: fund().id, amount: '', date: today(), method: 'Taslimu', note: '' };
  openModal(id ? 'Hariri malipo' : 'Pokea malipo',
    select('Mwanafunzi', 'reg', [['', 'Chagua...'], ...[...db.students].sort((a, b) => a.name.localeCompare(b.name)).map(s => [s.reg, `${s.name} (${s.reg})`])], p.reg) +
    select('Mchango', 'fund', db.funds.map(f => [f.id, f.name]), p.fund) +
    amountField('Kiasi (TZS)', p.amount) + field('Tarehe', 'date', p.date, 'date') +
    select('Njia ya malipo', 'method', [['Taslimu', 'Taslimu'], ['Simu', 'Simu'], ['Benki', 'Benki']], p.method) +
    field('Maelezo (hiari)', 'note', p.note, 'text', ''),
    d => {
      const f = db.funds.find(x => x.id === d.fund);
      const amount = Number(d.amount);
      const total = paid(d.reg, d.fund) - (id && p.reg === d.reg && p.fund === d.fund ? p.amount : 0) + amount;
      if (total > f.amount && !confirm(`Jumla itakuwa ${money(total)}, zaidi ya kinachotakiwa ${money(f.amount)}. Endelea?`)) return false;
      const row = { reg: d.reg, fund_id: d.fund, amount, date: d.date, method: d.method, note: d.note };
      fundId = d.fund;
      return act(id ? sb.from('payments').update(row).eq('id', id) : sb.from('payments').insert(row));
    });
}

function expenseForm(id) {
  const x = db.expenses.find(e => e.id === id) || { reason: '', amount: '', date: today() };
  openModal(id ? 'Hariri matumizi' : 'Ongeza matumizi',
    field('Sababu', 'reason', x.reason) + amountField('Kiasi (TZS)', x.amount) + field('Tarehe', 'date', x.date, 'date'),
    d => {
      if (!d.reason) return false;
      const amount = Number(d.amount);
      const balance = sum(db.payments) - sum(db.expenses) + (id ? x.amount : 0);
      if (amount > balance && !confirm(`Matumizi yanazidi salio (${money(balance)}). Endelea?`)) return false;
      const row = { reason: d.reason, amount, date: d.date };
      return act(id ? sb.from('expenses').update(row).eq('id', id) : sb.from('expenses').insert(row));
    });
}

function studentForm(reg) {
  const s = student(reg) || { name: '', reg: '', sex: 'M' };
  openModal(reg ? 'Hariri mwanafunzi' : 'Ongeza mwanafunzi',
    field('Jina kamili', 'name', s.name) + (reg ? `<p>Reg No: ${esc(reg)}</p>` : field('Reg No', 'reg')) +
    select('Jinsia', 'sex', [['M', 'Mvulana'], ['F', 'Msichana']], s.sex),
    async d => {
      if (!d.name) return false;
      if (reg) return act(sb.from('students').update({ name: d.name, sex: d.sex }).eq('reg', reg));
      return act(sb.from('students').insert({ reg: d.reg.toUpperCase(), name: d.name, sex: d.sex }));
    });
}

function studentDetail(reg) {
  const s = student(reg);
  const rows = db.funds.map(f => { const t = status(reg, f); return `<div class="item"><div>${esc(f.name)}<small>Amelipa ${money(t.paid)}</small></div><div class="right ${t.cls}">${t.label}<small>Deni ${money(t.debt)}</small></div></div>`; }).join('') || '<p>Bado hakuna mchango.</p>';
  openModal(s.name, `<p>${esc(s.reg)}</p><p>Akaunti: <b>${!s.user_id ? 'hajajisajili' : s.approved ? 'imeidhinishwa' : 'inasubiri idhini'}</b></p>${rows}<div class="row end">
    <button type="button" data-do="pay" data-id="${esc(reg)}">Pokea malipo</button>
    <button type="button" class="ghost" data-do="editStudent" data-id="${esc(reg)}">Hariri</button>
    <button type="button" class="danger" data-do="delStudent" data-id="${esc(reg)}">Futa</button>
    ${s.user_id ? `<button type="button" class="ghost" data-do="resetAccount" data-id="${esc(reg)}">Weka upya akaunti</button>` : ''}</div>`, null);
}

/* ---------- kurasa ---------- */
const stat = (label, value, cls = '') => `<div class="card"><span>${label}</span><b class="${cls}">${value}</b></div>`;
const actions = (kind, id) => `<button type="button" class="ghost small" data-do="edit${kind}" data-id="${esc(id)}">Hariri</button> <button type="button" class="danger small" data-do="del${kind}" data-id="${esc(id)}">Futa</button>`;
const fundPicker = () => `<select id="fundPick" aria-label="Chagua mchango">${options(db.funds.map(f => [f.id, f.name]), fund().id)}</select>`;

const adminViews = {
  dashboard() {
    const inn = sum(db.payments), out = sum(db.expenses), f = fund();
    let html = `<div class="stats">${stat('Zilizokusanywa', money(inn), 'green')}${stat('Matumizi', money(out), 'red')}${stat('Salio', money(inn - out))}${stat('Wanafunzi', db.students.length)}</div>`;
    const waiting = db.students.filter(s => s.user_id && !s.approved);
    if (waiting.length) html += `<div class="card"><h2>Akaunti zinazosubiri idhini (${waiting.length})</h2>${waiting.map(s => `<div class="item"><div>${esc(s.name)}<small>${esc(s.reg)}</small></div><div class="right"><button type="button" class="small" data-do="approve" data-id="${esc(s.reg)}">Idhinisha</button> <button type="button" class="danger small" data-do="resetAccount" data-id="${esc(s.reg)}">Kataa</button></div></div>`).join('')}</div>`;
    if (!f) return html + `<div class="card"><h2>Anza hapa</h2><p>Ongeza aina ya mchango (mfano: Mchango wa mwezi), kisha anza kupokea malipo.</p><button type="button" data-do="addFund">Ongeza mchango</button></div>`;
    const t = db.students.map(s => status(s.reg, f));
    const count = k => t.filter(x => x.key === k).length;
    const target = f.amount * db.students.length;
    const got = sum(db.payments.filter(p => p.fund === f.id));
    html += `<div class="row">${fundPicker()}<button type="button" data-do="addFund">+ Mchango</button></div>
      <div class="card"><h2>${esc(f.name)}</h2><div>${money(got)} kati ya ${money(target)}</div>
      <div class="bar"><i style="width:${target ? Math.min(100, got / target * 100) : 0}%"></i></div>
      <p><span class="green">Wamelipa: ${count('full')}</span> · <span class="amber">Sehemu: ${count('part')}</span> · <span class="red">Hawajalipa: ${count('none')}</span></p>
      <p>${money(f.amount)} kwa kila mmoja${f.due ? ' · mwisho ' + esc(f.due) : ''}</p>
      <div class="row"><button type="button" data-do="copyDebtors">Nakili orodha ya wadeni</button>${actions('Fund', f.id)}</div></div>`;
    return html;
  },
  payments() {
    const list = [...db.payments].sort((a, b) => b.date.localeCompare(a.date));
    return `<div class="row"><button type="button" data-do="pay">+ Pokea malipo</button></div><div class="card">` +
      (list.map(p => `<div class="item"><div>${esc(student(p.reg)?.name || p.reg)}<small>${esc(db.funds.find(f => f.id === p.fund)?.name)} · ${esc(p.date)} · ${esc(p.method)}${p.note ? ' · ' + esc(p.note) : ''}</small></div><div class="right"><b class="green">${money(p.amount)}</b><br>${actions('Payment', p.id)}</div></div>`).join('') || '<p>Bado hakuna malipo.</p>') + '</div>';
  },
  expenses() {
    const list = [...db.expenses].sort((a, b) => b.date.localeCompare(a.date));
    return `<div class="row"><button type="button" data-do="addExpense">+ Ongeza matumizi</button></div><div class="card">` +
      (list.map(x => `<div class="item"><div>${esc(x.reason)}<small>${esc(x.date)}</small></div><div class="right"><b class="red">${money(x.amount)}</b><br>${actions('Expense', x.id)}</div></div>`).join('') || '<p>Bado hakuna matumizi.</p>') + '</div>';
  },
  students() {
    const f = fund();
    return `<div class="row"><input id="search" type="search" placeholder="Tafuta jina au Reg No" value="${esc(query)}">
      <select id="filter" aria-label="Chuja">${options([['all', 'Wote'], ['M', 'Wavulana'], ['F', 'Wasichana'], ...(f ? [['full', 'Wamelipa'], ['part', 'Sehemu'], ['none', 'Hawajalipa']] : [])], filter)}</select></div>
      <div class="row">${f ? fundPicker() : ''}<button type="button" data-do="addStudent">+ Mwanafunzi</button></div><div class="card" id="studentList">${studentRows()}</div>`;
  },
  more() {
    return `<div class="card"><h2>Ripoti</h2><div class="row"><button type="button" data-do="csv">Pakua Excel (CSV)</button><button type="button" data-do="print">Chapisha / PDF</button></div></div>
      <div class="card"><h2>Akaunti</h2><button type="button" data-do="password">Badilisha password</button></div>
      <div class="card"><h2>Historia</h2>${db.log.slice(0, 50).map(l => `<div class="item"><div>${esc(l.action)}<small>${esc(new Date(l.at).toLocaleString('en-GB'))}</small></div></div>`).join('') || '<p>Hakuna bado.</p>'}</div>`;
  }
};

function studentRows() {
  const f = fund();
  const q = query.toLowerCase();
  return db.students
    .filter(s => (s.name + ' ' + s.reg).toLowerCase().includes(q))
    .filter(s => filter === 'all' || (filter === 'M' || filter === 'F' ? s.sex === filter : f && status(s.reg, f).key === filter))
    .sort((a, b) => a.reg.localeCompare(b.reg))
    .map(s => { const t = f && status(s.reg, f); return `<div class="item"><div>${esc(s.name)}<small>${esc(s.reg)}</small></div><div class="right">${t ? `<span class="${t.cls}">${t.label}</span> ` : ''}<button type="button" class="ghost small" data-do="detail" data-id="${esc(s.reg)}">Angalia</button></div></div>`; })
    .join('') || '<p>Hakuna aliyepatikana.</p>';
}

const studentViews = {
  dashboard() {
    const reg = me.student.reg;
    const debt = db.funds.reduce((a, f) => a + status(reg, f).debt, 0);
    return `<div class="stats">${stat('Deni lako', money(debt), debt ? 'red' : 'green')}${stat('Umelipa', money(sum(db.payments)), 'green')}${stat('Mapato ya darasa', money(summary.income))}${stat('Matumizi ya darasa', money(summary.spent))}${stat('Salio la darasa', money(summary.income - summary.spent))}</div>
      <div class="card"><h2>Michango yako</h2>${db.funds.map(f => { const t = status(reg, f); return `<div class="item"><div>${esc(f.name)}<small>${money(f.amount)}${f.due ? ' · mwisho ' + esc(f.due) : ''}</small></div><div class="right ${t.cls}">${t.label}<small>Deni ${money(t.debt)}</small></div></div>`; }).join('') || '<p>Bado hakuna mchango.</p>'}</div>`;
  },
  payments() {
    return `<div class="card"><h2>Malipo yako</h2>${[...db.payments].reverse().map(p => `<div class="item"><div>${esc(db.funds.find(f => f.id === p.fund)?.name)}<small>${esc(p.date)} · ${esc(p.method)}</small></div><b class="green">${money(p.amount)}</b></div>`).join('') || '<p>Bado hakuna malipo.</p>'}</div>`;
  },
  expenses() {
    return `<div class="card"><h2>Matumizi ya darasa</h2>${[...db.expenses].reverse().map(x => `<div class="item"><div>${esc(x.reason)}<small>${esc(x.date)}</small></div><b class="red">${money(x.amount)}</b></div>`).join('') || '<p>Bado hakuna matumizi.</p>'}</div>`;
  },
  more() { return `<div class="card"><h2>Akaunti</h2><button type="button" data-do="password">Badilisha password</button></div>`; }
};

function render() {
  $('#nav').hidden = false; $('#logoutBtn').hidden = false;
  $('#who').textContent = me.admin ? 'Admin' : me.student.name;
  $('[data-tab=students]').hidden = !me.admin;
  $('[data-tab=payments]').textContent = me.admin ? 'Michango' : 'Malipo yangu';
  $('[data-tab=more]').textContent = me.admin ? 'Zaidi' : 'Akaunti';
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('#view').innerHTML = (me.admin ? adminViews : studentViews)[tab]();
}

/* ---------- vitendo ---------- */
function remove(table, id, text) {
  if (!confirm(`Futa ${text}?`)) return;
  $('#modal').close();
  act(sb.from(table).delete().eq('id', id), 'Imefutwa');
}
function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const cell = v => {
  let s = String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};

const handlers = {
  addFund: () => fundForm(),
  editFund: id => fundForm(id),
  delFund: id => {
    if (db.payments.some(p => p.fund === id)) return toast('Mchango huu una malipo. Futa malipo yake kwanza.');
    remove('funds', id, 'mchango ' + db.funds.find(f => f.id === id).name);
  },
  pay: id => { $('#modal').close(); paymentForm(null, id); },
  editPayment: id => paymentForm(id),
  delPayment: id => { const p = db.payments.find(x => x.id === id); remove('payments', id, `malipo ya ${money(p.amount)} ya ${student(p.reg)?.name}`); },
  addExpense: () => expenseForm(),
  editExpense: id => expenseForm(id),
  delExpense: id => { const x = db.expenses.find(e => e.id === id); remove('expenses', id, `matumizi ${money(x.amount)}: ${x.reason}`); },
  addStudent: () => studentForm(),
  editStudent: id => { $('#modal').close(); studentForm(id); },
  delStudent: id => {
    if (db.payments.some(p => p.reg === id)) return alert('Mwanafunzi huyu ana malipo, hawezi kufutwa.');
    if (!confirm(`Futa mwanafunzi ${student(id).name}?`)) return;
    $('#modal').close();
    act(sb.rpc('admin_delete_student', { p_reg: id }), 'Imefutwa');
  },
  approve: id => act(sb.from('students').update({ approved: true }).eq('reg', id), 'Akaunti imeidhinishwa'),
  resetAccount: id => {
    if (!confirm(`Futa akaunti ya ${student(id).name}? Atalazimika kujisajili upya.`)) return;
    $('#modal').close();
    act(sb.rpc('admin_reset_account', { p_reg: id }), 'Akaunti imefutwa');
  },
  password: () => openModal('Badilisha password', passwordFields(), d => {
    if (d.pass !== d.again) { toast('Password hazifanani'); return false; }
    return changePassword(d);
  }),
  detail: id => studentDetail(id),
  async copyDebtors() {
    const f = fund();
    const list = db.students.map(s => ({ s, t: status(s.reg, f) })).filter(x => x.t.debt > 0);
    const text = list.length
      ? `*${f.name}* - Wanaodaiwa (${today()})\n` + list.map((x, i) => `${i + 1}. ${x.s.name} - ${money(x.t.debt)}`).join('\n')
      : `${f.name}: wote wamelipa.`;
    try { await navigator.clipboard.writeText(text); toast('Imenakiliwa. Bandika WhatsApp.'); }
    catch { prompt('Nakili maandishi haya:', text); }
  },
  csv() {
    const rows = [['Reg No', 'Jina', 'Jinsia', ...db.funds.flatMap(f => [f.name + ' (amelipa)', f.name + ' (deni)'])]];
    [...db.students].sort((a, b) => a.reg.localeCompare(b.reg)).forEach(s =>
      rows.push([s.reg, s.name, s.sex, ...db.funds.flatMap(f => { const t = status(s.reg, f); return [t.paid, t.debt]; })]));
    rows.push([], ['MATUMIZI'], ['Tarehe', 'Sababu', 'Kiasi']);
    db.expenses.forEach(x => rows.push([x.date, x.reason, x.amount]));
    rows.push([], ['Zilizokusanywa', sum(db.payments)], ['Matumizi', sum(db.expenses)], ['Salio', sum(db.payments) - sum(db.expenses)]);
    download(`mfuko-${today()}.csv`, '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv');
  },
  print() { tab = 'students'; query = ''; filter = 'all'; render(); window.print(); }
};

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.role) showLogin(b.dataset.role);
  else if (b.dataset.screen === 'register') showRegister();
  else if (b.dataset.screen === 'signout') $('#logoutBtn').click();
  else if (b.dataset.tab) { tab = b.dataset.tab; render(); }
  else if (b.dataset.do) handlers[b.dataset.do](b.dataset.id);
});
document.addEventListener('input', e => {
  if (e.target.id === 'search') { query = e.target.value; $('#studentList').innerHTML = studentRows(); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'filter') { filter = t.value; render(); }
  if (t.id === 'fundPick') { fundId = t.value; render(); }
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'loginForm' && e.target.id !== 'registerForm') return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (!sb) return toast('Weka URL na key za Supabase kwenye config.js');
  if (e.target.id === 'registerForm') {
    if (d.pass !== d.again) return toast('Password hazifanani');
    const { error } = await sb.rpc('register_student', { p_reg: d.user.trim(), p_password: d.pass });
    if (error) return toast(error.message);
    showLogin();
    return toast('Akaunti imetengenezwa. Subiri admin aidhinishe.');
  }
  const email = e.target.dataset.kind === 'student' ? d.user.trim().toLowerCase() + '@mfuko.example' : d.user.trim();
  const { error } = await sb.auth.signInWithPassword({ email, password: d.pass });
  if (error) return toast('Taarifa za kuingia si sahihi, au jaribu tena baadaye');
  tab = 'dashboard';
  start();
});
$('#logoutBtn').onclick = async () => { await sb.auth.signOut(); db = me = null; fundId = query = ''; filter = 'all'; showLogin(); };
$('#themeBtn').onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(KEY + '-theme', next); } catch {}
};
try { document.documentElement.dataset.theme = localStorage.getItem(KEY + '-theme') || 'light'; } catch {}

function start() { load().catch(e => { showLogin(); toast('Imeshindikana kupakia: ' + e.message); }); }
if (sb) start(); else { showLogin(); toast('Bado hujaweka config.js'); }
