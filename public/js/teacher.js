import { api, token, serverNow } from './api.js';
import { playoff, compileProject, TRAINING, NPCS } from './engine.js';
import * as ED from './scratch.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = t => { if (!t) return '–'; const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const mins = ms => Math.round((ms || 0) / 60000);
const CONCEPTS = ['順序', '重複', '如果', '如果否則', '條件組合', '變數', '清單', '自訂積木', '廣播'];
// 積木名稱（版本比較用）
const OPN = {
  mech_forward: '前進', mech_back: '後退', mech_slash: '揮劍', mech_laser: '雷射', mech_shield: '護盾', mech_charge: '充能', mech_say: '說',
  mech_distance: '敵人距離', mech_myHp: '我的生命', mech_enemyHp: '敵人生命', mech_myEnergy: '我的能量', mech_enemyEnergy: '敵人能量', mech_enemyLast: '敵人上回合的動作', mech_myLast: '我上回合的動作', mech_turn: '回合數', mech_round: '第幾局', mech_behind: '背後的空間', mech_orbDistance: '能量球距離',
  mech_inSlash: '劍的範圍', mech_inLaser: '雷射範圍', mech_hasOrb: '有能量球', mech_enemyDid: '敵人上回合…',
  control_if: '如果', control_if_else: '如果否則', control_repeat: '重複幾次', control_repeat_until: '重複直到', control_forever: '重複無限次',
  operator_gt: '>', operator_lt: '<', operator_equals: '=', operator_and: '且', operator_or: '或', operator_not: '不成立', operator_add: '+', operator_subtract: '-', operator_multiply: '×', operator_divide: '÷', operator_random: '隨機', operator_mod: '餘數',
  data_setvariableto: '變數設為', data_changevariableby: '變數改變', procedures_call: '自訂積木',
  mech_myPos: '我的位置', mech_enemyPos: '敵人背後的空間', mech_lastTaken: '上回合受到的傷害', mech_lastDealt: '上回合造成的傷害', mech_myWins: '我贏了幾局', mech_enemyWins: '敵人贏了幾局',
  motion_movesteps: '移動', motion_xposition: 'x 座標', looks_say: '說', looks_sayforsecs: '說…秒', looks_think: '想', looks_thinkforsecs: '想…秒', sensing_timer: '計時器',
  event_broadcast: '廣播', event_broadcastandwait: '廣播並等待', control_stop: '停止',
};
const opName = o => OPN[o] || o.replace(/^[a-z]+_/, '');
let ME = null, OV = null;

/* ---------- 登入與分頁 ---------- */
const TABS = [['students', '學生總覽'], ['detail', '個別歷程'], ['events', '正式淘汰賽'], ['grades', '成績'], ['roster', '學生帳號'], ['admin', '帳號']];
function tab(k) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 't-' + k));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.t === k));
  if (k === 'grades') calcGrades(); if (k === 'events') loadEvents(); if (k === 'admin') loadAdmin(); if (k === 'roster') loadRoster();
}
async function init() {
  try { ME = (await api('me')).user; } catch (e) { ME = null; }
  if (!ME || ME.role === 'student') { $('login').hidden = false; $('nav').innerHTML = ''; return; }
  $('login').hidden = true; $('who').textContent = `${ME.name}（${ME.role === 'admin' ? '系統管理員' : '老師'}）`;
  $('nav').innerHTML = TABS.map(([k, n]) => `<button data-t="${k}">${n}</button>`).join('');
  $('nav').onclick = e => { const b = e.target.closest('button'); if (b) tab(b.dataset.t); };
  await loadStudents(); tab('students');
  resumeHost();
}
$('lgo').onclick = async () => { try { const d = await api('login', { login: $('lid').value.trim(), pw: $('lpw').value }); token.set(d.token); init(); } catch (e) { $('lmsg').textContent = e.message; } };
$('lpw').onkeydown = e => { if (e.key === 'Enter') $('lgo').click(); };
$('out').onclick = async () => { await api('logout', {}).catch(() => {}); token.set(null); location.reload(); };

