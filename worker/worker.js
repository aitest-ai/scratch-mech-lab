// Scratch 機甲研究所：後端 API（Cloudflare Worker + D1）
// 網頁本身放在 Vercel，/api/* 轉到這裡。
import { battle, cleanIR } from '../public/js/engine.js';
const now = () => Date.now();
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (msg, s = 400) => json({ error: msg }, s);
const int = v => (v == null || v === '' || !Number.isFinite(+v)) ? null : Math.floor(+v);
const tok = (n = 24) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(x => x.toString(16).padStart(2, '0')).join(''); };
async function hash(pw, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 10000 }, k, 256);
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
// 電腦機甲的積分（PVP 找不到同學時配對）
const NPC_RATING = { t1: 800, rush: 950, shield: 1000, reader: 1050, sniper: 1150, gale: 1200, brute: 1100 };
const elo = (ra, rb, s) => 24 * (s - 1 / (1 + Math.pow(10, (rb - ra) / 400)));
const pub = u => ({ id: u.id, role: u.role, name: u.name, cls: u.cls, seat: u.seat, login: u.login });
const day = () => new Date(now() + 8 * 3600e3).toISOString().slice(0, 10);
const MAXPROJ = 400000;
// 學生密碼：全形轉半形、去掉前後空白、不分大小寫（避免中文輸入法、大寫鎖定造成打不進去）
const stuPw = pw => String(pw ?? '').normalize('NFKC').trim().toLowerCase();
const PW_OK = /^[\x21-\x7e]{4,30}$/;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return fail('not found', 404);
    try { return await api(req, env, url, url.pathname.slice(5)); }
    catch (e) { console.error(e); return fail('伺服器出錯：' + (e && e.message || e), 500); }
  },
};