/* ---------- 學生總覽 ---------- */
let sortK = 'seat', sortD = 1;
async function loadStudents() {
  OV = await api('t/overview');
  $('cls').innerHTML = '<option value="">全部組別</option>' + OV.classes.map(c => `<option>${esc(c)}</option>`).join('');
  renderStudents();
}
$('reload').onclick = loadStudents; $('q').oninput = () => renderStudents(); $('cls').onchange = () => renderStudents();
const conceptsOf = s => s.stats && s.stats.concepts ? CONCEPTS.filter(c => s.stats.concepts[c]) : [];
function renderStudents() {
  const q = $('q').value.trim(), c = $('cls').value;
  let rows = OV.students.filter(s => (!q || s.name.includes(q)) && (!c || s.cls === c));
  const key = { seat: s => s.cls + String(s.seat).padStart(3, '0'), name: s => s.name, train: s => s.cleared.length, ver: s => s.ver, rating: s => s.ready ? s.rating : 0, time: s => s.tel ? s.tel.ms : 0, tests: s => s.tel ? s.tel.tests : 0, con: s => conceptsOf(s).length, seen: s => s.updated_at || 0 }[sortK];
  rows.sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * sortD);
  const all = OV.students;
  $('kpi').innerHTML = [['學生', all.length], ['已上傳機甲', all.filter(s => s.ready).length], ['訓練全破', all.filter(s => s.cleared.length >= TRAINING.length).length], ['今天有動作', all.filter(s => s.updated_at > Date.now() - 864e5).length]].map(([n, v]) => `<div><span class="mute">${n}</span><b>${v}</b></div>`).join('');
  const th = (k, n, cl = '') => `<th data-k="${k}" class="${cl}">${n}${sortK === k ? (sortD > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  $('stbl').innerHTML = `<tr>${th('seat', '組別・帳號')}${th('name', '姓名')}${th('train', '訓練')}${th('con', '用到的概念')}${th('ver', '上傳', 'num')}${th('rating', 'PVP', 'num')}${th('tests', '試跑', 'num')}${th('time', '編輯（分）', 'num')}${th('seen', '最後存檔')}<th></th></tr>` +
    rows.map(s => `<tr><td>${esc(s.cls)}<br><span class="mute mono">${esc(s.login || '')}</span></td><td>${esc(s.name)}</td>
      <td><div class="bar" style="width:90px"><i style="width:${s.cleared.length / TRAINING.length * 100}%"></i></div><span class="mute">${s.cleared.length}/${TRAINING.length}</span></td>
      <td>${conceptsOf(s).map(x => `<span class="tag">${x}</span>`).join('') || '<span class="mute">–</span>'}</td>
      <td class="num">${s.ver ? '第 ' + s.ver + ' 版' : '–'}</td>
      <td class="num">${s.ready ? `${Math.round(s.rating)}<br><span class="mute">${s.wins}/${s.games}</span>` : '–'}</td>
      <td class="num">${s.tel ? s.tel.tests : 0}</td><td class="num">${mins(s.tel && s.tel.ms)}</td>
      <td class="mute">${fmt(s.updated_at)}</td>
      <td><button class="btn sm" data-d="${s.id}">歷程</button></td></tr>`).join('');
}
$('stbl').onclick = e => {
  const h = e.target.closest('th[data-k]'); if (h) { if (sortK === h.dataset.k) sortD = -sortD; else { sortK = h.dataset.k; sortD = 1; } return renderStudents(); }
  const d = e.target.closest('[data-d]'); if (d) openDetail(+d.dataset.d);
};

/* ---------- 個別歷程 ---------- */
function opsDiff(a, b) {
  const A = (a && a.ops) || {}, Bo = (b && b.ops) || {}, out = [];
  new Set([...Object.keys(A), ...Object.keys(Bo)]).forEach(k => { const d = (Bo[k] || 0) - (A[k] || 0); if (d) out.push([k, d]); });
  return out.sort((x, y) => y[1] - x[1]).map(([k, d]) => `<span class="tag ${d > 0 ? 'add' : 'del'}">${d > 0 ? '+' : ''}${d} ${esc(opName(k))}</span>`).join('') || '<span class="mute">積木種類沒變（可能是改了數字或順序）</span>';
}
async function openDetail(id) {
  tab('detail'); $('detail').innerHTML = '<div class="card">載入中…</div>';
  const d = await api('t/student?id=' + id), u = d.user;
  const sum = k => d.tel.reduce((a, t) => a + (t[k] || 0), 0);
  const vs = d.versions.slice().reverse(); // 舊到新
  const cleared = (d.data && d.data.cleared) || [];
  const res = v => { const r = v.result; if (!r || !r.npc) return ''; const n = NPCS[r.npc] ? NPCS[r.npc].name : r.npc; return `<span class="${r.winner === 0 ? 'win' : r.winner === 1 ? 'lose' : ''}">對 ${esc(n)} ${r.winner === 0 ? '勝' : r.winner === 1 ? '敗' : '平'} ${r.wins ? r.wins.join(':') : ''}</span>`; };
  const verHtml = vs.map((v, i) => {
    const prev = vs[i - 1], gap = prev ? Math.round((v.created_at - prev.created_at) / 1000) : null;
    const kind = { test: '試跑', upload: '<b style="color:var(--ok)">上傳</b>', paint: '外觀' }[v.kind] || v.kind;
    return `<details class="ver"><summary><span class="mono mute">#${i + 1}</span><span>${fmt(v.created_at)}</span>${gap != null ? `<span class="mute">（距上一版 ${gap < 120 ? gap + ' 秒' : Math.round(gap / 60) + ' 分'}）</span>` : ''}<span>${kind}</span>${res(v)}<span class="mute">${v.stats ? v.stats.total + ' 塊積木' : ''}</span></summary>
      <div><div style="margin:4px 0">${prev ? '和上一版比：' + opsDiff(prev.stats, v.stats) : '第一版'}</div><div>${v.stats ? CONCEPTS.filter(c => v.stats.concepts && v.stats.concepts[c]).map(c => `<span class="tag">${c}</span>`).join('') : ''}</div><button class="btn sm" data-view="${v.id}">看這一版的積木</button></div></details>`;
  }).reverse().join('');
  $('detail').innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">${esc(u.name)} <span class="mute">${esc(u.cls)}・${esc(u.login || '')}</span></h2><span class="sp"></span>${d.project ? '<button class="btn" id="viewCur">看目前的程式</button>' : ''}</div>
    <div class="kpi" style="margin-top:10px"><div><span class="mute">編輯時間</span><b>${mins(sum('active_ms'))} 分</b></div><div><span class="mute">修改次數</span><b>${sum('edits')}</b></div><div><span class="mute">試跑</span><b>${sum('tests')} 次</b></div><div><span class="mute">上傳</span><b>${sum('uploads')} 次</b></div><div><span class="mute">訓練</span><b>${cleared.length}/${TRAINING.length}</b></div><div><span class="mute">PVP</span><b>${d.loadout && d.loadout.ready ? Math.round(d.loadout.rating) : '–'}</b></div></div>
    <p class="mute" style="margin:8px 0 0">訓練過關：${TRAINING.map((t, i) => `<span class="tag ${cleared.includes(t.npc) ? 'add' : ''}">${i + 1}. ${esc(NPCS[t.npc].name)}</span>`).join('')}</p></div>
    <div class="grid2"><div class="card"><h2>程式版本（${vs.length}）</h2>${verHtml || '<p class="mute">還沒有試跑或上傳</p>'}</div>
    <div><div class="card"><h2>每天的投入</h2><table><tr><th>日期</th><th class="num">編輯（分）</th><th class="num">修改</th><th class="num">試跑</th><th class="num">上傳</th></tr>${d.tel.map(t => `<tr><td>${t.day}</td><td class="num">${mins(t.active_ms)}</td><td class="num">${t.edits}</td><td class="num">${t.tests}</td><td class="num">${t.uploads}</td></tr>`).join('') || '<tr><td colspan="5" class="mute">沒有紀錄</td></tr>'}</table></div>
    <div class="card"><h2>PVP 紀錄</h2><table><tr><th>時間</th><th>對手</th><th>結果</th><th class="num">積分</th></tr>${d.pvp.map(p => { const a = p.a === id, won = a ? p.winner === 0 : p.winner === 1; return `<tr><td>${fmt(p.done_at)}</td><td>${esc(a ? (p.npc ? (NPCS[p.npc] || {}).name + '（電腦）' : p.bn) : p.an)}</td><td class="${p.winner === 2 ? '' : won ? 'win' : 'lose'}">${p.winner === 2 ? '平' : won ? '勝' : '敗'}</td><td class="num">${a ? p.delta : -p.delta}</td></tr>`; }).join('') || '<tr><td colspan="4" class="mute">沒有紀錄</td></tr>'}</table></div></div></div>`;
  $('detail').onclick = async e => {
    const b = e.target.closest('[data-view]');
    if (b) { const r = await api('t/version?id=' + b.dataset.view); return viewProject(r.version.project, `${u.name}・${fmt(r.version.created_at)}`); }
    if (e.target.id === 'viewCur') viewProject(d.project, `${u.name}・目前的程式`);
  };
}
// 在教師後台打開 Scratch 看學生的積木（改了也不會存回去）
async function viewProject(proj, title) {
  $('pv').hidden = false; $('pvT').textContent = title + '（只能看，改了不會存）'; $('pvMsg').textContent = '正在打開 Scratch…';
  try { await ED.mount($('pvSlot')); await ED.loadProject(proj); $('pvMsg').textContent = ''; setTimeout(() => window.dispatchEvent(new Event('resize')), 50); }
  catch (e) { $('pvMsg').textContent = '打不開：' + e.message; }
}
$('pvClose').onclick = () => { $('pv').hidden = true; };

/* ================= 正式淘汰賽：雙敗賽程 ================= */
function buildBracket(players) { // players：依種子排好的 user id
  const N = players.length; let P = 1; while (P < N) P *= 2; if (P < 2) P = 2;
  const R = Math.log2(P), M = {}, rounds = [];
  const order = (n => { let o = [1]; while (o.length < n) { const m = o.length * 2 + 1; o = o.flatMap(x => [x, m - x]); } return o; })(P);
  const add = (k, label, A, B) => { M[k] = { k, label, A, B }; return k; };
  for (let r = 1; r <= R; r++) {
    const key = 'W' + r, cnt = P / 2 ** r, label = r === R ? '勝部決賽' : r === R - 1 ? '勝部準決賽' : `勝部第 ${r} 輪`;
    rounds.push({ key, label });
    for (let j = 1; j <= cnt; j++) add(`${key}-${j}`, cnt > 1 ? `${label} ${j}` : label, r === 1 ? { seed: order[2 * j - 2] } : { w: `W${r - 1}-${2 * j - 1}` }, r === 1 ? { seed: order[2 * j - 1] } : { w: `W${r - 1}-${2 * j}` });
  }
  const LR = 2 * (R - 1);
  for (let r = 1; r <= LR; r++) {
    const key = 'L' + r, label = r === LR ? '敗部決賽' : `敗部第 ${r} 輪`; rounds.push({ key, label });
    if (r === 1) { const cnt = P / 4; for (let j = 1; j <= cnt; j++) add(`L1-${j}`, cnt > 1 ? `${label} ${j}` : label, { l: `W1-${2 * j - 1}` }, { l: `W1-${2 * j}` }); continue; }
    const k = Math.floor(r / 2), cnt = P / 2 ** (k + 1);
    for (let j = 1; j <= cnt; j++) {
      if (r % 2 === 0) add(`L${r}-${j}`, cnt > 1 ? `${label} ${j}` : label, { w: `L${r - 1}-${j}` }, { l: `W${k + 1}-${cnt + 1 - j}` });
      else add(`L${r}-${j}`, cnt > 1 ? `${label} ${j}` : label, { w: `L${r - 1}-${2 * j - 1}` }, { w: `L${r - 1}-${2 * j}` });
    }
  }
  rounds.push({ key: 'G1', label: '總決賽' }, { key: 'G2', label: '總決賽加賽' });
  add('G1-1', '總決賽', { w: `W${R}-1` }, LR ? { w: `L${LR}-1` } : { l: `W${R}-1` });
  add('G2-1', '總決賽加賽', { w: 'G1-1', side: 0 }, { w: 'G1-1', side: 1 });
  return { size: P, rounds, M };
}
const BYE = -1;
function resolve(st, src) { // 回傳 user id、BYE，或 null（還沒決定）
  if (src.seed) return st.players[src.seed - 1] ?? BYE;
  const r = st.res[src.w || src.l]; if (!r) return null;
  if (src.side !== undefined) return src.side === 0 ? r.a : r.b; // 加賽沿用原本的兩邊
  return src.w ? r.win : r.lose;
}
function settle(st) { // 處理輪空、決定哪些對戰可以開打；回傳可以開打的場次
  const ready = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const m of Object.values(st.B.M)) {
      if (st.res[m.k]) continue;
      if (m.k === 'G2-1') { const g = st.res['G1-1']; if (!g) continue; if (g.win === g.a) { st.res[m.k] = { void: 1, a: g.a, b: g.b, win: g.win, lose: g.lose }; changed = true; continue; } }
      const a = resolve(st, m.A), b = resolve(st, m.B);
      if (a === null || b === null) continue;
      if (a === BYE || b === BYE) { st.res[m.k] = { a, b, win: a === BYE ? b : a, lose: BYE, bye: 1 }; changed = true; continue; }
      ready.push({ ...m, a, b });
    }
  }
  return ready;
}
function placements(st) { // 名次：冠軍 1、亞軍 2，其餘依在敗部被淘汰的輪次
  const out = {}, P = st.players;
  const g = st.res['G2-1'] && !st.res['G2-1'].void ? st.res['G2-1'] : st.res['G1-1'];
  if (!g) return null;
  out[g.win] = 1; out[g.lose] = 2;
  const Lk = Object.keys(st.B.M).filter(k => k[0] === 'L').map(k => +k.slice(1).split('-')[0]); const LR = Lk.length ? Math.max(...Lk) : 0;
  let place = 3;
  for (let r = LR; r >= 1; r--) {
    const losers = Object.keys(st.res).filter(k => k.startsWith(`L${r}-`)).map(k => st.res[k].lose).filter(x => x !== BYE && x != null && !out[x]);
    losers.forEach(x => out[x] = place); place += losers.length;
  }
  P.forEach(x => { if (!out[x]) out[x] = place; });
  return out;
}