async function api(req, env, url, p) {
  const db = env.DB, q = k => url.searchParams.get(k);
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();

  /* ---------- 不用登入 ---------- */
  if (p === 'login') {
    // 學生、老師、管理員都用 帳號＋密碼 登入；學生帳號由老師開
    const login = String(body.login || '').normalize('NFKC').trim().toLowerCase();
    let u = await first('SELECT * FROM users WHERE login=?', login);
    if (!u && login === 'admin' && env.ADMIN_PASSWORD && body.pw === env.ADMIN_PASSWORD) {
      const salt = tok(8);
      await run("INSERT INTO users (role, login, name, pw_hash, salt, created_at) VALUES ('admin','admin','系統管理員',?,?,?)", await hash(body.pw, salt), salt, now());
      u = await first("SELECT * FROM users WHERE login='admin'");
    }
    const raw = String(body.pw || '');
    const tries = u && u.role === 'student' ? [stuPw(raw), raw, raw.normalize('NFKC').trim()] : [raw];
    let ok = false; if (u && u.active && u.pw_hash) for (const t of tries) if (u.pw_hash === await hash(t, u.salt)) { ok = true; break; }
    if (!ok) return fail(u && !u.active ? '這個帳號已經停用，請找老師' : '帳號或密碼不對', 401);
    const t = tok();
    await run('INSERT INTO sessions (token, user_id, created_at, last_at) VALUES (?,?,?,?)', t, u.id, now(), now());
    return json({ token: t, user: pub(u), now: now() });
  }

  /* ---------- 登入後 ---------- */
  const auth = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const ses = auth && await first('SELECT * FROM sessions WHERE token=?', auth);
  if (!ses) return fail('請重新登入', 401);
  const me = await first('SELECT * FROM users WHERE id=? AND active=1', ses.user_id);
  if (!me) return fail('請重新登入', 401);
  if (now() - ses.last_at > 600e3) await run('UPDATE sessions SET last_at=? WHERE token=?', now(), auth);
  const staff = me.role === 'teacher' || me.role === 'admin';

  if (p === 'me') return json({ user: pub(me), now: now() });
  if (p === 'logout') { await run('DELETE FROM sessions WHERE token=?', auth); return json({ ok: true }); }
  if (p === 'pw') {
    if (me.role === 'student') return fail('學生的密碼請找老師更改');
    if (me.pw_hash !== await hash(String(body.old || ''), me.salt)) return fail('舊密碼不對');
    if (String(body.pw || '').length < 6) return fail('新密碼至少 6 個字');
    const salt = tok(8); await run('UPDATE users SET pw_hash=?, salt=? WHERE id=?', await hash(String(body.pw), salt), salt, me.id);
    return json({ ok: true });
  }

  if (p === 'save') {
    if (req.method === 'POST') {
      const data = JSON.stringify(body.data || {}); if (data.length > 100000) return fail('存檔太大');
      const proj = body.project == null ? null : String(body.project);
      if (proj && proj.length > MAXPROJ) return fail('作品太大了，請刪掉用不到的積木');
      if (proj) await run('INSERT INTO saves (user_id, data, project, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, project=excluded.project, updated_at=excluded.updated_at', me.id, data, proj, now());
      else await run('INSERT INTO saves (user_id, data, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at', me.id, data, now());
      return json({ ok: true, now: now() });
    }
    const s = await first('SELECT data, project FROM saves WHERE user_id=?', me.id);
    const lo = await first('SELECT ver, ready, rating, games, wins FROM loadouts WHERE user_id=?', me.id);
    return json({ data: s && s.data ? JSON.parse(s.data) : null, project: s ? s.project : null, loadout: lo, now: now() });
  }
  if (p === 'version') { // 每次試跑、上傳都留一版
    const proj = String(body.project || ''); if (proj.length > MAXPROJ) return fail('作品太大了');
    const kind = ['test', 'upload', 'paint'].includes(body.kind) ? body.kind : 'test';
    await run('INSERT INTO versions (user_id, kind, project, stats, result, created_at) VALUES (?,?,?,?,?,?)', me.id, kind, proj, JSON.stringify(body.stats || null), JSON.stringify(body.result || null), now());
    const col = kind === 'upload' ? 'uploads' : 'tests';
    await run(`INSERT INTO telemetry (user_id, day, ${col}) VALUES (?,?,1) ON CONFLICT(user_id, day) DO UPDATE SET ${col}=${col}+1`, me.id, day());
    return json({ ok: true });
  }
  if (p === 'telemetry') {
    const ms = Math.max(0, Math.min(3600e3, int(body.active_ms) || 0)), ed = Math.max(0, Math.min(5000, int(body.edits) || 0));
    if (ms || ed) await run('INSERT INTO telemetry (user_id, day, active_ms, edits) VALUES (?,?,?,?) ON CONFLICT(user_id, day) DO UPDATE SET active_ms=active_ms+excluded.active_ms, edits=edits+excluded.edits', me.id, day(), ms, ed);
    return json({ ok: true });
  }
  if (p === 'loadout') { // 上傳機甲：只存編譯後的程式樹
    if (JSON.stringify(body.ir || null).length > MAXPROJ) return fail('程式太大了');
    if (!body.ir || !Array.isArray(body.ir.turn)) return fail('機甲程式格式不對');
    let ir; try { ir = JSON.stringify(cleanIR(body.ir)); battle({ ir: JSON.parse(ir) }, { npc: 't1' }, 7); } catch (e) { return fail('機甲程式格式不對'); }
    const cur = await first('SELECT ver FROM loadouts WHERE user_id=?', me.id), ver = (cur ? cur.ver : 0) + 1;
    const look = JSON.stringify(body.look || null), stats = JSON.stringify(body.stats || null), ready = body.ir.turn.length ? 1 : 0;
    await db.batch([
      db.prepare('INSERT INTO loadouts (user_id, ver, ir, look, stats, ready, updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET ver=excluded.ver, ir=excluded.ir, look=excluded.look, stats=excluded.stats, ready=excluded.ready, updated_at=excluded.updated_at').bind(me.id, ver, ir, look, stats, ready, now()),
      db.prepare('INSERT INTO loadout_vers (user_id, ver, ir, look, created_at) VALUES (?,?,?,?,?)').bind(me.id, ver, ir, look, now()),
    ]);
    return json({ ok: true, ver, ready: !!ready });
  }
  if (p === 'pvp/start' || p === 'pvp/finish') return fail('系統更新了，請重新整理網頁', 410);
  if (p === 'pvp/fight') { // 配對、計算、記分都在伺服器；網頁只負責播放
    const t = now(), mine = await first('SELECT * FROM loadouts WHERE user_id=?', me.id);
    if (!mine || !mine.ready) return fail('先把機甲上傳，才能上場 PVP');
    const lock = await run('UPDATE loadouts SET last_pvp=? WHERE user_id=? AND (last_pvp IS NULL OR last_pvp<=?)', t, me.id, t - 8000);
    if (!lock.meta.changes) return fail('機甲整備中，幾秒後再配對');
    const pool = await all("SELECT l.user_id, l.rating FROM loadouts l JOIN users u ON u.id=l.user_id WHERE l.ready=1 AND l.user_id<>? AND u.active=1 AND u.role='student'", me.id);
    let opp = null, npc = null;
    if (pool.length && Math.random() < 0.8) {
      pool.sort((x, y) => Math.abs(x.rating - mine.rating) - Math.abs(y.rating - mine.rating));
      const pick = pool[Math.floor(Math.random() * Math.min(6, pool.length))];
      opp = await first('SELECT l.*, u.name FROM loadouts l JOIN users u ON u.id=l.user_id WHERE l.user_id=?', pick.user_id);
    } else {
      const ks = Object.keys(NPC_RATING).sort((x, y) => Math.abs(NPC_RATING[x] - mine.rating) - Math.abs(NPC_RATING[y] - mine.rating));
      npc = ks[Math.floor(Math.random() * 3)];
    }
    const seed = 1 + Math.floor(Math.random() * 999999), rb = opp ? opp.rating : NPC_RATING[npc];
    const m = await first('INSERT INTO pvp (a, a_ver, b, b_ver, npc, seed, ra, rb, created_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id', me.id, mine.ver, opp ? opp.user_id : null, opp ? opp.ver : null, npc, seed, mine.rating, rb, t);
    let res;
    try { res = battle({ ir: cleanIR(JSON.parse(mine.ir)) }, opp ? { ir: cleanIR(JSON.parse(opp.ir)) } : { npc }, seed); }
    catch (e) { console.error('pvp', m.id, e); await run("UPDATE pvp SET status='error' WHERE id=?", m.id); return fail('這場沒有算完，不計分，請再配對一次', 503); }
    const s = res.winner === null ? 0.5 : res.winner === 0 ? 1 : 0, delta = Math.round(elo(mine.rating, rb, s) * 10) / 10;
    const ops = [
      db.prepare("UPDATE pvp SET status='done', winner=?, wins_a=?, wins_b=?, steps_a=?, steps_b=?, delta=?, done_at=? WHERE id=?").bind(s === 0.5 ? 2 : s ? 0 : 1, res.wins[0], res.wins[1], res.avg_steps[0], res.avg_steps[1], delta, now(), m.id),
      db.prepare('UPDATE loadouts SET rating=rating+?, games=games+1, wins=wins+? WHERE user_id=?').bind(delta, s === 1 ? 1 : 0, me.id),
    ];
    if (opp) ops.push(db.prepare('UPDATE loadouts SET rating=rating-?, games=games+1, wins=wins+? WHERE user_id=?').bind(delta, s === 0 ? 1 : 0, opp.user_id));
    await db.batch(ops);
    return json({ id: m.id, res, npc, delta, rating: Math.round((mine.rating + delta) * 10) / 10, look: JSON.parse(mine.look || 'null'), opp: opp ? { name: opp.name, look: JSON.parse(opp.look || 'null'), rating: opp.rating } : null });
  }
  if (p === 'pvp/history') {
    const rows = await all("SELECT p.id, p.a, p.b, p.npc, p.winner, p.wins_a, p.wins_b, p.delta, p.done_at, ua.name an, ub.name bn FROM pvp p JOIN users ua ON ua.id=p.a LEFT JOIN users ub ON ub.id=p.b WHERE (p.a=? OR p.b=?) AND p.status='done' ORDER BY p.id DESC LIMIT 30", me.id, me.id);
    return json({ rows });
  }
  if (p === 'pvp/replay') {
    const m = await first("SELECT * FROM pvp WHERE id=? AND status='done'", int(q('id')));
    if (!m || (!staff && m.a !== me.id && m.b !== me.id)) return fail('找不到這場對戰');
    const lv = (u, v) => u ? first('SELECT v.ir, v.look, u.name FROM loadout_vers v JOIN users u ON u.id=v.user_id WHERE v.user_id=? AND v.ver=?', u, v) : null;
    const a = await lv(m.a, m.a_ver), b = await lv(m.b, m.b_ver);
    if (!a || (m.b && !b)) return fail('這場對戰的機甲資料已經不在了');
    const ir = x => ({ ir: cleanIR(JSON.parse(x.ir)) }), pk = x => x ? { name: x.name, look: JSON.parse(x.look || 'null') } : null;
    return json({ match: m, res: battle(ir(a), m.npc ? { npc: m.npc } : ir(b), m.seed), a: pk(a), b: pk(b) });
  }
  if (p === 'board') {
    const rows = await all("SELECT u.id, u.name, u.cls, l.rating, l.games, l.wins FROM loadouts l JOIN users u ON u.id=l.user_id WHERE l.ready=1 AND u.active=1 AND u.role='student' AND l.games>0 ORDER BY l.rating DESC, u.id LIMIT 200");
    return json({ rows });
  }
  if (p === 'events') return json({ rows: await all("SELECT id, name, status, updated_at FROM events WHERE status<>'draft' ORDER BY id DESC LIMIT 10"), now: now() });
  if (p === 'event') {
    const e = await first('SELECT * FROM events WHERE id=?', int(q('id')));
    if (!e || (e.status === 'draft' && !staff)) return fail('找不到賽事');
    const t = now();
    const ms = (await all('SELECT mkey, label, a, b, winner, wave, start_at, dur FROM event_matches WHERE event_id=?', e.id))
      .map(m => (m.start_at && m.start_at + (m.dur || 0) > t && !staff) ? { ...m, winner: null } : m); // 還沒播完不能先知道結果
    return json({ event: { ...e, data: JSON.parse(e.data || '{}') }, matches: ms, now: t });
  }
  if (p === 'event/match') {
    const m = await first('SELECT * FROM event_matches WHERE event_id=? AND mkey=?', int(q('id')), q('k') || '');
    if (!m || !m.result || (!staff && m.start_at > now() + 3000)) return fail('這場還沒開始');
    return json({ match: { ...m, result: JSON.parse(m.result) }, now: now() });
  }

  /* ---------- 老師 ---------- */
  if (!staff) return fail('沒有權限', 403);
  const myClasses = async () => me.role === 'admin' ? (await all('SELECT cls FROM classes')).map(r => r.cls) : (await all('SELECT cls FROM classes WHERE owner_id=?', me.id)).map(r => r.cls);
  const canSee = async uid => { const u = await first("SELECT * FROM users WHERE id=? AND role='student'", uid); if (!u) return null; if (me.role === 'admin') return u; const c = await first('SELECT owner_id FROM classes WHERE cls=?', u.cls); return c && c.owner_id === me.id ? u : null; };
  const inList = a => a.map(() => '?').join(',') || "''";

  if (p === 't/settings') {
    if (req.method === 'POST') {
      const v = JSON.stringify(body.value ?? null); if (v.length > 200000) return fail('資料太大');
      await run('INSERT INTO settings (owner_id, key, value) VALUES (?,?,?) ON CONFLICT(owner_id, key) DO UPDATE SET value=excluded.value', me.id, String(body.key).slice(0, 40), v);
      return json({ ok: true });
    }
    const rows = await all('SELECT key, value FROM settings WHERE owner_id=?', me.id);
    return json(Object.fromEntries(rows.map(r => [r.key, JSON.parse(r.value)])));
  }
  if (p === 't/overview') {
    const cl = await myClasses(); if (!cl.length) return json({ classes: [], students: [] });
    const st = await all(`SELECT u.id, u.login, u.name, u.cls, u.seat, s.data, s.updated_at, l.ver, l.ready, l.rating, l.games, l.wins, l.stats FROM users u LEFT JOIN saves s ON s.user_id=u.id LEFT JOIN loadouts l ON l.user_id=u.id WHERE u.role='student' AND u.active=1 AND u.cls IN (${inList(cl)}) ORDER BY u.cls, u.seat`, ...cl);
    const tel = await all(`SELECT t.user_id, SUM(t.active_ms) ms, SUM(t.edits) edits, SUM(t.tests) tests, SUM(t.uploads) uploads FROM telemetry t JOIN users u ON u.id=t.user_id WHERE u.cls IN (${inList(cl)}) GROUP BY t.user_id`, ...cl);
    const tb = Object.fromEntries(tel.map(t => [t.user_id, t]));
    return json({ classes: cl, students: st.map(s => { const d = s.data ? JSON.parse(s.data) : {}; return { id: s.id, login: s.login, name: s.name, cls: s.cls, seat: s.seat, cleared: d.cleared || [], look: !!(d.look && Object.keys(d.look).length), updated_at: s.updated_at, ver: s.ver || 0, ready: !!s.ready, rating: s.rating, games: s.games || 0, wins: s.wins || 0, stats: s.stats ? JSON.parse(s.stats) : null, tel: tb[s.id] || null }; }) });
  }
  if (p === 't/student') {
    const u = await canSee(int(q('id'))); if (!u) return fail('找不到學生');
    const vers = await all('SELECT id, kind, stats, result, created_at FROM versions WHERE user_id=? ORDER BY id DESC LIMIT 300', u.id);
    const tel = await all('SELECT * FROM telemetry WHERE user_id=? ORDER BY day', u.id);
    const pv = await all("SELECT p.id, p.a, p.b, p.npc, p.winner, p.wins_a, p.wins_b, p.delta, p.done_at, ua.name an, ub.name bn FROM pvp p JOIN users ua ON ua.id=p.a LEFT JOIN users ub ON ub.id=p.b WHERE (p.a=? OR p.b=?) AND p.status='done' ORDER BY p.id DESC LIMIT 50", u.id, u.id);
    const s = await first('SELECT data, project FROM saves WHERE user_id=?', u.id);
    const lo = await first('SELECT ver, ready, rating, games, wins, stats, look FROM loadouts WHERE user_id=?', u.id);
    return json({ user: pub(u), versions: vers.map(v => ({ ...v, stats: JSON.parse(v.stats || 'null'), result: JSON.parse(v.result || 'null') })), tel, pvp: pv, data: s && s.data ? JSON.parse(s.data) : {}, project: s ? s.project : null, loadout: lo });
  }
  if (p === 't/version') {
    const v = await first('SELECT * FROM versions WHERE id=?', int(q('id'))); if (!v || !await canSee(v.user_id)) return fail('找不到');
    return json({ version: v });
  }
  if (p === 't/ready') {
    const cl = await myClasses(); if (!cl.length) return json({ rows: [] });
    return json({ rows: await all(`SELECT u.id, u.name, u.cls, u.seat, l.rating FROM loadouts l JOIN users u ON u.id=l.user_id WHERE l.ready=1 AND u.active=1 AND u.role='student' AND u.cls IN (${inList(cl)}) ORDER BY l.rating DESC, u.id`, ...cl) });
  }
  if (p === 't/specs') {
    const ids = (body.ids || []).map(int).filter(Boolean).slice(0, 300); if (!ids.length) return json({ rows: [] });
    const rows = await all(`SELECT l.user_id, l.ver, l.ir, l.look, u.name FROM loadouts l JOIN users u ON u.id=l.user_id WHERE l.user_id IN (${inList(ids)})`, ...ids);
    return json({ rows: rows.map(r => ({ user_id: r.user_id, ver: r.ver, name: r.name, ir: JSON.parse(r.ir), look: JSON.parse(r.look || 'null') })) });
  }
  if (p === 't/event') {
    const data = JSON.stringify(body.data || {}); if (data.length > 800000) return fail('賽事資料太大');
    if (body.id) { await run('UPDATE events SET name=?, status=?, data=?, updated_at=? WHERE id=?', String(body.name || '淘汰賽').slice(0, 60), String(body.status || 'draft'), data, now(), int(body.id)); return json({ ok: true, id: body.id, now: now() }); }
    const e = await first("INSERT INTO events (name, status, data, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?) RETURNING id", String(body.name || '淘汰賽').slice(0, 60), 'running', data, me.id, now(), now());
    return json({ ok: true, id: e.id, now: now() });
  }
  if (p === 't/events') return json({ rows: await all('SELECT id, name, status, created_at, updated_at FROM events ORDER BY id DESC LIMIT 50'), now: now() });
  if (p === 't/matches') {
    const eid = int(body.event), rows = (body.rows || []).slice(0, 60);
    if (rows.length) await db.batch(rows.map(r => db.prepare('INSERT INTO event_matches (event_id, mkey, label, a, b, winner, wave, start_at, dur, result) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_id, mkey) DO UPDATE SET label=excluded.label, a=COALESCE(excluded.a, event_matches.a), b=COALESCE(excluded.b, event_matches.b), winner=COALESCE(excluded.winner, event_matches.winner), wave=COALESCE(excluded.wave, event_matches.wave), start_at=COALESCE(excluded.start_at, event_matches.start_at), dur=COALESCE(excluded.dur, event_matches.dur), result=COALESCE(excluded.result, event_matches.result)')
      .bind(eid, String(r.mkey), String(r.label || ''), int(r.a), int(r.b), int(r.winner), int(r.wave), int(r.start_at), int(r.dur), r.result ? JSON.stringify(r.result) : null)));
    await run('UPDATE events SET updated_at=? WHERE id=?', now(), eid);
    return json({ ok: true, now: now() });
  }
  if (p === 't/event/delete') { await db.batch([db.prepare('DELETE FROM event_matches WHERE event_id=?').bind(int(body.id)), db.prepare('DELETE FROM events WHERE id=?').bind(int(body.id))]); return json({ ok: true }); }
  if (p === 't/accounts') { // 我負責的組別裡的學生帳號
    const cl = await myClasses(); if (!cl.length) return json({ groups: [], rows: [] });
    const rows = await all(`SELECT id, login, name, cls, seat, active, created_at FROM users WHERE role='student' AND cls IN (${inList(cl)}) ORDER BY cls, seat, id`, ...cl);
    return json({ groups: cl.sort(), rows });
  }
  if (p === 't/accounts/create') {
    const cls = String(body.cls || '').trim().slice(0, 20); if (!cls) return fail('請填組別名稱');
    const owner = await first('SELECT owner_id FROM classes WHERE cls=?', cls);
    if (owner && me.role !== 'admin' && owner.owner_id !== me.id) return fail('這個組別屬於別的老師，請換一個名稱');
    const list = (body.rows || []).slice(0, 200), bad = [], seen = new Set();
    for (const r of list) {
      r.login = String(r.login || '').normalize('NFKC').trim().toLowerCase(); r.name = String(r.name || r.login).trim().slice(0, 20); r.pw = stuPw(r.pw);
      if (!/^[a-z0-9_.-]{2,30}$/.test(r.login)) bad.push(`${r.login || '（空白）'}：帳號請用 2～30 個英文小寫或數字`);
      else if (!PW_OK.test(r.pw)) bad.push(`${r.login}：密碼請用 4～30 個英文字母或數字（不能有中文、注音或空白）`);
      else if (seen.has(r.login)) bad.push(`${r.login}：重複了`);
      seen.add(r.login);
    }
    if (!list.length) return fail('沒有要建立的帳號');
    const taken = await all(`SELECT login FROM users WHERE login IN (${inList(list)})`, ...list.map(r => r.login));
    taken.forEach(t => bad.push(`${t.login}：這個帳號已經有人用了`));
    if (bad.length) return fail(bad.slice(0, 8).join('\n'));
    const base = (await first('SELECT MAX(seat) m FROM users WHERE cls=?', cls) || {}).m || 0;
    const ops = [db.prepare('INSERT INTO classes (cls, owner_id, created_at) VALUES (?,?,?) ON CONFLICT(cls) DO NOTHING').bind(cls, me.id, now())];
    for (let i = 0; i < list.length; i++) { const r = list[i], salt = tok(8); ops.push(db.prepare("INSERT INTO users (role, login, name, cls, seat, pw_hash, salt, active, created_at) VALUES ('student',?,?,?,?,?,?,1,?)").bind(r.login, r.name, cls, base + i + 1, await hash(r.pw, salt), salt, now())); }
    await db.batch(ops);
    return json({ ok: true, n: list.length });
  }
  if (p === 't/accounts/op') {
    const u = await canSee(int(body.id)); if (!u) return fail('找不到這個學生帳號');
    if (body.op === 'reset') { const pw = stuPw(body.pw); if (!PW_OK.test(pw)) return fail('密碼請用 4～30 個英文字母或數字（不能有中文、注音或空白）'); const salt = tok(8); await run('UPDATE users SET pw_hash=?, salt=? WHERE id=?', await hash(pw, salt), salt, u.id); await run('DELETE FROM sessions WHERE user_id=?', u.id); return json({ ok: true }); }
    if (body.op === 'active') { await run('UPDATE users SET active=? WHERE id=?', body.active ? 1 : 0, u.id); if (!body.active) await run('DELETE FROM sessions WHERE user_id=?', u.id); return json({ ok: true }); }
    if (body.op === 'rename') { await run('UPDATE users SET name=? WHERE id=?', String(body.name || u.name).trim().slice(0, 20), u.id); return json({ ok: true }); }
    return fail('沒有這個功能');
  }
  if (p === 't/group/remove') { // 停用整個組別（資料保留）
    const cls = String(body.cls || ''); const owner = await first('SELECT owner_id FROM classes WHERE cls=?', cls);
    if (!owner || (me.role !== 'admin' && owner.owner_id !== me.id)) return fail('找不到這個組別');
    await db.batch([db.prepare("UPDATE users SET active=0 WHERE role='student' AND cls=?").bind(cls), db.prepare('DELETE FROM classes WHERE cls=?').bind(cls)]);
    return json({ ok: true });
  }

  /* ---------- 管理員 ---------- */
  if (me.role !== 'admin') return fail('只有系統管理員可以做這件事', 403);
  if (p === 'a/teachers') {
    const ts = await all("SELECT id, login, name, active FROM users WHERE role='teacher' ORDER BY id");
    return json({ teachers: ts, classes: await all('SELECT cls, owner_id FROM classes ORDER BY cls') });
  }
  if (p === 'a/teacher') {
    if (body.op === 'add') {
      const login = String(body.login || '').trim().toLowerCase();
      if (!/^[a-z0-9_.-]{3,30}$/.test(login)) return fail('帳號請用 3～30 個英文小寫、數字');
      if (String(body.pw || '').length < 6) return fail('初始密碼至少 6 個字');
      if (await first('SELECT id FROM users WHERE login=?', login)) return fail('這個帳號已經有人用了');
      const salt = tok(8); await run("INSERT INTO users (role, login, name, pw_hash, salt, created_at) VALUES ('teacher',?,?,?,?,?)", login, String(body.name || login).slice(0, 20), await hash(String(body.pw), salt), salt, now());
      return json({ ok: true });
    }
    const t = await first("SELECT * FROM users WHERE id=? AND role='teacher'", int(body.id));
    if (body.op === 'assign') { if (t || body.id === null || body.id === '') { await run('UPDATE classes SET owner_id=? WHERE cls=?', t ? t.id : me.id, String(body.cls)); return json({ ok: true }); } return fail('找不到老師'); }
    if (!t) return fail('找不到老師');
    if (body.op === 'reset') { if (String(body.pw || '').length < 6) return fail('密碼至少 6 個字'); const salt = tok(8); await run('UPDATE users SET pw_hash=?, salt=? WHERE id=?', await hash(String(body.pw), salt), salt, t.id); await run('DELETE FROM sessions WHERE user_id=?', t.id); return json({ ok: true }); }
    if (body.op === 'active') { await run('UPDATE users SET active=? WHERE id=?', body.active ? 1 : 0, t.id); if (!body.active) await run('DELETE FROM sessions WHERE user_id=?', t.id); return json({ ok: true }); }
  }
  return fail('沒有這個功能', 404);
}