/* ---------- 時間估算：模擬剩下還要打幾輪（取最壞情況） ---------- */
function estimateWaves(st, sims = 40) {
  let worst = 0;
  for (let k = 0; k < sims; k++) {
    const c = { players: st.players, B: st.B, res: JSON.parse(JSON.stringify(st.res)) }; let w = 0;
    for (;;) { const ready = settle(c); if (!ready.length) break; ready.forEach(m => { const aw = k === 0 ? (m.k === 'G1-1' ? false : true) : Math.random() < 0.5; c.res[m.k] = { a: m.a, b: m.b, win: aw ? m.a : m.b, lose: aw ? m.b : m.a }; }); w++; }
    worst = Math.max(worst, w);
  }
  return worst;
}
const MATCH_MS = 75000; // 一場（含開打倒數）大約 1 分 15 秒，開賽後改用實際平均
function planPrep(st) { // 依剩餘時間分配每輪整備時間（分鐘）
  if (!st.budget) return st.prep;
  const rem = estimateWaves(st); if (!rem) return 0;
  const avg = st.playedMs && st.wave ? st.playedMs / st.wave : MATCH_MS;
  const left = st.budget.end_at - serverNow() - rem * avg;
  return Math.max(0.5, Math.min(20, left / rem / 60000));
}
const hhmm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/* ---------- 賽事列表與主控台 ---------- */
let HOST = null; // { id, name, st }
async function loadEvents() {
  const l = await api('t/events');
  $('evList').innerHTML = l.rows.length ? `<table><tr><th>名稱</th><th>狀態</th><th>建立</th><th></th></tr>${l.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${{ draft: '準備中', running: '進行中', done: '已結束' }[r.status] || r.status}</td><td>${fmt(r.created_at)}</td><td><button class="btn sm" data-open="${r.id}">${r.status === 'done' ? '查看' : '主控台'}</button> ${r.status !== 'running' ? `<button class="btn sm danger" data-del="${r.id}">刪除</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="mute">還沒有賽事。</p>';
  const gs = $('gEv'); const cur = gs.value; gs.innerHTML = '<option value="">（不計入淘汰賽）</option>' + l.rows.filter(r => r.status === 'done').map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join(''); if (cur) gs.value = cur; else if (l.rows.find(r => r.status === 'done')) gs.value = l.rows.find(r => r.status === 'done').id;
}
$('evList').onclick = async e => {
  const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
  if (o) openHost(+o.dataset.open);
  if (d && confirm('確定刪除這個賽事？')) { await api('t/event/delete', { id: +d.dataset.del }); loadEvents(); }
};
$('evNew').onclick = async () => {
  const r = await api('t/ready');
  if (r.rows.length < 2) return alert('至少要有 2 位同學上傳機甲才能開賽（目前 ' + r.rows.length + ' 位）。');
  $('evHost').innerHTML = `<div class="card"><h2>建立新賽事</h2><div class="row"><label>名稱 <input id="enm" value="期末機甲淘汰賽" style="width:220px"></label><label>開賽倒數 <input id="efirst" type="number" min="0" max="30" value="2" style="width:70px"> 分鐘</label></div>
    <div class="row" style="margin-top:8px"><label><input type="radio" name="emode" value="budget" checked> 依課程長度自動分配：整場賽事 <input id="etotal" type="number" min="10" max="600" value="100" style="width:80px"> 分鐘</label><label><input type="radio" name="emode" value="fixed"> 每輪固定整備 <input id="eprep" type="number" min="0" max="30" value="3" style="width:70px"> 分鐘</label></div>
    <div id="eplan" class="mute" style="margin-top:6px"></div>
    <h3>參賽名單（${r.rows.length} 位已上傳機甲，依 PVP 積分排種子）</h3><div class="row"><button class="btn sm ghost" id="eall">全選</button><button class="btn sm ghost" id="enone">全不選</button></div>
    <div style="columns:3 220px;margin:8px 0">${r.rows.map((x, i) => `<label style="display:block"><input type="checkbox" class="ep" value="${x.id}" data-n="${esc(r.rows.filter(y => y.name === x.name).length > 1 ? x.name + '（' + x.cls + '）' : x.name)}" checked> ${i + 1}. ${esc(x.name)} <span class="mute">${esc(x.cls)}・${Math.round(x.rating)}</span></label>`).join('')}</div>
    <button class="btn hot" id="ecreate">建立並開始倒數</button></div>`;
  const plan = () => {
    const ids = [...document.querySelectorAll('.ep:checked')].map(c => +c.value); if (ids.length < 2) { $('eplan').textContent = '至少選 2 位'; return; }
    const st = { players: ids, B: buildBracket(ids), res: {} }, w = estimateWaves(st), first = +$('efirst').value || 0;
    const budget = document.querySelector('[name=emode]:checked').value === 'budget';
    if (budget) { const tot = +$('etotal').value || 100, prep = (tot - first - w * MATCH_MS / 60000) / w;
      $('eplan').innerHTML = `預計最多 ${w} 輪（每輪的比賽同時進行，一場約 1.3 分鐘）。${prep < 0.5 ? `<b style="color:var(--red)">時間不夠：至少需要約 ${Math.ceil(first + w * (MATCH_MS / 60000 + 0.5))} 分鐘。</b>` : `每輪整備約 <b>${prep.toFixed(1)} 分鐘</b>，預計 <b>${hhmm(serverNow() + (+$('etotal').value || 100) * 60000)}</b> 結束。`}每打完一輪會依實際剩餘時間重新分配。`; }
    else { const prep = +$('eprep').value || 0; $('eplan').innerHTML = `預計最多 ${w} 輪，大約 <b>${Math.ceil(first + w * (MATCH_MS / 60000 + prep))} 分鐘</b>，約 ${hhmm(serverNow() + (first + w * (MATCH_MS / 60000 + prep)) * 60000)} 結束。`; }
  };
  $('evHost').oninput = plan; $('evHost').onchange = plan; plan();
  $('eall').onclick = () => document.querySelectorAll('.ep').forEach(c => c.checked = true);
  $('enone').onclick = () => document.querySelectorAll('.ep').forEach(c => c.checked = false);
  $('ecreate').onclick = async () => {
    const pick = [...document.querySelectorAll('.ep:checked')]; if (pick.length < 2) return alert('至少選 2 位');
    const players = pick.map(c => +c.value), names = Object.fromEntries(pick.map(c => [c.value, c.dataset.n]));
    const B = buildBracket(players), prep = Math.max(0, +$('eprep').value || 0), first = Math.max(0, +$('efirst').value || 0);
    const budget = document.querySelector('[name=emode]:checked').value === 'budget' ? { end_at: serverNow() + Math.max(10, +$('etotal').value || 100) * 60000 } : null;
    const st = { players, names, B, res: {}, wave: 0, prep, budget, playedMs: 0, rounds: B.rounds, next_at: serverNow() + first * 60000, next_label: '第 1 輪', out: [] };
    const { id } = await api('t/event', { name: $('enm').value || '淘汰賽', data: pub(st) });
    HOST = { id, name: $('enm').value || '淘汰賽', st, status: 'running' };
    await saveHost(); await pushMatches(Object.values(B.M).map(m => ({ mkey: m.k, label: m.label }))); settleAndPush();
    loadEvents(); hostLoop();
  };
};
const pub = st => ({ players: st.players, names: st.names, rounds: st.rounds, next_at: st.next_at, next_label: st.next_label, out: st.out, champion: st.champion || null, phase_text: st.phase_text || '', placements: st.placements || null, host: st });
async function saveHost() { await api('t/event', { id: HOST.id, name: HOST.name, status: HOST.status, data: pub(HOST.st) }); }
async function pushMatches(rows) { for (let i = 0; i < rows.length; i += 4) await api('t/matches', { event: HOST.id, rows: rows.slice(i, i + 4) }); }
async function settleAndPush() { // 輪空直接晉級，並把已決定的對手寫上賽程
  const st = HOST.st; settle(st);
  const rows = Object.values(st.B.M).map(m => { const r = st.res[m.k]; const a = r ? r.a : resolve(st, m.A), b = r ? r.b : resolve(st, m.B); return { mkey: m.k, label: m.label, a: a > 0 ? a : null, b: b > 0 ? b : null, winner: r && (r.bye || r.void) ? (r.win === r.a ? 0 : 1) : undefined }; })
    .filter(x => x.a || x.b);
  await pushMatches(rows);
}
async function openHost(id) {
  const d = await api('event?id=' + id);
  if (!d.event.data.host) return alert('這個賽事資料不完整');
  HOST = { id, name: d.event.name, st: d.event.data.host, status: d.event.status, matches: d.matches };
  renderHost(); if (HOST.status === 'running') hostLoop();
}
async function resumeHost() { try { const l = await api('t/events'); const r = l.rows.find(x => x.status === 'running'); if (r) { await openHost(r.id); } } catch (e) {} }

let looping = false;
async function hostLoop() {
  if (looping) return; looping = true;
  while (HOST && HOST.status === 'running') {
    try {
      const st = HOST.st, t = serverNow();
      if (st.busyUntil && t < st.busyUntil) { /* 這一輪還在直播 */ }
      else if (st.busyUntil) { st.busyUntil = 0; const ready = settle(st); if (!ready.length) await finishEvent(); else { st.cur_prep = planPrep(st); st.next_at = serverNow() + st.cur_prep * 60000; st.next_label = `第 ${st.wave + 1} 輪`; st.phase_text = ''; await saveHost(); } }
      else if (st.next_at && t >= st.next_at) await playWave();
    } catch (e) { console.error(e); $('hmsg') && ($('hmsg').textContent = '錯誤：' + e.message + '（會自動重試）'); }
    renderHost();
    await new Promise(r => setTimeout(r, 1000));
  }
  looping = false; renderHost();
}
async function playWave() {
  const st = HOST.st, ready = settle(st);
  if (!ready.length) return finishEvent();
  st.phase_text = `第 ${st.wave + 1} 輪：鎖定程式、計算對戰中…`; st.next_at = null; await saveHost(); renderHost();
  const ids = [...new Set(ready.flatMap(m => [m.a, m.b]))];
  const sp = await api('t/specs', { ids });
  const spec = {}, meta = {}, FULL = { sensor: 1, weapon: 1, armor: 1, core: 1, energy: 1, thrust: 1 };
  ids.forEach(id => {
    const r = sp.rows.find(x => x.user_id === id) || {};
    spec[id] = r.ir ? { ir: r.ir } : { npc: 't1' }; // 沒有上傳機甲：用訓練機代打
    meta[id] = { name: (r.look && r.look.name) ? `${r.look.name}・${st.names[id]}` : st.names[id], palette: r.look || 'hero', ranks: FULL };
  });
  const start = serverNow() + 10000; let end = start; const rows = [];
  for (const m of ready) {
    const seed = 1 + Math.floor(Math.random() * 99999);
    const res = playoff(spec[m.a], spec[m.b], seed);
    const dur = res.rounds.reduce((a, r) => a + (r.turns.length + 2) * 1000, 0) + 1500;
    const win = res.winner === 0 ? m.a : m.b, lose = res.winner === 0 ? m.b : m.a;
    st.res[m.k] = { a: m.a, b: m.b, win, lose, wins: res.wins };
    rows.push({ mkey: m.k, label: m.label, a: m.a, b: m.b, winner: res.winner, wave: st.wave + 1, start_at: start, dur, result: { res, a: meta[m.a], b: meta[m.b].palette === 'hero' ? { ...meta[m.b], palette: 'crimson' } : meta[m.b] } });
    end = Math.max(end, start + dur);
    const losses = Object.values(st.res).filter(r => !r.bye && !r.void && r.lose === lose).length;
    if (losses >= 2 && !st.out.includes(lose)) st.out.push(lose);
  }
  await pushMatches(rows);
  st.playedMs = (st.playedMs || 0) + (end - serverNow() + 1000);
  st.wave++; st.busyUntil = end; st.phase_text = `第 ${st.wave} 輪直播中（${ready.length} 場）`; st.next_label = '';
  await saveHost(); await settleAndPush();
}
async function finishEvent() {
  const st = HOST.st; st.placements = placements(st);
  const g = st.res['G2-1'] && !st.res['G2-1'].void ? st.res['G2-1'] : st.res['G1-1'];
  st.champion = g ? g.win : null; st.phase_text = '賽事結束'; st.next_at = null; HOST.status = 'done';
  await saveHost(); loadEvents();
}
function renderHost() {
  if (!HOST) return; const st = HOST.st, t = serverNow();
  const live = Object.entries(st.res).filter(([k, r]) => !r.bye && !r.void);
  const mt = HOST.matchesStart || {};
  const lane = pre => st.rounds.filter(r => r.key[0] === pre).map(r => {
    const ms = Object.values(st.B.M).filter(m => m.k.split('-')[0] === r.key);
    if (!ms.length) return '';
    return `<div class="rcol"><small>${esc(r.label)}</small>${ms.map(m => { const x = st.res[m.k], a = x ? x.a : resolve(st, m.A), b = x ? x.b : resolve(st, m.B); const nm = v => v == null ? '待定' : v === BYE ? '輪空' : esc(st.names[v]); return `<div class="match ${x ? 'done' : ''}"><div class="${x && x.win === a ? 'w' : ''}">${nm(a)}</div><div class="${x && x.win === b ? 'w' : ''}">${nm(b)}</div><div class="mute" style="font-size:11px">${esc(m.label)}${x && x.void ? '（不需要）' : x && x.bye ? '（輪空）' : ''}${x && !x.bye && !x.void ? ` <a href="/?watch=${HOST.id}:${m.k}" target="_blank" style="color:var(--cy)">觀看</a>` : ''}</div></div>`; }).join('')}</div>`;
  }).join('');
  const cd = st.next_at ? Math.max(0, Math.ceil((st.next_at - t) / 1000)) : null;
  const live2 = st.busyUntil && t < st.busyUntil;
  const remW = HOST.status === 'running' ? estimateWaves(st, 12) : 0;
  $('evHost').oninput = null; $('evHost').onchange = null;
  $('evHost').innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">${esc(HOST.name)}</h2><span class="mute">${HOST.st.players.length} 位參賽・已完成 ${st.wave} 輪${remW ? `・最多還有 ${remW} 輪` : ''}${st.budget ? `・預計 ${hhmm(st.budget.end_at)} 結束` : ''}${st.cur_prep ? `・本輪整備 ${st.cur_prep.toFixed(1)} 分鐘` : ''}</span><span class="sp"></span>
    ${HOST.status === 'running' ? `<button class="btn ghost" id="hminus">整備 −1 分鐘</button><button class="btn" id="hplus">整備 +1 分鐘</button>${st.budget ? '<button class="btn ghost" id="hend">調整結束時間</button>' : ''}<button class="btn hot" id="hgo" ${st.next_at ? '' : 'disabled'}>立即開打</button><button class="btn danger" id="hstop">中止賽事</button>` : ''}</div>
    <p style="font-size:18px;margin:10px 0">${HOST.status === 'done' ? `賽事結束，冠軍：<b style="color:var(--or)">${esc(st.names[st.champion] || '')}</b>` : live2 ? `<b style="color:var(--red)">● ${esc(st.phase_text)}</b>，${Math.ceil((st.busyUntil - t) / 1000)} 秒後結束` : cd != null ? `${esc(st.next_label)}：<b style="color:var(--or)">${Math.floor(cd / 60)}:${String(cd % 60).padStart(2, '0')}</b> 後鎖定程式並開打（學生現在可以修改機甲）` : esc(st.phase_text || '')}</p>
    <div class="msg" id="hmsg"></div>
    ${HOST.status === 'done' && st.placements ? `<p><a class="btn hot" href="/?award=${HOST.id}" target="_blank" style="text-decoration:none;display:inline-block">頒獎典禮（新分頁播放，可以投影）</a></p>` : ''}
    ${HOST.status === 'done' && st.placements ? `<h3>名次</h3><ol>${Object.entries(st.placements).sort((a, b) => a[1] - b[1]).slice(0, 8).map(([id, p]) => `<li value="${p}">${esc(st.names[id])}</li>`).join('')}</ol>` : ''}
    <h3>勝部</h3><div class="lanes">${lane('W')}</div><h3>敗部</h3><div class="lanes">${lane('L')}</div><h3>決賽</h3><div class="lanes">${lane('G')}</div>
    <p class="mute">「觀看」會在新分頁打開 3D 直播房間（同一時間的每一場都可以分別開）。</p></div>`;
  if ($('hplus')) $('hplus').onclick = async () => { if (st.next_at) { st.next_at += 60000; await saveHost(); renderHost(); } };
  if ($('hminus')) $('hminus').onclick = async () => { if (st.next_at) { st.next_at = Math.max(serverNow(), st.next_at - 60000); await saveHost(); renderHost(); } };
  if ($('hend')) $('hend').onclick = async () => { const v = prompt('賽事要在幾點幾分結束？（例如 15:40）', hhmm(st.budget.end_at)); const m = v && v.match(/^(\d{1,2})[:：](\d{2})$/); if (!m) return; const d = new Date(serverNow()); d.setHours(+m[1], +m[2], 0, 0); st.budget.end_at = d.getTime(); if (st.next_at) { st.cur_prep = planPrep(st); st.next_at = serverNow() + st.cur_prep * 60000; } await saveHost(); renderHost(); };
  if ($('hgo')) $('hgo').onclick = async () => { st.next_at = serverNow(); await saveHost(); };
  if ($('hstop')) $('hstop').onclick = async () => { if (!confirm('中止後無法繼續，確定？')) return; HOST.status = 'done'; st.phase_text = '賽事已中止'; st.next_at = null; await saveHost(); loadEvents(); };
}


/* ================= 成績 ================= */
const W0 = { train: 30, proc: 30, pvp: 15, cup: 15, cre: 10 }, WN = { train: '訓練', proc: '歷程', pvp: 'PVP', cup: '淘汰賽', cre: '創意' };
let SET = null, GRADES = [];
async function calcGrades() {
  if (!OV) await loadStudents();
  if (!SET) SET = await api('t/settings');
  { const sel = $('gCls'), cur = sel.value; sel.innerHTML = '<option value="">全部組別</option>' + OV.classes.map(c => `<option>${esc(c)}</option>`).join(''); sel.value = cur; }
  await loadEvents();
  const W = Object.assign({}, W0, SET.g_weights || {}), ADJ = SET.g_adjust || {};
  $('wts').innerHTML = Object.keys(W0).map(k => `<label>${WN[k]} <input type="number" min="0" max="100" value="${W[k]}" data-w="${k}" style="width:64px">%</label>`).join('') + `<span class="mute" id="wsum"></span><button class="btn sm" id="wsave">儲存配比</button>`;
  const sumW = () => Object.keys(W0).reduce((a, k) => a + (+document.querySelector(`[data-w="${k}"]`).value || 0), 0);
  $('wsum').textContent = `合計 ${sumW()}%`; $('wts').oninput = () => $('wsum').textContent = `合計 ${sumW()}%`;
  $('wsave').onclick = async () => { const w = Object.fromEntries(Object.keys(W0).map(k => [k, +document.querySelector(`[data-w="${k}"]`).value || 0])); await api('t/settings', { key: 'g_weights', value: w }); SET.g_weights = w; calcGrades(); };
  let place = null, nPl = 0;
  if ($('gEv').value) { const d = await api('event?id=' + $('gEv').value); place = d.event.data.placements; nPl = d.event.data.players ? d.event.data.players.length : 0; }
  const c = $('gCls').value;
  const ready = OV.students.filter(s => s.ready).map(s => s.rating).sort((a, b) => a - b);
  GRADES = OV.students.filter(s => !c || s.cls === c).map(s => {
    const con = conceptsOf(s), tel = s.tel || {};
    const train = s.cleared.length / TRAINING.length * 100;
    const proc = 40 * Math.min(1, (tel.tests || 0) / 30) + 30 * Math.min(1, mins(tel.ms) / 120) + 30 * con.length / CONCEPTS.length;
    let pvp = 0; if (s.ready) { const pct = ready.length > 1 ? ready.filter(r => r < s.rating).length / (ready.length - 1) : 1; pvp = 50 * Math.min(1, s.games / 15) + 50 * pct; }
    let cup = 0, pl = null; if (place && place[s.id]) { pl = place[s.id]; cup = nPl > 1 ? 100 - 40 * (pl - 1) / (nPl - 1) : 100; }
    const cre = (s.look ? 50 : 0) + 50 * Math.min(1, ['變數', '清單', '自訂積木', '廣播'].filter(x => con.includes(x)).length / 2);
    const parts = { train, proc, pvp, cup, cre };
    const adj = ADJ[s.id] ? +ADJ[s.id].v || 0 : 0;
    const total = Object.keys(W0).reduce((a, k) => a + parts[k] * W[k] / 100, 0) + adj;
    return { s, parts, pl, adj, con, note: ADJ[s.id] ? ADJ[s.id].note || '' : '', total: Math.max(0, Math.min(100, total)) };
  });
  $('gtbl').innerHTML = `<tr><th>組別・帳號</th><th>姓名</th>${Object.keys(W0).map(k => `<th class="num">${WN[k]}</th>`).join('')}<th class="num">淘汰賽名次</th><th>老師調整</th><th class="num">總分</th></tr>` +
    GRADES.map(g => `<tr><td>${esc(g.s.cls)}・<span class="mono">${esc(g.s.login || '')}</span></td><td>${esc(g.s.name)}</td>${Object.keys(W0).map(k => `<td class="num">${Math.round(g.parts[k])}</td>`).join('')}<td class="num">${g.pl || '–'}</td>
      <td><input type="number" step="1" value="${g.adj || ''}" data-adj="${g.s.id}" style="width:60px" placeholder="±"> <input value="${esc(g.note)}" data-note="${g.s.id}" style="width:140px" placeholder="原因"></td><td class="num"><b>${g.total.toFixed(1)}</b></td></tr>`).join('');
}
$('gCalc').onclick = calcGrades; $('gEv').onchange = calcGrades; $('gCls').onchange = calcGrades;
$('gtbl').onchange = async e => {
  const id = e.target.dataset.adj || e.target.dataset.note; if (!id) return;
  const adj = Object.assign({}, SET.g_adjust || {});
  adj[id] = { v: +document.querySelector(`[data-adj="${id}"]`).value || 0, note: document.querySelector(`[data-note="${id}"]`).value };
  try { await api('t/settings', { key: 'g_adjust', value: adj }); SET.g_adjust = adj; $('gmsg').className = 'msg ok'; $('gmsg').textContent = '已儲存調整'; calcGrades(); } catch (er) { $('gmsg').className = 'msg bad'; $('gmsg').textContent = er.message; }
};
$('gCsv').onclick = () => {
  const W = Object.assign({}, W0, (SET && SET.g_weights) || {});
  const head = ['組別', '帳號', '姓名', ...Object.keys(W0).map(k => `${WN[k]}（${W[k]}%）`), '淘汰賽名次', '老師調整', '調整原因', '總分', '訓練過關', '用到的概念', '試跑次數', '編輯分鐘', 'PVP 積分', 'PVP 場數'];
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head.map(q).join(',')].concat(GRADES.map(g => [g.s.cls, g.s.login, g.s.name, ...Object.keys(W0).map(k => Math.round(g.parts[k])), g.pl || '', g.adj || '', g.note, g.total.toFixed(1), g.s.cleared.length, g.con.join('、'), g.s.tel ? g.s.tel.tests : 0, mins(g.s.tel && g.s.tel.ms), g.s.ready ? Math.round(g.s.rating) : '', g.s.games].map(q).join(',')));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' })); a.download = `Scratch機甲研究所_成績_${new Date().toISOString().slice(0, 10)}.csv`; a.click();
};

/* ================= 學生帳號（老師開帳號、密碼給學生） ================= */
const PWC = 'abcdefghjkmnpqrstuvwxyz23456789';
const genPw = () => { const a = new Uint8Array(6); crypto.getRandomValues(a); return [...a].map(x => PWC[x % PWC.length]).join(''); };
let ACC = null, NEWACC = [];
async function loadRoster() {
  ACC = await api('t/accounts');
  $('aclsList').innerHTML = ACC.groups.map(g => `<option value="${esc(g)}">`).join('');
  const cur = $('agrp').value;
  $('agrp').innerHTML = '<option value="">全部組別</option>' + ACC.groups.map(g => `<option>${esc(g)}</option>`).join(''); $('agrp').value = ACC.groups.includes(cur) ? cur : '';
  drawAcc();
}
function drawAcc() {
  const g = $('agrp').value, rows = ACC.rows.filter(r => !g || r.cls === g);
  $('alist').innerHTML = rows.length ? `<table><tr><th>組別</th><th>帳號</th><th>姓名</th><th>狀態</th><th></th></tr>${rows.map(r => `<tr class="${r.active ? '' : 'mute'}"><td>${esc(r.cls)}</td><td class="mono">${esc(r.login)}</td><td>${esc(r.name)} <button class="btn sm ghost" data-ren="${r.id}">改名</button></td><td>${r.active ? '使用中' : '停用'}</td><td><button class="btn sm ghost" data-rpw="${r.id}">重設密碼</button> <button class="btn sm ghost" data-act="${r.id}" data-v="${r.active ? 0 : 1}">${r.active ? '停用' : '啟用'}</button></td></tr>`).join('')}</table>${g ? `<div class="row" style="margin-top:8px"><span class="sp"></span><button class="btn sm danger" data-rmg="${esc(g)}">停用整個組別</button></div>` : ''}`
    : '<p class="mute">還沒有學生帳號。</p>';
}
$('agrp').onchange = drawAcc;
$('alist').onclick = async e => {
  const t = e.target.closest('button'); if (!t || t.dataset.ok || t.dataset.no) return;
  try {
    if (t.dataset.rpw || t.dataset.ren) { // 在表格裡直接輸入（不用瀏覽器的小彈出框）
      const r = ACC.rows.find(x => x.id === +(t.dataset.rpw || t.dataset.ren)), pwMode = !!t.dataset.rpw, td = t.closest('td');
      td.innerHTML = `<input class="mono" value="${esc(pwMode ? genPw() : r.name)}" style="width:130px" ${pwMode ? 'autocomplete="off" spellcheck="false" lang="en"' : ''}> <button class="btn sm hot" data-ok="1">確定</button> <button class="btn sm ghost" data-no="1">取消</button><div class="msg bad" style="margin:4px 0 0"></div>`;
      const inp = td.querySelector('input'); inp.focus(); inp.select();
      const go = async () => {
        const v = inp.value.trim(), m = td.querySelector('.msg');
        if (pwMode && !/^[\x21-\x7e]{4,30}$/.test(v.normalize('NFKC'))) { m.textContent = '密碼請用 4～30 個英文字母或數字（請切成英文輸入）'; return; }
        try {
          if (pwMode) { await api('t/accounts/op', { id: r.id, op: 'reset', pw: v }); NEWACC = [{ login: r.login, name: r.name, pw: v.normalize('NFKC').toLowerCase(), cls: r.cls }]; showNew(`已重設 ${r.name} 的密碼：`); $('anew').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
          else await api('t/accounts/op', { id: r.id, op: 'rename', name: v });
          await loadRoster(); loadStudents();
        } catch (er) { m.textContent = er.message; }
      };
      td.querySelector('[data-ok]').onclick = e2 => { e2.stopPropagation(); go(); };
      td.querySelector('[data-no]').onclick = e2 => { e2.stopPropagation(); drawAcc(); };
      inp.onkeydown = e2 => { if (e2.key === 'Enter') go(); if (e2.key === 'Escape') drawAcc(); };
      return;
    }
    if (t.dataset.act) { await api('t/accounts/op', { id: +t.dataset.act, op: 'active', active: +t.dataset.v }); await loadRoster(); loadStudents(); }
    if (t.dataset.rmg && confirm(`確定停用「${t.dataset.rmg}」全部的學生帳號？（作品和紀錄會保留）`)) { await api('t/group/remove', { cls: t.dataset.rmg }); await loadRoster(); loadStudents(); }
  } catch (er) { alert(er.message); }
};
$('agen').onclick = () => {
  const pre = $('apre').value.trim().toLowerCase(), a = +$('afrom').value || 1, b = Math.min(a + 199, +$('ato').value || a), w = String(b).length < 2 ? 2 : String(b).length;
  const lines = []; for (let i = a; i <= b; i++) lines.push(`${pre}${String(i).padStart(w, '0')}`);
  $('atxt').value = ($('atxt').value.trim() ? $('atxt').value.trim() + '\n' : '') + lines.join('\n');
};
$('ago').onclick = async () => {
  const cls = $('acls').value.trim(); if (!cls) { $('amsg').className = 'msg bad'; $('amsg').textContent = '請填組別'; return; }
  const rows = $('atxt').value.split('\n').map(l => l.trim().split(/[\s,，\t]+/).filter(Boolean)).filter(p => p.length).map(p => ({ login: p[0], name: p[1] || p[0], pw: (p[2] || genPw()).normalize('NFKC').toLowerCase(), cls }));
  if (!rows.length) { $('amsg').className = 'msg bad'; $('amsg').textContent = '還沒有要建立的帳號'; return; }
  $('ago').disabled = true;
  try { const r = await api('t/accounts/create', { cls, rows }); NEWACC = rows; showNew(`已建立 ${r.n} 個帳號。密碼只會顯示這一次，請先列印或下載：`); $('atxt').value = ''; await loadRoster(); loadStudents(); }
  catch (e) { $('amsg').className = 'msg bad'; $('amsg').textContent = e.message; }
  $('ago').disabled = false;
};
function showNew(title) {
  $('amsg').className = 'msg ok'; $('amsg').textContent = '';
  $('anew').innerHTML = `<p class="ok">${esc(title)}</p><table><tr><th>組別</th><th>帳號</th><th>姓名</th><th>密碼</th></tr>${NEWACC.map(r => `<tr><td>${esc(r.cls)}</td><td class="mono">${esc(r.login)}</td><td>${esc(r.name)}</td><td class="mono">${esc(r.pw)}</td></tr>`).join('')}</table><div class="row" style="margin-top:8px"><button class="btn" id="aprint">列印帳號卡</button><button class="btn ghost" id="acsv">下載 CSV</button></div>`;
  $('aprint').onclick = () => {
    const w = open('', '_blank'); if (!w) return alert('瀏覽器擋住了新視窗，請允許彈出視窗');
    w.document.write(`<!DOCTYPE html><meta charset="utf-8"><title>帳號卡</title><style>body{font-family:"Noto Sans TC",sans-serif;margin:10mm}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}.c{border:1px dashed #888;padding:5mm;break-inside:avoid}.c h3{margin:0 0 3mm;font-size:13pt}.c p{margin:1.5mm 0;font-size:12pt}.c b{font-family:monospace;font-size:14pt;letter-spacing:.05em}.c small{color:#666}</style><div class="g">${NEWACC.map(r => `<div class="c"><h3>Scratch 機甲研究所</h3><p>${esc(r.name)}</p><p>帳號：<b>${esc(r.login)}</b></p><p>密碼：<b>${esc(r.pw)}</b></p><small>${esc(location.origin)}</small></div>`).join('')}</div><script>print()<\/script>`);
    w.document.close();
  };
  $('acsv').onclick = () => {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + [['組別', '帳號', '姓名', '密碼'].map(q).join(',')].concat(NEWACC.map(r => [r.cls, r.login, r.name, r.pw].map(q).join(','))).join('\r\n')], { type: 'text/csv' }));
    a.download = '學生帳號.csv'; a.click();
  };
}

/* ================= 帳號 ================= */
async function loadAdmin() {
  $('adm').hidden = ME.role !== 'admin';
  if (ME.role !== 'admin') return;
  const r = await api('a/teachers');
  const opts = sel => `<option value="">（管理員）</option>` + r.teachers.map(t => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
  $('ttbl').innerHTML = `<tr><th>帳號</th><th>姓名</th><th>狀態</th><th></th></tr>` + r.teachers.map(t => `<tr><td class="mono">${esc(t.login)}</td><td>${esc(t.name)}</td><td>${t.active ? '使用中' : '<span class="mute">停用</span>'}</td><td><button class="btn sm ghost" data-reset="${t.id}">重設密碼</button> <button class="btn sm ghost" data-act="${t.id}" data-v="${t.active ? 0 : 1}">${t.active ? '停用' : '啟用'}</button></td></tr>`).join('');
  $('ctbl').innerHTML = `<tr><th>組別</th><th>負責老師</th></tr>` + r.classes.map(c => `<tr><td>${esc(c.cls)}</td><td><select data-own="${esc(c.cls)}">${opts(c.owner_id)}</select></td></tr>`).join('');
}
const amsg = (t, ok) => { $('nmsg').className = 'msg ' + (ok ? 'ok' : 'bad'); $('nmsg').textContent = t; };
$('ttbl').onclick = async e => {
  const r = e.target.closest('[data-reset]'), a = e.target.closest('[data-act]');
  try {
    if (r) { const pw = prompt('新密碼（至少 6 個字）'); if (!pw) return; await api('a/teacher', { op: 'reset', id: +r.dataset.reset, pw }); amsg('密碼已重設', true); }
    if (a) { await api('a/teacher', { op: 'active', id: +a.dataset.act, active: +a.dataset.v }); loadAdmin(); }
  } catch (er) { amsg(er.message); }
};
$('ctbl').onchange = async e => { const s = e.target.closest('[data-own]'); if (!s) return; try { await api('a/teacher', { op: 'assign', cls: s.dataset.own, id: s.value ? +s.value : null }); amsg('已更新負責老師', true); } catch (er) { amsg(er.message); } };
$('nadd').onclick = async () => {
  try { await api('a/teacher', { op: 'add', login: $('nlogin').value.trim(), name: $('nname').value.trim(), pw: $('npw').value }); amsg('已建立老師帳號', true); ['nlogin', 'nname', 'npw'].forEach(k => $(k).value = ''); loadAdmin(); }
  catch (e) { amsg(e.message); }
};
$('pwgo').onclick = async () => { try { await api('pw', { old: $('pwold').value, pw: $('pwnew').value }); $('pwmsg').className = 'msg ok'; $('pwmsg').textContent = '密碼已更新'; $('pwold').value = $('pwnew').value = ''; } catch (e) { $('pwmsg').className = 'msg bad'; $('pwmsg').textContent = e.message; } };
init();
