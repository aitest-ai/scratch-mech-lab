import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadTemplate, makeMech, SLOTS } from './rig.js';
import { api, token, serverNow } from './api.js';
import { compileProject, battle, Brain, NPCS, TRAINING, RULES, ACT_NAME, clearWin } from './engine.js';
import * as ED from './scratch.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
const ease = x => { x = clamp01(x); return x * x * (3 - 2 * x); };
const ACT = ACT_NAME;
const SHORT = { sensor: '雷達', weapon: '光劍', armor: '護甲', core: '核心', energy: '能源', thrust: '推進器' };
const FUNC2SLOT = {};

/* ---------- 存檔 ---------- */
const BLANK = () => ({ cleared: [], look: null, opp: 't1', seenHelp: 0 });
let S = BLANK(), USER = null, LO = null, PROJECT = null, saveT = null, dirtyProj = false;
const saveNow = () => {
  clearTimeout(saveT); saveT = null;
  const body = { data: S }; if (dirtyProj && ED.editor.vm) { body.project = ED.projectJSON(); PROJECT = body.project; dirtyProj = false; }
  return api('save', body).catch(e => toast('存檔失敗：' + e.message, 4000));
};
const save = (ms = 3000) => { clearTimeout(saveT); saveT = setTimeout(saveNow, ms); };
addEventListener('pagehide', () => { if (saveT) { const body = { data: S }; if (dirtyProj && ED.editor.vm) body.project = ED.projectJSON(); api('save', body, { keepalive: true }).catch(() => {}); } flushTel(true); });
async function loadState() {
  const d = await api('save');
  S = Object.assign(BLANK(), d.data || {});
  PROJECT = d.project || null; LO = d.loadout || null;
}
const parts = () => Object.fromEntries(TRAINING.filter(t => S.cleared.includes(t.npc)).map(t => [t.slot, 1]));
const trainIdx = () => TRAINING.findIndex(t => !S.cleared.includes(t.npc)); // -1：全部過關
const look = () => S.look && Object.keys(S.look).length ? S.look : 'hero';
const pilotName = () => (S.look && S.look.name) ? `${S.look.name}・${USER.name}` : USER.name;

/* ---------- 學習歷程：編輯時間、修改次數 ---------- */
const TEL = { active_ms: 0, edits: 0, last: 0 };
function telEdit() { const n = Date.now(); if (TEL.last && n - TEL.last < 30000) TEL.active_ms += n - TEL.last; TEL.last = n; TEL.edits++; }
function flushTel(keep) {
  if (!USER || (!TEL.active_ms && !TEL.edits)) return;
  const body = { active_ms: TEL.active_ms, edits: TEL.edits }; TEL.active_ms = 0; TEL.edits = 0;
  api('telemetry', body, { keepalive: !!keep }).catch(() => {});
}
setInterval(() => flushTel(), 60000);
let lastVer = '';
function logVersion(kind, proj, ir, result) {
  if (kind === 'test' && proj === lastVer) return; lastVer = proj;
  api('version', { kind, project: proj, stats: ir && ir.stats, result }).catch(() => {});
}

function toast(msg, ms = 2600) { const d = document.createElement('div'); d.textContent = msg; $('toast').appendChild(d); setTimeout(() => d.remove(), ms); }
function layer(id, on = true) { $(id).classList.toggle('on', on); }

/* ================= 3D 基礎 ================= */
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
view.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x07090d); scene.fog = new THREE.FogExp2(0x07090d, 0.035);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.5;
const cam = new THREE.PerspectiveCamera(34, 1, 0.25, 120);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, cam));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.4, 0.45, 1.35));
composer.addPass(new OutputPass());
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h); composer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

const texL = new THREE.TextureLoader();
const T = (u, srgb, rep) => { const t = texL.load('assets/' + u); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; if (rep) t.repeat.set(rep[0], rep[1]); return t; };
const glowM = (c, k = 1.6) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: k, toneMapped: false });
function hazardTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 32; const g = c.getContext('2d');
  g.fillStyle = '#f2b01e'; g.fillRect(0, 0, 256, 32); g.fillStyle = '#1a1a1a';
  for (let x = -32; x < 288; x += 32) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 16, 0); g.lineTo(x + 32, 0); g.lineTo(x + 16, 32); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; return t;
}
function signTex(lines, w = 1024, h = 256, bg = '#06141a', fg = '#52f6ff') {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(10, 10, w - 20, h - 20);
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach(([t, size, y]) => { g.font = `700 ${size}px "Chakra Petch","Noto Sans TC",sans-serif`; g.fillText(t, w / 2, y); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/* ---------- 機庫場景 ---------- */
const hangar = new THREE.Group(); scene.add(hangar);
{
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ map: T('g_c.jpg', 1, [16, 16]), normalMap: T('g_n.jpg', 0, [16, 16]), color: 0x7a808a, metalness: 0.8, roughness: 0.55 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; hangar.add(floor);
  const plat = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.8, 0.14, 64), new THREE.MeshStandardMaterial({ map: T('f_c.jpg', 1, [2, 2]), normalMap: T('f_n.jpg', 0, [2, 2]), color: 0x9aa0a8, metalness: 0.7, roughness: 0.5 }));
  plat.position.y = 0.07; plat.receiveShadow = true; hangar.add(plat);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.74, 0.025, 8, 96), glowM(0x52f6ff, 2.2)); ring.rotation.x = Math.PI / 2; ring.position.y = 0.145; hangar.add(ring);
  const hz = new THREE.Mesh(new THREE.CylinderGeometry(1.81, 1.81, 0.1, 64, 1, true), new THREE.MeshStandardMaterial({ map: (() => { const t = hazardTex(); t.repeat.set(14, 1); return t; })(), roughness: 0.6 }));
  hz.position.y = 0.05; hangar.add(hz);
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a3038, metalness: 0.85, roughness: 0.38 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xd99a14, metalness: 0.3, roughness: 0.45 });
  // 整備塔架
  for (const s of [-1, 1]) {
    const tw = new THREE.Group(); tw.position.set(s * 2.4, 0, -0.6); hangar.add(tw);
    for (const dx of [-0.35, 0.35]) for (const dz of [-0.35, 0.35]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.2, 0.12), steel); p.position.set(dx, 2.1, dz); p.castShadow = true; tw.add(p); }
    for (let y = 0.6; y < 4.2; y += 0.7) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.06, 0.84), steel); b.position.y = y; tw.add(b); }
    for (const y of [1.25, 2.3]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 0.35), yellow); arm.position.set(-s * 0.85, y, 0.35); arm.castShadow = true; tw.add(arm);
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.4), steel); pad.position.set(-s * 1.4, y, 0.35); tw.add(pad);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.05), glowM(0xffb020, 2)); lamp.position.set(-s * 0.85, y - 0.1, 0.53); tw.add(lamp);
    }
  }
  const walk = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.08, 0.7), steel); walk.position.set(0, 3.2, -1.3); hangar.add(walk);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.04, 0.04), yellow); rail.position.set(0, 3.7, -0.97); hangar.add(rail);
  // 背牆與看板
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(30, 12), new THREE.MeshStandardMaterial({ map: T('p_c.jpg', 1, [10, 4]), normalMap: T('p_n.jpg', 0, [10, 4]), color: 0x5c636e, metalness: 0.6, roughness: 0.6 }));
  wall.position.set(0, 6, -5); wall.receiveShadow = true; hangar.add(wall);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15), new THREE.MeshBasicMaterial({ map: signTex([['SCRATCH MECH LAB', 92, 105], ['機 甲 研 究 所', 52, 195]]), toneMapped: false }));
  sign.position.set(0, 5.2, -4.95); hangar.add(sign);
  for (const s of [-1, 1]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.08, 8, 0.08), glowM(s < 0 ? 0x52f6ff : 0xffb020, 1.4)); st.position.set(s * 5, 4, -4.9); hangar.add(st); }
  // 貨箱
  const crateM = new THREE.MeshStandardMaterial({ color: 0x3b4450, metalness: 0.5, roughness: 0.6 });
  [[-4.2, 0.4, 1.2, 0.8], [-3.6, 0.3, 2.2, 0.6], [4.1, 0.45, 1.6, 0.9], [3.4, 0.3, 2.6, 0.6]].forEach(([x, h, z, w]) => { const c = new THREE.Mesh(new THREE.BoxGeometry(w, h * 2, w), crateM); c.position.set(x, h, z); c.castShadow = c.receiveShadow = true; hangar.add(c); });
  const sp = new THREE.SpotLight(0xfff1dc, 24, 22, 0.5, 0.5, 1.4); sp.position.set(1.5, 8, 4); sp.target.position.set(0, 1, 0); sp.castShadow = true; sp.shadow.mapSize.set(2048, 2048); sp.shadow.bias = -0.0001; sp.shadow.normalBias = 0.025; hangar.add(sp, sp.target);
  const rimA = new THREE.DirectionalLight(0x5fa8ff, 2.2); rimA.position.set(-5, 4, -4); hangar.add(rimA);
  const rimB = new THREE.DirectionalLight(0xffa060, 1.0); rimB.position.set(5, 3, -3); hangar.add(rimB);
  hangar.add(new THREE.HemisphereLight(0x8fa8c8, 0x15110c, 0.5));
}

/* ---------- 擂台場景 ---------- */
const arena = new THREE.Group(); scene.add(arena); arena.visible = false;
const CELL = 1.25, X = p => (p - 5) * CELL;
const cellMarks = [];
{
  const W = 11 * CELL + 1.6, D = 6;
  const floorM = new THREE.MeshStandardMaterial({ map: T('f_c.jpg', 1, [3, 1.2]), normalMap: T('f_n.jpg', 0, [3, 1.2]), roughnessMap: T('f_o.jpg', 0, [3, 1.2]), metalness: 0.6, roughness: 1, color: 0x7d828b });
  const side = new THREE.MeshStandardMaterial({ color: 0x15171c, metalness: 0.8, roughness: 0.35 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(W, 0.6, D), [side, side, floorM, side, side, side]); deck.position.y = -0.3; deck.receiveShadow = true; arena.add(deck);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 60), new THREE.MeshStandardMaterial({ map: T('g_c.jpg', 1, [20, 15]), normalMap: T('g_n.jpg', 0, [20, 15]), color: 0x60666e, metalness: 0.8, roughness: 0.55 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.62; ground.receiveShadow = true; arena.add(ground);
  const strip = (w, d, x, z, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), glowM(c)); m.position.set(x, 0.01, z); arena.add(m); };
  strip(W - 0.2, 0.06, 0, D / 2 - 0.12, 0xffb020); strip(W - 0.2, 0.06, 0, -D / 2 + 0.12, 0xffb020);
  strip(0.06, D - 0.3, -W / 2 + 0.12, 0, 0x52f6ff); strip(0.06, D - 0.3, W / 2 - 0.12, 0, 0xff6b4a);
  for (let i = 0; i <= 10; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(CELL - 0.12, 3), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(X(i), 0.015, 0); arena.add(m); cellMarks.push(m);
    const tk = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.02, 3), new THREE.MeshBasicMaterial({ color: 0x3a4556 })); tk.position.set(X(i) - CELL / 2, 0.012, 0); arena.add(tk);
  }
  const postM = new THREE.MeshStandardMaterial({ color: 0x23262d, metalness: 0.9, roughness: 0.3 });
  for (const x of [-W / 2, W / 2]) for (const z of [-D / 2, D / 2]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.34, 2.6, 0.34), postM); p.position.set(x, 1.3, z); p.castShadow = true; arena.add(p);
    const g = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.36), glowM(x < 0 ? 0x52f6ff : 0xff6b4a)); g.position.set(x, 2.3, z); arena.add(g);
  }
  for (const y of [1.1, 1.9]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, W, 8), new THREE.MeshStandardMaterial({ color: 0x9fe8ff, emissive: 0x1d4c58, emissiveIntensity: 0.6 })); r.rotation.z = Math.PI / 2; r.position.set(0, y, -D / 2); arena.add(r); }
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 14, 48, 1, true, Math.PI * 0.62, Math.PI * 0.76), new THREE.MeshStandardMaterial({ map: T('p_c.jpg', 1, [10, 2]), normalMap: T('p_n.jpg', 0, [10, 2]), color: 0x6a707a, metalness: 0.7, roughness: 0.6, side: THREE.BackSide }));
  wall.position.set(0, 6, 2); arena.add(wall);
  for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(23.6, 0.05, 6, 96, Math.PI * 0.76), glowM(i % 2 ? 0x52f6ff : 0xff6b4a)); r.rotation.x = Math.PI / 2; r.rotation.z = Math.PI * 0.62 + Math.PI / 2; r.position.set(0, 1.5 + i * 2.6, 2); arena.add(r); }
  const sc = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.75), new THREE.MeshBasicMaterial({ map: signTex([['MECH CODE ARENA', 100, 128]]), toneMapped: false })); sc.position.set(0, 7.5, -16); arena.add(sc);
  const sp = new THREE.SpotLight(0xfff4e6, 120, 40, 0.6, 0.5, 1.6); sp.position.set(0, 16, 6); sp.target.position.set(0, 0, 0); sp.castShadow = true; sp.shadow.mapSize.set(2048, 2048); sp.shadow.bias = -0.0001; sp.shadow.normalBias = 0.03; arena.add(sp, sp.target);
  const a = new THREE.PointLight(0x52f6ff, 40, 22, 1.6); a.position.set(-9, 3.5, 2); arena.add(a);
  const b = new THREE.PointLight(0xff6b4a, 40, 22, 1.6); b.position.set(9, 3.5, 2); arena.add(b);
  const f = new THREE.DirectionalLight(0xdfe8ff, 0.9); f.position.set(0, 4, 14); arena.add(f);
  arena.add(new THREE.HemisphereLight(0x8fa8c8, 0x15110c, 0.35));
}
const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 1), new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffc020, emissiveIntensity: 4, flatShading: true, toneMapped: false }));
orb.add(new THREE.PointLight(0xffc020, 8, 5)); arena.add(orb); orb.visible = false;
/* 雷射光束 */
function beam(c) {
  const g = new THREE.Group();
  const o = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1, 16, 1, true), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  const i = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false }));
  g.add(o, i); arena.add(g); const l = new THREE.PointLight(c, 0, 6); arena.add(l);
  return { g, o, i, l, set(a, b, k) { const d = b.clone().sub(a), len = d.length(); g.position.copy(a).add(b).multiplyScalar(0.5); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); g.scale.set(1 + Math.sin(performance.now() / 20) * 0.15 * k, Math.max(0.01, len), 1); o.material.opacity = 0.85 * k; i.material.opacity = k; l.position.copy(b); l.intensity = 30 * k; } };
}
/* 火花 */
const sparkN = 160, sparkG = new THREE.BufferGeometry(); sparkG.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sparkN * 3), 3));
const sparkM = new THREE.PointsMaterial({ color: 0xffd9a0, size: 0.07, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
scene.add(new THREE.Points(sparkG, sparkM));
const sparks = Array.from({ length: sparkN }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 }));
function burst(pos, n, col) { sparkM.color.setHex(col || 0xffd9a0); let c = 0; for (const s of sparks) { if (s.life > 0) continue; s.p.copy(pos); s.v.set((Math.random() - 0.5) * 5, Math.random() * 4.5, (Math.random() - 0.5) * 5); s.life = 0.4 + Math.random() * 0.5; if (++c >= n) break; } }
function tickSparks(dt) { const a = sparkG.attributes.position.array; sparks.forEach((s, i) => { if (s.life > 0) { s.life -= dt; s.v.y -= 9 * dt; s.p.addScaledVector(s.v, dt); } a[i * 3] = s.p.x; a[i * 3 + 1] = s.life > 0 ? s.p.y : -50; a[i * 3 + 2] = s.p.z; }); sparkG.attributes.position.needsUpdate = true; }


/* ================= 載入 ================= */
let TPL = null, hero = null, STARTER = null;
const ld = (p, t) => { $('ldBar').style.width = p + '%'; $('ldTxt').textContent = t; };
async function boot() {
  ld(20, '正在組裝機甲…');
  const { default: b64 } = await import('../assets/mechglb.js');
  TPL = await loadTemplate(b64);
  hero = makeMech(TPL, 'hero'); hangar.add(hero.root); hero.root.position.y = 0.14;
  ld(100, '完成');
  setTimeout(() => $('loading').remove(), 300);
  SLOTS.forEach(s => hero.setInstalled(s, 1)); mode = 'title'; layer('title');
  if (token.get()) { try { USER = (await api('me')).user; return afterLogin(); } catch (e) { token.set(null); } }
  showLogin();
}
let heroKey = null;
function rebuildHero() {
  if (!TPL) return;
  heroKey = JSON.stringify(S.look || null);
  const was = hero; hero = makeMech(TPL, look());
  if (was) { const p = was.root.parent; was.dispose(); if (p) p.add(hero.root); }
  hero.root.position.set(0, 0.14, 0);
  const pt = parts(); SLOTS.forEach(s => hero.setInstalled(s, pt[s] ? 1 : 0));
}
/* ---------- 登入：選班級、選名字、密碼 thes＋學號 ---------- */
let ROSTER = [];
async function showLogin(msg = '') {
  ['loginBox', 'enterBox'].forEach(k => $(k).hidden = k !== 'loginBox'); $('lgMsg').textContent = msg;
  try { ROSTER = (await api('roster')).classes; } catch (e) { $('lgMsg').textContent = e.message; }
  const last = (() => { try { return localStorage.getItem('sml.cls') || ''; } catch (e) { return ''; } })();
  $('lgCls').innerHTML = '<option value="">選班級</option>' + ROSTER.map(c => `<option>${esc(c.cls)}</option>`).join('');
  if (ROSTER.some(c => c.cls === last)) $('lgCls').value = last;
  fillStu();
  if (!ROSTER.length) $('lgMsg').textContent = '老師還沒有建立班級名單。';
}
function fillStu() { const c = ROSTER.find(x => x.cls === $('lgCls').value); $('lgStu').innerHTML = `<option value="">${c ? '選名字' : '先選班級'}</option>` + (c ? c.students.map(s => `<option value="${s.seat}">${esc(s.name)}</option>`).join('') : ''); }
$('lgCls').onchange = () => { fillStu(); $('lgMsg').textContent = ''; };
$('loginBox').onsubmit = async e => {
  e.preventDefault();
  if (!$('lgCls').value || !$('lgStu').value) { $('lgMsg').textContent = '請先選班級和名字'; return; }
  $('lgBtn').disabled = true;
  try {
    const d = await api('login', { cls: $('lgCls').value, seat: +$('lgStu').value, pw: $('lgPw').value });
    token.set(d.token); USER = d.user; try { localStorage.setItem('sml.cls', $('lgCls').value); } catch (x) {}
    $('lgPw').value = 'thes'; await afterLogin();
  } catch (err) { $('lgMsg').textContent = err.message; }
  $('lgBtn').disabled = false;
};
$('lgPw').onfocus = () => { const v = $('lgPw').value; setTimeout(() => $('lgPw').setSelectionRange(v.length, v.length), 0); };
async function afterLogin() {
  if (USER.role !== 'student' && !WATCH && !AWARD) { location.href = '/teacher'; return; }
  await loadState(); rebuildHero();
  ['loginBox', 'enterBox'].forEach(k => $(k).hidden = k !== 'enterBox');
  $('hello').textContent = `${USER.name}，歡迎回到機甲研究所。`; $('lgMsg').textContent = '';
  ED.preload();
  if (WATCH) { const [eid, k] = WATCH.split(':'); WATCH = null; layer('title', false); await openEvents(+eid); watchMatch(+eid, k); }
  else if (AWARD) { const eid = +AWARD; AWARD = null; layer('title', false); await startAward(eid); }
}
let WATCH = new URLSearchParams(location.search).get('watch'), AWARD = new URLSearchParams(location.search).get('award');
async function logout() { flushTel(); if (saveT) await saveNow(); api('logout', {}).catch(() => {}); token.set(null); location.href = location.pathname; }
$('logoutBtn').onclick = logout; $('outBtn').onclick = logout;
boot().catch(e => { console.error(e); ld(100, '載入失敗：' + (e && e.message || e) + '（請重新整理頁面）'); });

/* ================= 機庫 ================= */
let mode = 'loading', camT = 0, installing = null;
$('startBtn').onclick = () => { enterHangar(); if (!S.seenHelp) { S.seenHelp = 1; save(); layer('help'); } };
$('helpBtn').onclick = () => layer('help'); $('helpClose').onclick = () => layer('help', false);
function enterHangar(after) {
  if (AW) endAward();
  mode = 'hangar'; hangar.visible = true; arena.visible = false;
  ['title', 'battle', 'cup', 'pvp', 'events', 'code'].forEach(k => layer(k, false)); layer('hangar'); hideBanner(); B = null;
  if (JSON.stringify(S.look || null) !== heroKey) rebuildHero();
  if (!hangar.children.includes(hero.root)) hangar.add(hero.root);
  hero.root.position.set(0, 0.14, 0); hero.root.rotation.set(0, 0, 0); Object.assign(hero.pose, { walk: 0, aim: 0, melee: 0, slash: 0, guard: 0, charge: 0, hit: 0, ko: 0, boost: 0 });
  const pt = parts(); SLOTS.forEach(s => hero.setInstalled(s, pt[s] ? 1 : 0));
  renderHangar();
  if (after) after();
}
function renderHangar() {
  const k = trainIdx();
  $('who').innerHTML = `${esc(pilotName())}<small>${k < 0 ? '訓練全部完成' : `訓練第 ${k + 1} 關`}</small>`;
  $('trList').innerHTML = TRAINING.map((t, i) => {
    const st = S.cleared.includes(t.npc) ? 'done' : i === k ? 'cur' : 'lock';
    return `<div class="ch ${st}"><b>第 ${i + 1} 關　${esc(NPCS[t.npc].name)}</b><span>${st === 'cur' ? esc(t.tip) : st === 'done' ? `已裝上${esc(t.part)}` : `打贏可以裝上${esc(t.part)}`}</span></div>`;
  }).join('');
  const lo = LO && LO.ready ? LO : null;
  $('myInfo').innerHTML = lo
    ? `<div class="kv"><span>比賽用的版本</span><b>第 ${lo.ver} 版</b></div><div class="kv"><span>PVP 積分</span><b>${Math.round(lo.rating)}</b></div><div class="kv"><span>PVP 戰績</span><b>${lo.wins} 勝 / ${lo.games} 場</b></div>`
    : '<p>還沒有上傳機甲。<br>在「寫程式」按「上傳機甲」，就能參加 PVP 和比賽。</p>';
  $('pvpBtn').disabled = false;
  $('cupBtn').disabled = S.cleared.length < 3; $('cupBtn').title = S.cleared.length < 3 ? '訓練過 3 關就能參加' : '';
}
function installAnim(slot, done) { installing = { slot, t: 0, done }; hero.setInstalled(slot, 0.01); mode = 'install'; }

/* ================= 寫程式（Scratch 編輯器） ================= */
let projLoading = false, edReady = false;
$('codeBtn').onclick = () => openCode();
async function openCode() {
  closeAll(); mode = 'editor'; layer('code'); B = null;
  fillOpp();
  if (edReady) { setTimeout(() => window.dispatchEvent(new Event('resize')), 50); return; }
  $('codeMsg').textContent = '正在打開 Scratch…';
  try {
    await ED.mount($('edSlot'));
    projLoading = true;
    if (!STARTER) STARTER = await (await fetch('/projects/starter.json')).text();
    try { await ED.loadProject(PROJECT || STARTER); } catch (e) { console.warn(e); await ED.loadProject(STARTER); toast('上次的程式讀不出來，先換成範例程式', 4000); }
    ED.editor.onChange = () => { pvSync(); if (projLoading) return; dirtyProj = true; telEdit(); save(10000); };
    pvInit(); pvSync(true);
    setTimeout(() => { projLoading = false; }, 800);
    edReady = true; $('codeMsg').textContent = '';
  } catch (e) { $('codeMsg').textContent = e.message; }
}
function fillOpp() {
  const k = trainIdx(), opts = TRAINING.map((t, i) => ({ v: t.npc, n: `第 ${i + 1} 關 ${NPCS[t.npc].name}${S.cleared.includes(t.npc) ? ' ✓' : ''}`, ok: k < 0 || i <= k }));
  if (k < 0) opts.push({ v: 'brute', n: '加碼 狂戰士', ok: true });
  $('opSel').innerHTML = opts.filter(o => o.ok).map(o => `<option value="${o.v}">${esc(o.n)}</option>`).join('');
  const want = k >= 0 ? TRAINING[k].npc : S.opp; $('opSel').value = opts.some(o => o.ok && o.v === want) ? want : (opts.filter(o => o.ok).pop() || {}).v;
}
$('opSel').onchange = () => { S.opp = $('opSel').value; save(); };
$('codeBack').onclick = () => { if (saveT || dirtyProj) saveNow(); flushTel(); enterHangar(); };
$('ruleBtn').onclick = () => $('rules').classList.toggle('on');
function compileNow() {
  const proj = ED.projectJSON(), ir = compileProject(proj);
  if (!ir.turn.length) { codeErr('要有「當回合開始」積木，機甲才知道每回合要做什麼。'); return null; }
  return { proj, ir };
}
function codeErr(t) { $('codeMsg').innerHTML = `<span class="bad">${esc(t)}</span>`; }
const firstErr = res => { for (const r of res.rounds) { if (r.init_err && r.init_err[0]) return r.init_err[0]; for (const t of r.turns) if (t.p[0].err) return t.p[0].err; } return null; };
$('runBtn').onclick = () => {
  const c = compileNow(); if (!c) return;
  const npc = $('opSel').value; S.opp = npc;
  const res = battle({ ir: c.ir }, { npc }, 1 + Math.floor(Math.random() * 99999));
  logVersion('test', c.proj, c.ir, { npc, winner: res.winner, wins: res.wins });
  if (dirtyProj) saveNow();
  $('codeMsg').textContent = '';
  layer('code', false);
  playBattle({ res, a: { name: pilotName(), palette: look(), ranks: parts() }, b: { name: NPCS[npc].name, desc: NPCS[npc].desc, palette: 'crimson', ranks: Object.fromEntries(SLOTS.map(s => [s, 1])) }, key: npc, ctx: { test: true, npc, err: firstErr(res), notes: c.ir.notes } });
};
$('upBtn').onclick = () => upload();
async function upload(quiet) {
  const c = compileNow(); if (!c) return false;
  const chk = battle({ ir: c.ir }, { npc: 't1' }, 7), err = firstErr(chk);
  const p = new Brain(c.ir, 1).paint(); S.look = p.look && Object.keys(p.look).length ? p.look : S.look;
  $('upBtn').disabled = true;
  try {
    const r = await api('loadout', { ir: c.ir, look: S.look, stats: c.ir.stats });
    LO = Object.assign(LO || { rating: 1000, games: 0, wins: 0 }, { ver: r.ver, ready: r.ready });
    logVersion('upload', c.proj, c.ir, null); saveNow(); rebuildHero();
    if (!quiet) $('codeMsg').innerHTML = `<span class="ok">上傳完成（第 ${r.ver} 版）。PVP 和比賽會用這個版本。</span>${err ? `<br><span class="bad">注意：${esc(err)}</span>` : ''}`;
    $('upBtn').disabled = false; return true;
  } catch (e) { if (!quiet) codeErr('上傳失敗：' + e.message); $('upBtn').disabled = false; return false; }
}
/* ---------- 積木區右邊的機甲預覽：上色積木一改就同步 ---------- */
let PV = null, pvT = null, pvKey = null;
function pvInit() {
  if (PV) return;
  const canvas = $('pvCanvas');
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.1; r.outputColorSpace = THREE.SRGBColorSpace;
  const sc = new THREE.Scene();
  sc.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
  sc.add(new THREE.HemisphereLight(0xbfdfff, 0x202430, 0.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(2, 4, 3); sc.add(key);
  const rim = new THREE.DirectionalLight(0x52f6ff, 1.3); rim.position.set(-3, 2, -3); sc.add(rim);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.15, 48), new THREE.MeshStandardMaterial({ color: 0x141b26, metalness: 0.3, roughness: 0.6 }));
  floor.rotation.x = -Math.PI / 2; sc.add(floor);
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.16, 64), new THREE.MeshBasicMaterial({ color: 0x52f6ff, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.005; sc.add(ring);
  PV = { r, sc, cam: new THREE.PerspectiveCamera(30, 1, 0.1, 50), mech: null, ang: 0.5, drag: null, w: 0, h: 0 };
  canvas.onpointerdown = e => { PV.drag = e.clientX; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = e => { if (PV.drag != null) { PV.ang += (e.clientX - PV.drag) * 0.012; PV.drag = e.clientX; } };
  canvas.onpointerup = canvas.onpointercancel = () => { PV.drag = null; };
}
function pvSetMech(lk) {
  if (!PV || !TPL) return;
  if (PV.mech) { PV.sc.remove(PV.mech.root); PV.mech.dispose(); }
  PV.mech = makeMech(TPL, lk || 'hero'); SLOTS.forEach(s => PV.mech.setInstalled(s, 1));
  PV.sc.add(PV.mech.root);
  PV.mech.update(0); PV.mech.root.updateMatrixWorld(true);
  const bx = new THREE.Box3().setFromObject(PV.mech.root), sz = bx.getSize(new THREE.Vector3());
  PV.fit = { h: sz.y, w: Math.max(sz.x, sz.z), cy: (bx.min.y + bx.max.y) / 2 };
}
function pvSync(now) {
  clearTimeout(pvT);
  pvT = setTimeout(() => {
    if (!ED.editor.vm) return;
    try {
      const p = new Brain(compileProject(ED.projectJSON()), 1).paint();
      const lk = p.look && Object.keys(p.look).length ? p.look : null, key = JSON.stringify(lk);
      $('pvName').textContent = (lk && lk.name) || '';
      if (key !== pvKey) { const first = pvKey === null; pvKey = key; pvSetMech(lk); if (!first || lk) { S.look = lk; save(); } }
    } catch (e) { console.warn(e); }
  }, now ? 0 : 350);
}
function pvFrame(dt) {
  if (!PV || !PV.mech || innerWidth < 900) return;
  const c = PV.r.domElement, w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return;
  if (w !== PV.w || h !== PV.h) { PV.w = w; PV.h = h; PV.r.setSize(w, h, false); PV.cam.aspect = w / h; PV.cam.updateProjectionMatrix(); }
  PV.mech.update(dt);
  if (PV.drag == null) PV.ang += dt * 0.35;
  const f = PV.fit || { h: 2.4, w: 2, cy: 1.1 }, t = Math.tan(PV.cam.fov * Math.PI / 360);
  const d = Math.max(f.h * 0.56 / t, f.w * 0.5 / (t * PV.cam.aspect)) + f.w * 0.15;
  PV.cam.position.set(Math.sin(PV.ang) * d, f.cy + f.h * 0.12, Math.cos(PV.ang) * d); PV.cam.lookAt(0, f.cy, 0);
  PV.r.render(PV.sc, PV.cam);
}

/* ================= 對戰結果 ================= */
function finishBattle() {
  const res = B.res, win = res.winner === 0, ctx = B.ctx, wname = res.winner === 0 ? B.a.name : B.b.name;
  tags.forEach(t => t.style.display = 'none'); bubs.forEach(t => t.style.display = 'none');
  let title = (ctx.event || ctx.replay || ctx.cup) ? `${wname} 獲勝` : win ? '勝利' : '落敗', extra = '';
  if (ctx.pvp) extra = `<p style="font-family:var(--hud);font-size:18px">積分 ${Math.round(ctx.rating)}（<span class="${ctx.delta >= 0 ? 'win' : 'lose'}">${ctx.delta >= 0 ? '+' : ''}${ctx.delta}</span>）</p>`;
  let newPart = null;
  if (ctx.test) {
    const i = TRAINING.findIndex(t => t.npc === ctx.npc);
    if (win && i >= 0 && !S.cleared.includes(ctx.npc) && !clearWin(res)) extra += '<p style="color:#c4d0de">這次是抽籤贏的，再改改程式，真的打贏才算過關。</p>';
    if (clearWin(res) && i >= 0 && !S.cleared.includes(ctx.npc)) { S.cleared.push(ctx.npc); newPart = TRAINING[i]; save(500); upload(true); extra += `<p style="color:var(--ok)">第 ${i + 1} 關過關！裝上新零件：${esc(newPart.part)}</p>`; }
    if (ctx.err) extra += `<p class="bad">${esc(ctx.err)}</p>`;
    else if (ctx.notes && ctx.notes.length) extra += `<p class="bad">${esc(ctx.notes[0])}</p>`;
    if (!win && i >= 0 && !S.cleared.includes(ctx.npc)) extra += `<p style="color:#c4d0de">提示：${esc(TRAINING[i].tip)}</p>`;
  }
  const last = res.rounds[res.rounds.length - 1];
  const how = { steps: '<p>最後一局生命一樣，積木跑得比較少的一方獲勝。</p>', coin: '<p>最後一局完全打平，用抽籤決定。</p>', hp: '<p>最後一局時間到，生命比較多的一方獲勝。</p>', double: '<p>兩台同時倒下，受傷比較輕的一方獲勝。</p>' }[last.by] || '';
  const body = `<div class="cmp"><div>${esc(B.a.name)}</div><div></div><div>${esc(B.b.name)}</div><b>${res.wins[0]}</b><span>局數</span><b>${res.wins[1]}</b><b>${res.avg_steps[0]}</b><span>每回合積木數</span><b>${res.avg_steps[1]}</b></div>${how}${extra}`;
  const home = () => newPart ? enterHangar(() => installAnim(newPart.slot, () => { mode = 'hangar'; renderHangar(); toast(`裝上了${newPart.part}！`); })) : enterHangar();
  const btns = ctx.test ? [['回去改程式', () => openCode()], ['再看一次', () => playBattle(Object.assign({}, B, { ctx }))], ['回機庫', home]]
    : ctx.cup ? [['回練習盃', () => openCup(true)]] : ctx.event ? [['回賽程', () => openEvents(ctx.event)]]
    : ctx.pvp ? [['再配對一場', () => pvpGo()], ['回 PVP', () => openPvp()], ['回機庫', enterHangar]] : ctx.replay ? [['回 PVP', () => openPvp()]] : [['回機庫', enterHangar]];
  showBanner(ctx.label || (ctx.pvp ? 'PVP' : ctx.test ? '試跑' : 'BATTLE RESULT'), title, body, btns);
}
/* ================= 對戰 ================= */
let B = null; // 目前播放中的對戰
const blue = beam(0x52f6ff), red = beam(0xff6b4a);
const fighters = [null, null];
function playBattle(b) {
  B = Object.assign(b, { r: 0, t: 0, playing: true, speed: 1, fxDone: -1, end: 0 });
  mode = 'battle'; hangar.visible = false; arena.visible = true;
  layer('hangar', false); layer('cup', false); layer('battle');
  $('battle').querySelector('.top').style.visibility = ''; $('battle').querySelector('.ctl').style.visibility = '';
  $('bPause').hidden = $('bSpeed').hidden = !!b.live; $('bSkip').textContent = b.live ? '離開直播' : '跳到結果';
  $('bPause').textContent = '暫停'; $('bSpeed').textContent = '速度 1×'; layer('pvp', false); layer('events', false);
  fighters.forEach(f => f && f !== hero && f.dispose());
  hero.root.removeFromParent();
  const A = makeMech(TPL, b.a.palette), Bm = makeMech(TPL, b.b.palette);
  [A, Bm].forEach((m, i) => { arena.add(m.root); SLOTS.forEach(s => m.setInstalled(s, (i ? b.b.ranks : b.a.ranks)[s] ? 1 : 0)); });
  fighters[0] = A; fighters[1] = Bm;
  $('nA').innerHTML = `${esc(b.a.name)} <small>${Object.keys(b.a.ranks).length}/6 零件</small>`;
  $('nB').innerHTML = `<small>${esc(b.b.desc || '')}</small> ${esc(b.b.name)}`;
  const chips = rk => SLOTS.map(s => `<span data-s="${s}" class="${rk[s] ? 'has' : ''}">${SHORT[s]}</span>`).join('');
  $('mA').innerHTML = chips(b.a.ranks); $('mB').innerHTML = chips(b.b.ranks);
  hideBanner(); loadRound(0);
}
/* 直播：依伺服器時間決定現在該播到哪一局、哪一回合，所有觀眾看到同一個瞬間 */
function liveSeek() {
  const el = (serverNow() - B.live.start) / 1000, rs = B.res.rounds;
  B.waiting = el < 0 ? -el : 0;
  if (el < 0) { if (B.r !== 0) loadRound(0); B.t = 0; B.end = 0; return; }
  let acc = 0;
  for (let r = 0; r < rs.length; r++) {
    const n = rs[r].turns.length, d = n + 2;
    if (el < acc + d || r === rs.length - 1) {
      if (B.r !== r) loadRound(r);
      const x = el - acc;
      if (x < n) { B.t = x; B.end = 0; } else { B.t = n; B.end = Math.min(2.5, x - n + 0.001); }
      if (r === rs.length - 1 && x >= n + 2 && !B.shown) { B.shown = 1; B.end = 3; finishBattle(); }
      return;
    }
    acc += d;
  }
}
function leaveLive() { }
function loadRound(i) { B.r = i; B.t = 0; B.fxDone = -1; B.end = 0; fighters.forEach(f => Object.assign(f.pose, { ko: 0, hit: 0 })); clearFx(); }
const R = () => B.res.rounds[B.r];
$('bPause').onclick = () => { B.playing = !B.playing; $('bPause').textContent = B.playing ? '暫停' : '繼續'; };
$('bSpeed').onclick = () => { B.speed = B.speed === 1 ? 2 : B.speed === 2 ? 4 : 1; $('bSpeed').textContent = `速度 ${B.speed}×`; };
$('bSkip').onclick = () => { if (B && B.live) return openEvents(B.ctx.event); B.r = B.res.rounds.length - 1; B.t = R().turns.length; B.end = 3; finishBattle(); };
function snap(k) {
  const r = R();
  if (k <= 0) return { p: [0, 1].map(i => ({ pos: r.start[i], hp: r.max_hp[i], en: 3 })), orb: null };
  const tr = r.turns[k - 1]; return { p: tr.p.map(x => ({ pos: x.pos, hp: x.hp, en: x.en })), orb: tr.orb };
}
const fxEls = [];
function clearFx() { fxEls.splice(0).forEach(e => e.remove()); }
function proj(v) { const p = v.clone().project(cam); return { x: (p.x + 1) / 2 * innerWidth, y: (1 - p.y) / 2 * innerHeight }; }
function pop(i, text, color, dy = 0) {
  const q = proj(fighters[i].root.position.clone().add(new THREE.Vector3(0, 2.7 + dy, 0)));
  const el = document.createElement('div'); el.className = 'fx'; el.textContent = text; el.style.color = color; el.style.left = q.x + 'px'; el.style.top = q.y + 'px';
  $('fxLayer').appendChild(el); fxEls.push(el); setTimeout(() => el.remove(), 1100);
}
const bubs = [0, 1].map(() => { const d = document.createElement('div'); d.className = 'bub'; d.style.display = 'none'; $('fxLayer').appendChild(d); return d; });
const tags = [0, 1].map(() => { const d = document.createElement('div'); d.className = 'act'; d.style.display = 'none'; $('fxLayer').appendChild(d); return d; });
const pips = (el, n, max) => { el.innerHTML = Array.from({ length: max }, (_, i) => `<span class="${i < n ? 'on' : ''}"></span>`).join(''); };

function stepBattle(dt) {
  if (B.live) liveSeek();
  const n = R().turns.length;
  if (!B.live && B.playing && B.end === 0) { B.t = Math.min(n, B.t + dt * B.speed / 1.0); if (B.t >= n) B.end = 0.001; }
  if (!B.live && B.end > 0 && B.end < 3) { B.end += dt * B.speed; if (B.end > 2) { if (B.r + 1 < B.res.rounds.length) loadRound(B.r + 1); else { B.end = 3; finishBattle(); } } }
  const k = Math.min(n, Math.floor(B.t)), f = B.t - k, done = B.t >= n;
  const cur = k < n ? k + 1 : n, A = snap(cur - 1), Bs = snap(cur), tr = R().turns[cur - 1];
  const mv = done ? 1 : ease(f / 0.35);
  // 先算兩台的位置，再保持最小間距，避免肉搏時穿模
  const bx = [0, 1].map(i => X(A.p[i].pos + (Bs.p[i].pos - A.p[i].pos) * mv));
  const side = bx[1] >= bx[0] ? 1 : -1;
  const REST = 2.3, MINGAP = 1.75;
  if ((bx[1] - bx[0]) * side < REST) { const m = (bx[0] + bx[1]) / 2; bx[0] = m - side * REST / 2; bx[1] = m + side * REST / 2; }
  const fx = [0, 1].map(i => {
    const a = tr ? tr.p[i].act : 'idle', d = i === 0 ? side : -side;
    let o = 0;
    if (a === 'punch') o += d * (ease((f - 0.25) / 0.2) * (1 - ease((f - 0.5) / 0.12)) + ease((f - 0.5) / 0.1) * (1 - ease((f - 0.8) / 0.2))) * 0.45;
    if (tr && tr.p[i].dmg > 0 && f > 0.55 && f < 0.75 && !done) o -= d * Math.sin((f - 0.55) * 14) * 0.08;
    return bx[i] + o;
  });
  if ((fx[1] - fx[0]) * side < MINGAP) { const m = (fx[0] + fx[1]) / 2; fx[0] = m - side * MINGAP / 2; fx[1] = m + side * MINGAP / 2; }
  fighters.forEach((F, i) => {
    const x = fx[i], dir = i === 0 ? side : -side;
    F.root.position.set(x, 0, 0);
    F.root.rotation.y = dir > 0 ? Math.PI / 2 - 0.4 : -Math.PI / 2 + 0.4;
    const a = tr ? tr.p[i].act : 'idle', moving = !done && f < 0.38 && A.p[i].pos !== Bs.p[i].pos;
    const af = done ? 0 : ease((f - 0.3) / 0.22) * (1 - ease((f - 0.8) / 0.2));
    const P = F.pose, sm = (k2, v, s = 10) => P[k2] += (v - P[k2]) * Math.min(1, dt * s);
    sm('walk', moving ? 1 : 0); if (moving) P.walkT += dt * 9 * B.speed;
    sm('boost', moving && Math.abs(Bs.p[i].pos - A.p[i].pos) > 1 ? 1 : moving ? 0.35 : 0);
    sm('aim', a === 'laser' && !done && f > 0.15 && f < 0.85 ? 1 : 0, 8);
    P.melee = a === 'punch' ? ease((f - 0.25) / 0.2) * (1 - ease((f - 0.5) / 0.12)) : 0;
    P.slash = a === 'punch' ? ease((f - 0.5) / 0.1) * (1 - ease((f - 0.8) / 0.2)) : 0;
    P.guard = a === 'shield' ? af : 0;
    P.charge = a === 'charge' ? af : 0;
    const hurt = tr && tr.p[i].dmg > 0 && f > 0.55 && !done;
    sm('hit', hurt && f < 0.75 ? 1 : 0, 14);
    const ko = done && Bs.p[i].hp === 0; sm('ko', ko ? 1 : 0, 3);
    F.update(dt);
    // 雷射
    const bm = i ? red : blue, show = a === 'laser' && !done ? ease((f - 0.42) / 0.06) * (1 - ease((f - 0.7) / 0.1)) : 0;
    if (show > 0) {
      F.root.updateMatrixWorld(true);
      const m0 = F.muzzle(), blocked = tr.p[1 - i].hit === 'blocked';
      const tgt = fighters[1 - i].root.position.clone().add(new THREE.Vector3(blocked ? -dir * 1.15 : 0, 1.45, 0));
      bm.set(m0, tgt, show);
    } else bm.set(new THREE.Vector3(), new THREE.Vector3(0, 0.01, 0), 0);
  });
  const orbPos = done ? Bs.orb : (f < 0.6 ? A.orb : Bs.orb);
  orb.visible = orbPos !== null && orbPos !== undefined;
  if (orb.visible) { orb.position.set(X(orbPos), 0.6 + Math.sin(clock * 3) * 0.1, 0); orb.rotation.y += dt * 2; }
  cellMarks.forEach((c, i) => c.material.opacity = orb.visible && i === orbPos ? 0.16 + Math.sin(clock * 4) * 0.06 : 0);
  if (tr && !done && f >= 0.55 && B.fxDone < cur) {
    B.fxDone = cur;
    tr.p.forEach((p, i) => {
      const at = fighters[i].root.position.clone().add(new THREE.Vector3(0, 1.3, 0));
      const H = { parry: ['反擊！', '#8fe9ff'], blocked: ['護盾擋下', '#8fe9ff'], miss: ['落空', '#8a9bb0'], dodge: ['閃避！', '#4dff9a'], first: ['被搶先一步', '#ffb020'] }[p.hit];
      if (p.note) pop(i, p.note, '#c9d6e6', 0.55);
      if (H) { pop(i, H[0], H[1]); if (p.hit === 'parry' || p.hit === 'blocked') burst(at, 26, 0x8fe9ff); }
      if (p.dmg) { burst(at, 30, p.hit === 'laser' ? fighters[1 - i].palette.glow : 0xffd9a0); setTimeout(() => pop(i, (p.fx && p.fx.includes('crit') ? '爆擊 ' : '') + '-' + p.dmg, p.hit === 'recoil' ? '#ffb020' : '#ff4d6d', 0.3), p.hit === 'recoil' ? 250 : 0); }
    });
    if (tr.got !== null) { pop(tr.got, '+3 能量', '#ffd23f'); burst(fighters[tr.got].root.position.clone().add(new THREE.Vector3(0, 0.6, 0)), 30, 0xffd23f); }
  }
  // HUD
  const H = (done || f > 0.6) ? Bs : A, mh = R().max_hp;
  $('hpA').style.transform = `scaleX(${H.p[0].hp / mh[0]})`; $('hpB').style.transform = `scaleX(${H.p[1].hp / mh[1]})`;
  pips($('enA'), H.p[0].en, R().en_max || 6); pips($('enB'), H.p[1].en, R().en_max || 6);
  const w = [0, 0]; for (let q = 0; q < (done ? B.r + 1 : B.r); q++) w[B.res.rounds[q].winner]++;
  $('score').textContent = `${w[0]} : ${w[1]}`;
  $('tn').textContent = B.waiting > 0 ? `${B.ctx.label || ''}・${Math.ceil(B.waiting)} 秒後開打` : `${B.ctx.label ? B.ctx.label + '・' : ''}${B.live ? '● 直播・' : ''}第 ${B.r + 1} 局・第 ${cur} / ${n} 回合`;
  if (tr) {
    [0, 1].forEach(i => {
      const used = new Set((tr.p[i].used || []).map(u => FUNC2SLOT[u]));
      document.querySelectorAll(`#m${i ? 'B' : 'A'} span`).forEach(s => s.classList.toggle('use', !done && used.has(s.dataset.s)));
      $(i ? 'cB' : 'cA').textContent = `本回合跑了 ${tr.p[i].steps} 塊積木${tr.p[i].err ? '・⚠ ' + tr.p[i].err : ''}`;
      const q = proj(fighters[i].root.position.clone().add(new THREE.Vector3(0, 2.6, 0))), q2 = proj(fighters[i].root.position.clone().add(new THREE.Vector3(0, -0.1, 2)));
      const say = tr.p[i].say; bubs[i].style.display = say && !done ? '' : 'none'; if (say) { bubs[i].textContent = say; bubs[i].style.left = q.x + 'px'; bubs[i].style.top = q.y + 'px'; }
      tags[i].style.display = done ? 'none' : ''; tags[i].textContent = ACT[tr.p[i].act]; tags[i].style.left = q2.x + 'px'; tags[i].style.top = q2.y + 'px'; tags[i].style.color = i ? '#ffb3a3' : '#9ff0f8';
    });
  }
}
function showBanner(hd, t, html, btns) {
  $('bnHd').textContent = hd; $('bnT').textContent = t; $('bnP').innerHTML = html;
  $('bnRow').innerHTML = ''; btns.forEach(([label, fn], i) => { const b = document.createElement('button'); b.className = 'btn' + (i === 0 ? ' hot' : ''); b.textContent = label; b.onclick = fn; $('bnRow').appendChild(b); });
  $('banner').classList.add('on');
}
function hideBanner() { $('banner').classList.remove('on'); }


/* ================= 練習盃（電腦對手） ================= */
let CUP = null;
const CUP_NPCS = ['t1', 'rush', 'shield', 'reader', 'sniper', 'gale', 'brute'];
$('cupBtn').onclick = () => openCup();
$('cupBack').onclick = () => enterHangar();
function myIR() { const proj = edReady ? ED.projectJSON() : (PROJECT || STARTER); return proj ? compileProject(proj) : null; }
async function openCup(keep) {
  closeAll(); mode = 'cup'; B = null; hangar.visible = true; arena.visible = false; layer('cup');
  if (!STARTER) STARTER = await (await fetch('/projects/starter.json')).text();
  if (!keep || !CUP) runCup(); else drawCup();
}
function runCup() {
  const ir = myIR(); if (!ir || !ir.turn.length) { $('cupMsg').textContent = '先寫好「當回合開始」的程式。'; $('brk').innerHTML = ''; return; }
  const seed0 = 1 + Math.floor(Math.random() * 9999);
  let rnd = seed0; const rand = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
  const order = ['me'].concat(CUP_NPCS).sort(() => rand() - 0.5);
  CUP = { M: [], champ: null };
  const spec = k => k === 'me' ? { ir } : { npc: k };
  const full = Object.fromEntries(SLOTS.map(s => [s, 1]));
  const meta = k => k === 'me' ? { name: pilotName(), palette: look(), ranks: parts() } : { name: NPCS[k].name, desc: NPCS[k].desc, palette: 'crimson', ranks: full };
  const M = CUP.M;
  const play = (a, b, label, key) => {
    if (b === 'me') [a, b] = [b, a];
    const r = battle(spec(a), spec(b), seed0 + M.length * 7);
    const m = { a, b, res: r, label, key, win: r.winner === 0 ? a : b, lose: r.winner === 0 ? b : a, am: meta(a), bm: meta(b) };
    M.push(m); return m;
  };
  const w1 = [0, 1, 2, 3].map(i => play(order[i * 2], order[i * 2 + 1], `勝部第一輪 ${i + 1}`, 'w1'));
  const w2 = [0, 1].map(i => play(w1[i * 2].win, w1[i * 2 + 1].win, `勝部準決賽 ${i + 1}`, 'w2'));
  const wf = play(w2[0].win, w2[1].win, '勝部決賽', 'w3');
  const l1 = [0, 1].map(i => play(w1[i * 2].lose, w1[i * 2 + 1].lose, `敗部第一輪 ${i + 1}`, 'l1'));
  const l2 = [0, 1].map(i => play(l1[i].win, w2[1 - i].lose, `敗部第二輪 ${i + 1}`, 'l2'));
  const l3 = play(l2[0].win, l2[1].win, '敗部第三輪', 'l3');
  const lf = play(l3.win, wf.lose, '敗部決賽', 'l4');
  const gf = play(wf.win, lf.win, '總決賽', 'g1');
  CUP.champ = gf.win;
  if (gf.win === lf.win) CUP.champ = play(gf.a, gf.b, '總決賽加賽', 'g2').win;
  drawCup();
}
function nm(k) { return k === 'me' ? pilotName() : NPCS[k].name; }
function drawCup() {
  const M = CUP.M, by = key => M.map((m, i) => [m, i]).filter(([m]) => m.key === key);
  const card = ([m, i]) => { const row = (k, w) => `<div class="r ${m.win === k ? 'w' : 'l'} ${k === 'me' ? 'me' : ''}"><span>${esc(nm(k))}</span><i>${m.res.wins[w]}</i></div>`; return `<button class="mt" data-i="${i}">${row(m.a, 0)}${row(m.b, 1)}<div class="t">${esc(m.label)}</div></button>`; };
  const col = (t, k) => `<div class="col"><small>${t}</small>${by(k).map(card).join('')}</div>`;
  $('brk').innerHTML = `<div class="lane"><h3>勝部</h3>${col('第一輪', 'w1')}${col('準決賽', 'w2')}${col('勝部決賽', 'w3')}${col('總決賽', 'g1')}${by('g2').length ? col('加賽', 'g2') : ''}</div><div class="lane"><h3>敗部</h3>${col('第一輪', 'l1')}${col('第二輪', 'l2')}${col('第三輪', 'l3')}${col('敗部決賽', 'l4')}</div>`;
  const lose = M.filter(m => m.lose === 'me').length, win = M.filter(m => m.win === 'me').length;
  $('cupMsg').innerHTML = CUP.champ ? `冠軍：<b style="color:var(--or)">${esc(nm(CUP.champ))}</b>　你的機甲 ${win} 勝 ${lose} 敗${CUP.champ === 'me' ? '，奪下冠軍！' : '。'}` : '';
}
$('brk').onclick = e => { const b = e.target.closest('.mt'); if (!b) return; const m = CUP.M[+b.dataset.i]; playBattle({ res: m.res, a: m.am, b: m.bm, key: null, ctx: { cup: true, label: m.label } }); };
function closeAll() { ['hangar', 'battle', 'cup', 'pvp', 'events', 'code', 'award'].forEach(k => layer(k, false)); hideBanner(); }
const fmtT = t => { if (!t) return ''; const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const FULL = () => Object.fromEntries(SLOTS.map(s => [s, 1]));

/* ================= PVP ================= */
$('pvpBtn').onclick = () => openPvp();
$('evBtn').onclick = () => openEvents();
async function openPvp() {
  closeAll(); mode = 'pvp'; B = null; hangar.visible = true; arena.visible = false; layer('pvp');
  $('pvpGo').disabled = !(LO && LO.ready);
  $('pvpNote').textContent = LO && LO.ready ? '' : '先在「寫程式」按「上傳機甲」才能配對。';
  await refreshPvp();
}
async function refreshPvp() {
  try {
    const [b, h] = await Promise.all([api('board'), api('pvp/history')]);
    const meRow = b.rows.find(r => r.id === USER.id);
    $('pvpMe').textContent = meRow ? `我的積分 ${Math.round(meRow.rating)}・第 ${b.rows.indexOf(meRow) + 1} 名` : '';
    $('pvpBoard').innerHTML = '<tr><th>#</th><th>駕駛員</th><th>班級</th><th class="num">積分</th><th class="num">勝／場</th></tr>' + (b.rows.map((r, i) => `<tr class="${r.id === USER.id ? 'me' : ''}"><td>${i + 1}</td><td>${esc(r.name)}</td><td>${esc(r.cls || '')}</td><td class="num">${Math.round(r.rating)}</td><td class="num">${r.wins}／${r.games}</td></tr>`).join('') || '<tr><td colspan="5" style="color:var(--mute)">還沒有人打過 PVP</td></tr>');
    $('pvpHist').innerHTML = '<tr><th>時間</th><th>對手</th><th>結果</th><th class="num">積分</th><th></th></tr>' + (h.rows.map(r => {
      const iamA = r.a === USER.id, opp = iamA ? (r.npc ? (NPCS[r.npc] ? NPCS[r.npc].name + '（電腦）' : r.npc) : r.bn) : r.an + '（向你挑戰）';
      const won = iamA ? r.winner === 0 : r.winner === 1, d = iamA ? r.delta : -r.delta;
      return `<tr><td>${fmtT(r.done_at)}</td><td>${esc(opp)}</td><td class="${won ? 'win' : 'lose'}">${won ? '勝' : '敗'} ${iamA ? r.wins_a : r.wins_b}:${iamA ? r.wins_b : r.wins_a}</td><td class="num ${d >= 0 ? 'win' : 'lose'}">${d >= 0 ? '+' : ''}${d}</td><td><button class="btn ghost sm" data-rp="${r.id}">重播</button></td></tr>`;
    }).join('') || '<tr><td colspan="5" style="color:var(--mute)">還沒有對戰紀錄</td></tr>');
  } catch (e) { toast(e.message, 4000); }
}
$('pvpBack').onclick = () => enterHangar();
$('pvpHist').onclick = e => { const b = e.target.closest('[data-rp]'); if (b) replayPvp(+b.dataset.rp); };
$('pvpGo').onclick = () => pvpGo();
async function pvpGo() {
  if (!(LO && LO.ready)) return toast('先在「寫程式」按「上傳機甲」');
  $('pvpGo').disabled = true; $('pvpGo').textContent = '配對中…';
  try {
    const d = await api('pvp/start', {});
    const res = battle({ ir: d.me.ir }, d.npc ? { npc: d.npc } : { ir: d.opp.ir }, d.seed);
    const f = await api('pvp/finish', { id: d.id, winner: res.winner, wins: res.wins, steps: res.avg_steps });
    LO.rating = f.rating; LO.games++; if (res.winner === 0) LO.wins++;
    const bm = d.npc ? { name: NPCS[d.npc].name, desc: '電腦機甲', palette: 'crimson', ranks: FULL() } : { name: (d.opp.look && d.opp.look.name) || d.opp.name, desc: `積分 ${Math.round(d.opp.rating)}`, palette: d.opp.look || 'crimson', ranks: FULL() };
    playBattle({ res, a: { name: pilotName(), palette: d.me.look || look(), ranks: parts() }, b: bm, key: null, ctx: { pvp: true, delta: f.delta, rating: f.rating } });
  } catch (e) { toast(e.message, 4500); }
  $('pvpGo').disabled = !(LO && LO.ready); $('pvpGo').textContent = '配對對手';
}
async function replayPvp(id) {
  try {
    const d = await api('pvp/replay?id=' + id), m = d.match;
    const res = battle({ ir: d.a.ir }, m.npc ? { npc: m.npc } : { ir: d.b.ir }, m.seed);
    const bm = m.npc ? { name: NPCS[m.npc].name, desc: '電腦機甲', palette: 'crimson', ranks: FULL() } : { name: d.b.name, palette: d.b.look || 'crimson', ranks: FULL() };
    playBattle({ res, a: { name: d.a.name, palette: d.a.look || 'hero', ranks: FULL() }, b: bm, key: null, ctx: { replay: true, label: 'PVP 重播' } });
  } catch (e) { toast(e.message, 4000); }
}
/* ================= 正式賽事（觀戰） ================= */
let EV = null, evTimer = null, evTick = null;
async function openEvents(id) {
  closeAll(); mode = 'events'; B = null; hangar.visible = true; arena.visible = false; layer('events');
  await loadEvent(id);
  clearInterval(evTimer); evTimer = setInterval(() => { if (mode === 'events') loadEvent(EV && EV.event.id, true); else clearInterval(evTimer); }, 5000);
  clearInterval(evTick); evTick = setInterval(() => { if (mode === 'events' && EV) renderEvMsg(); else if (mode !== 'events') clearInterval(evTick); }, 1000);
}
async function loadEvent(id, quiet) {
  try {
    if (!id) {
      const l = await api('events');
      if (!l.rows.length) { EV = null; $('evAward').hidden = true; $('evTitle').textContent = '正式賽事'; $('evMsg').textContent = '目前沒有正式賽事。'; $('evLive').innerHTML = ''; $('evBrk').innerHTML = ''; return; }
      id = l.rows[0].id;
    }
    EV = await api('event?id=' + id); renderEvent();
    if (EV.event.status === 'done' && EV.event.data.placements && mode === 'events' && !awSeen(EV.event.id)) startAward(EV.event.id);
  } catch (e) { if (!quiet) toast(e.message, 4000); }
}
const evName = id => (EV && EV.event.data.names && EV.event.data.names[id]) || (id ? '#' + id : '輪空');
function renderEvMsg() {
  const d = EV.event.data, t = serverNow(), me = USER.id;
  let msg = '';
  if (EV.event.status === 'done') msg = (d.champion ? `賽事結束，冠軍：<b style="color:var(--or)">${esc(evName(d.champion))}</b>` : '賽事結束');
  else if (d.next_at && d.next_at > t) { const s = Math.ceil((d.next_at - t) / 1000); msg = `${esc(d.next_label || '下一輪')}：<b style="color:var(--or)">${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</b> 後開打，現在可以修改機甲。`; }
  else msg = d.phase_text ? esc(d.phase_text) : '賽事進行中';
  if (d.players && d.players.includes(me) && EV.event.status === 'done' && d.placements && d.placements[me]) msg += `<br><span style="font-size:14px;color:var(--cy)">你的名次：第 ${d.placements[me]} 名（共 ${d.players.length} 位）</span>`;
  else if (d.players && d.players.includes(me)) {
    const out = (d.out || []).includes(me);
    msg += `<br><span style="font-size:14px;color:${out ? 'var(--mute)' : 'var(--cy)'}">${out ? '你已淘汰，可以繼續觀戰。' : '你在賽程中，加油！'}</span>`;
  } else if (EV.event.status !== 'done') msg += '<br><span style="font-size:14px;color:var(--mute)">你不在這次的參賽名單中。</span>';
  $('evMsg').innerHTML = msg; $('evAward').hidden = !(EV.event.status === 'done' && d.placements);
}
function renderEvent() {
  const ev = EV.event, d = ev.data, t = serverNow(), me = USER.id;
  $('evTitle').textContent = ev.name;
  renderEvMsg();
  const live = EV.matches.filter(m => m.start_at && m.start_at <= t + 15000 && t < m.start_at + (m.dur || 0) && m.a && m.b);
  $('evLive').innerHTML = live.map(m => `<button class="room" data-k="${esc(m.mkey)}"><b><span class="dot"></span>${esc(m.label)}${m.start_at > t ? '（即將開打）' : '・直播中'}</b><small>${esc(evName(m.a))} vs ${esc(evName(m.b))}</small></button>`).join('');
  const by = {}; EV.matches.forEach(m => { const r = m.mkey.split('-')[0]; (by[r] = by[r] || []).push(m); });
  const card = m => {
    const done = m.winner != null, isLive = live.includes(m), mine = m.a === me || m.b === me;
    const row = (id, side) => `<div class="r ${done ? (m.winner === side ? 'w' : 'l') : ''} ${id === me ? 'me' : ''}"><span>${esc(id ? evName(id) : (done || m.a || m.b ? '輪空' : '待定'))}</span><i>${done ? (m.winner === side ? '勝' : '') : ''}</i></div>`;
    return `<button class="mt ${isLive ? 'live' : ''} ${mine ? 'mine' : ''} ${!m.start_at ? 'wait' : ''}" data-k="${esc(m.mkey)}">${row(m.a, 0)}${row(m.b, 1)}<div class="t">${esc(m.label)}${isLive ? '・● 直播' : ''}</div></button>`;
  };
  const lane = (title, keys) => keys.length ? `<div class="lane"><h3>${title}</h3>${keys.map(k => `<div class="col"><small>${esc((d.rounds || []).find(r => r.key === k)?.label || k)}</small>${by[k].sort((a, b) => a.mkey.localeCompare(b.mkey, undefined, { numeric: true })).map(card).join('')}</div>`).join('')}</div>` : '';
  const ks = Object.keys(by).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  $('evBrk').innerHTML = lane('勝部', ks.filter(k => k[0] === 'W')) + lane('敗部', ks.filter(k => k[0] === 'L')) + lane('決賽', ks.filter(k => k[0] === 'G'));
}
$('evBack').onclick = () => enterHangar();
$('evAward').onclick = () => { if (EV) startAward(EV.event.id); };
$('events').onclick = e => { const b = e.target.closest('[data-k]'); if (b && EV) watchMatch(EV.event.id, b.dataset.k); };
async function watchMatch(eid, k) {
  const m0 = EV && EV.matches.find(m => m.mkey === k);
  if (!m0 || !m0.start_at) return toast('這場還沒排定時間');
  if (!m0.a || !m0.b) return toast('這場是輪空，直接晉級');
  if (m0.start_at > serverNow() + 15000) return toast('這場還沒開始');
  try {
    const d = await api(`event/match?id=${eid}&k=${encodeURIComponent(k)}`), m = d.match, R0 = m.result;
    const live = serverNow() < m.start_at + (m.dur || 0) ? { start: m.start_at } : null;
    playBattle({ res: R0.res, a: R0.a, b: R0.b, key: null, live, ctx: { event: eid, label: m.label } });
  } catch (e) { toast(e.message, 4000); }
}

/* ================= 頒獎典禮 ================= */
const stage = new THREE.Group(); scene.add(stage); stage.visible = false;
const PODX = [0, -2.7, 2.7], PODH = [1.2, 0.8, 0.55], MEDAL = [0xffc83a, 0xd6e0ee, 0xdc8442], MEDAL_CSS = ['#ffc83a', '#d6e0ee', '#e0894a'], PLACE_TXT = ['冠軍', '亞軍', '季軍'];
const AWS = { beams: [], spots: [], names: [], halo: null, pillar: null, screen: null };
function txtCanvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
const beamAlpha = txtCanvas(4, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#fff'); gr.addColorStop(0.7, '#777'); gr.addColorStop(1, '#333'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
{
  const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 96), new THREE.MeshStandardMaterial({ map: T('g_c.jpg', 1, [10, 10]), normalMap: T('g_n.jpg', 0, [10, 10]), color: 0x2a3038, metalness: 0.9, roughness: 0.32 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; stage.add(floor);
  [[4.4, 0xffc83a], [6.6, 0x52f6ff], [9.2, 0xff6b4a]].forEach(([r, c]) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.03, 6, 160), glowM(c, 1.8)); m.rotation.x = Math.PI / 2; m.position.y = 0.012; stage.add(m); });
  const steel = new THREE.MeshStandardMaterial({ color: 0x1c222b, metalness: 0.85, roughness: 0.35 });
  for (let i = 0; i < 3; i++) {
    const h = PODH[i], g = new THREE.Group(); g.position.x = PODX[i]; stage.add(g);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, h, 1.8), steel); body.position.y = h / 2; body.castShadow = body.receiveShadow = true; g.add(body);
    const topM = new THREE.MeshStandardMaterial({ color: MEDAL[i], metalness: 0.9, roughness: 0.3, emissive: MEDAL[i], emissiveIntensity: 0.08 });
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.05, 1.84), topM); cap.position.y = h; cap.receiveShadow = true; g.add(cap);
    for (const [w, d, x, z] of [[2.16, 0.04, 0, 0.92], [2.16, 0.04, 0, -0.92], [0.04, 1.86, 1.07, 0], [0.04, 1.86, -1.07, 0]]) { const e = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), glowM(MEDAL[i], 1.5)); e.position.set(x, h + 0.03, z); g.add(e); }
    for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.BoxGeometry(0.04, h, 0.04), glowM(MEDAL[i], 1.4)); e.position.set(s * 1.05, h / 2, 0.9); g.add(e); }
    const ph = Math.min(0.9, h * 0.82), num = txtCanvas(512, 256, (c, w, hh) => {
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.shadowColor = MEDAL_CSS[i]; c.shadowBlur = 24; c.fillStyle = MEDAL_CSS[i];
      c.font = '700 190px "Chakra Petch",sans-serif'; c.fillText(String(i + 1), w * 0.36, hh / 2 + 8);
      c.font = '900 64px "Noto Sans TC",sans-serif'; c.fillText(PLACE_TXT[i], w * 0.7, hh / 2 + 4);
    });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(ph * 2, ph), new THREE.MeshBasicMaterial({ map: num, transparent: true, toneMapped: false })); plate.position.set(0, h / 2, 0.905); g.add(plate);
  }
  for (let i = 0; i < 9; i++) { const x = (i - 4) * 2.3, hh = 5 + (4 - Math.abs(i - 4)) * 0.9; const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, hh, 0.1), glowM(i % 2 ? 0x52f6ff : 0xffb020, 1.5)); p.position.set(x, hh / 2, -7 + Math.abs(i - 4) * 0.5); stage.add(p); }
  AWS.screen = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshBasicMaterial({ toneMapped: false })); AWS.screen.position.set(0, 7.4, -7.6); stage.add(AWS.screen);
  [[-7, 10, 3, 0x52f6ff], [-3.5, 11, 4, 0xffb020], [0, 11.5, 4.5, 0xffffff], [3.5, 11, 4, 0xff6b4a], [7, 10, 3, 0x52f6ff]].forEach(([x, y, z, c]) => {
    const geo = new THREE.CylinderGeometry(0.05, 1.0, 1, 32, 1, true); geo.translate(0, -0.5, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: c, alphaMap: beamAlpha, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    m.position.set(x, y, z); stage.add(m); AWS.beams.push({ m, o: new THREE.Vector3(x, y, z), cur: new THREE.Vector3(x * 0.3, 0, 0), want: new THREE.Vector3(), op: 0 });
  });
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.SpotLight(0xfff2dc, 0, 22, 0.33, 0.6, 1.2); sp.position.set(PODX[i] * 1.2, 9, 4.5); sp.target.position.set(PODX[i], PODH[i] + 1, 0);
    if (!i) { sp.castShadow = true; sp.shadow.mapSize.set(1024, 1024); sp.shadow.bias = -0.0001; sp.shadow.normalBias = 0.03; }
    stage.add(sp, sp.target); AWS.spots.push(sp);
  }
  stage.add(new THREE.HemisphereLight(0x8fa8c8, 0x15110c, 0.3));
  const fr = new THREE.DirectionalLight(0xdfe8ff, 0.35); fr.position.set(0, 4, 12); stage.add(fr);
  AWS.halo = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.03, 8, 64), glowM(0xffc83a, 3.2)); AWS.halo.visible = false; stage.add(AWS.halo);
  AWS.pillar = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 14, 40, 1, true), new THREE.MeshBasicMaterial({ color: 0xffc83a, alphaMap: beamAlpha, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
  AWS.pillar.position.set(0, 7 + PODH[0], 0); stage.add(AWS.pillar);
}
/* 彩帶 */
const CF_N = 700, conf = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.07, 0.12), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), CF_N);
conf.instanceMatrix.setUsage(THREE.DynamicDrawUsage); conf.frustumCulled = false; stage.add(conf);
const CF = Array.from({ length: CF_N }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), life: 0 }));
{ const cols = [0xffc83a, 0x52f6ff, 0xff6b4a, 0xffffff, 0xff8ad8, 0x4dff9a], c = new THREE.Color(); for (let i = 0; i < CF_N; i++) conf.setColorAt(i, c.setHex(cols[i % cols.length])); }
const cfDummy = new THREE.Object3D();
function confSpawn(n, f) { let k = 0; for (const c of CF) { if (c.life > 0) continue; f(c); c.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); c.w.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12); c.life = 7 + Math.random() * 4; if (++k >= n) break; } }
const confCannon = (x, dir) => confSpawn(160, c => { c.p.set(x, 0.4, 1.5 + Math.random()); c.v.set(dir * (1.5 + Math.random() * 3.5), 7 + Math.random() * 5, (Math.random() - 0.5) * 3); });
const confRain = n => confSpawn(n, c => { c.p.set((Math.random() - 0.5) * 16, 9 + Math.random() * 3, (Math.random() - 0.5) * 7 + 0.5); c.v.set((Math.random() - 0.5) * 0.6, -0.8, 0); });
function tickConf(dt) {
  CF.forEach((c, i) => {
    if (c.life > 0) {
      c.life -= dt;
      if (c.p.y > 0.03) { c.v.x *= 1 - dt * 1.4; c.v.z *= 1 - dt * 1.4; c.v.y = Math.max(c.v.y - 9 * dt, -1.3); c.p.addScaledVector(c.v, dt); c.p.x += Math.sin(clock * 3 + i) * 0.35 * dt; c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt; }
      else { c.p.y = 0.03; c.r.x = -Math.PI / 2; c.r.y = 0; }
      cfDummy.position.copy(c.p); cfDummy.rotation.copy(c.r); cfDummy.scale.setScalar(c.life > 0.6 ? 1 : c.life / 0.6);
    } else cfDummy.scale.setScalar(0);
    cfDummy.updateMatrix(); conf.setMatrixAt(i, cfDummy.matrix);
  });
  conf.instanceMatrix.needsUpdate = true;
}
/* 音效（合成，不用音檔） */
let AC = null, NOISE = null;
const sndOn = () => { try { return localStorage.getItem('sml.snd') !== '0'; } catch (e) { return true; } };
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
  if (AC.state === 'suspended') AC.resume().catch(() => {});
  if (!NOISE) { NOISE = AC.createBuffer(1, AC.sampleRate * 3, AC.sampleRate); const d = NOISE.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  return AC;
}
function sfx(kind) {
  if (!sndOn() || (AW && AW.silent)) return; const a = audio(); if (!a || a.state !== 'running') return;
  const t = a.currentTime, out = a.createGain(); out.gain.value = 0.45; out.connect(a.destination);
  const noise = (dur, type, f, q) => { const s = a.createBufferSource(); s.buffer = NOISE; const fl = a.createBiquadFilter(); fl.type = type; fl.frequency.value = f; if (q) fl.Q.value = q; const g = a.createGain(); s.connect(fl).connect(g).connect(out); s.start(t, Math.random(), dur); return { g, fl }; };
  const tone = (f, at, dur, type = 'triangle', v = 0.25) => { const o = a.createOscillator(); o.type = type; o.frequency.value = f; const g = a.createGain(); g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(v, t + at + 0.03); g.gain.exponentialRampToValueAtTime(0.001, t + at + dur); const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600; o.connect(lp).connect(g).connect(out); o.start(t + at); o.stop(t + at + dur + 0.05); };
  if (kind === 'whoosh') { const n = noise(1.2, 'bandpass', 500, 1.2); n.fl.frequency.exponentialRampToValueAtTime(2600, t + 0.9); n.g.gain.setValueAtTime(0, t); n.g.gain.linearRampToValueAtTime(0.5, t + 0.6); n.g.gain.linearRampToValueAtTime(0, t + 1.2); }
  if (kind === 'thud') { const o = a.createOscillator(), g = a.createGain(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.4); g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); o.connect(g).connect(out); o.start(t); o.stop(t + 0.55); const n = noise(0.3, 'lowpass', 900); n.g.gain.setValueAtTime(0.6, t); n.g.gain.exponentialRampToValueAtTime(0.001, t + 0.3); }
  if (kind === 'chime') { tone(784, 0.05, 1.1); tone(1175, 0.2, 1.4); }
  if (kind === 'roll') { const n = noise(2.6, 'bandpass', 1500, 0.8); for (let i = 0; i < 46; i++) { const k = i / 46, at = t + i * 0.055; n.g.gain.setValueAtTime(0.05 + k * 0.5, at); n.g.gain.exponentialRampToValueAtTime(0.02, at + 0.045); } n.g.gain.setValueAtTime(0, t + 2.6); }
  if (kind === 'fanfare') {
    const n = noise(2.4, 'highpass', 3500); n.g.gain.setValueAtTime(0.7, t); n.g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
    [[523.25, 0], [659.25, 0.13], [783.99, 0.26]].forEach(([f, at]) => tone(f, at, 0.3, 'sawtooth', 0.14));
    [523.25, 659.25, 783.99, 1046.5].forEach(f => tone(f, 0.42, 2.2, 'sawtooth', 0.09));
    [261.63, 130.81].forEach(f => tone(f, 0.42, 2.4, 'triangle', 0.22));
  }
}
/* 時間軸（秒） */
const AT = { title: 0.5, p3: 3.4, p2: 8.4, roll: 13.4, p1: 16.2, final: 22.5, end: 24.5 }, DROP = 1.4;
let AW = null;
function nameSprite(i, name) {
  const t = txtCanvas(1024, 256, (g, w, h) => {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, 'rgba(6,10,16,0)'); gr.addColorStop(0.2, 'rgba(6,10,16,.78)'); gr.addColorStop(0.8, 'rgba(6,10,16,.78)'); gr.addColorStop(1, 'rgba(6,10,16,0)');
    g.fillStyle = gr; g.fillRect(0, 40, w, 190); g.fillStyle = MEDAL_CSS[i]; g.fillRect(170, 40, w - 340, 4); g.fillRect(170, 226, w - 340, 4);
    g.font = '900 46px "Noto Sans TC",sans-serif'; g.fillText(PLACE_TXT[i], w / 2, 82);
    g.shadowColor = MEDAL_CSS[i]; g.shadowBlur = 18; g.fillStyle = '#fff'; g.font = '900 96px "Noto Sans TC",sans-serif'; g.fillText(name, w / 2, 160, w - 200);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, opacity: 0, toneMapped: false, depthWrite: false })); s.scale.set(2.6, 0.65, 1); return s;
}
async function awardLooks(ev, ids) {
  return Promise.all(ids.map(async id => {
    if (!id) return null;
    const ms = ev.matches.filter(m => (m.a === id || m.b === id) && m.a && m.b && m.start_at).sort((x, y) => ((y.a === id) - (x.a === id)) || ((y.wave || 0) - (x.wave || 0)));
    for (const m of ms.slice(0, 3)) { try { const r = (await api(`event/match?id=${ev.event.id}&k=${encodeURIComponent(m.mkey)}`)).match.result; const s = m.a === id ? r.a : r.b; if (s) return s; } catch (e) { } }
    return null;
  }));
}
async function startAward(eid) {
  let ev; try { ev = await api('event?id=' + eid); } catch (e) { return toast(e.message, 4000); }
  const d = ev.event.data, pl = d.placements; awMark(eid);
  if (ev.event.status !== 'done' || !pl) return toast('賽事還沒結束');
  try { await document.fonts.ready; } catch (e) { }
  const byRank = r => +(Object.keys(pl).find(k => pl[k] === r) || 0);
  const ids = [byRank(1), byRank(2), byRank(3)], looks = await awardLooks(ev, ids);
  endAward(true);
  closeAll(); layer('title', false); mode = 'award'; B = null; hangar.visible = false; arena.visible = false; stage.visible = true;
  const nm = id => (d.names && d.names[id]) || '';
  const mechs = ids.map((id, i) => {
    if (!id) return null;
    const lk = looks[i], m = makeMech(TPL, lk && lk.palette || 'hero'); SLOTS.forEach(s => m.setInstalled(s, 1));
    m.root.position.set(PODX[i], PODH[i] + 9, 0); m.root.rotation.y = i === 1 ? 0.28 : i === 2 ? -0.28 : 0; m.root.visible = false; stage.add(m.root);
    m.root.traverse(o => { if (o.isMesh) o.castShadow = true; });
    return m;
  });
  const top = mechs[0] ? new THREE.Box3().setFromObject(mechs[0].root).max.y - mechs[0].root.position.y : 2.4;
  const sprites = ids.map((id, i) => { if (!id) return null; const s = nameSprite(i, nm(id)); s.position.set(PODX[i], PODH[i] + top + 0.55, 0); stage.add(s); return s; });
  if (AWS.screen.material.map) AWS.screen.material.map.dispose();
  AWS.screen.material.map = signTex([[ev.event.name, 96, 100], ['AWARD CEREMONY ・ 頒獎典禮', 50, 190]], 1024, 256, '#05080d', '#ffc83a'); AWS.screen.material.needsUpdate = true;
  CF.forEach(c => c.life = 0); AWS.spots.forEach(s => s.intensity = 0); AWS.beams.forEach(b => b.op = 0);
  AW = { eid, t: 0, mechs, sprites, top, ids, names: ids.map(nm), done: {}, shake: 0, camP: new THREE.Vector3(0, 7, 18), camL: new THREE.Vector3(0, 2.5, 0) };
  cam.position.copy(AW.camP); cam.lookAt(AW.camL);
  $('awEv').textContent = ev.event.name;
  const me = USER && USER.id, rows = Object.entries(pl).sort((a, b) => a[1] - b[1]);
  $('awList').innerHTML = rows.map(([id, p]) => `<li class="${+id === me ? 'me' : ''} ${p <= 3 ? 'm' + p : ''}"><span>第 ${p} 名</span><b>${esc(nm(+id))}</b></li>`).join('');
  $('awMe').textContent = me && pl[me] ? `你的名次：第 ${pl[me]} 名（共 ${rows.length} 位）` : '';
  ['awTitle', 'awCap', 'awEnd'].forEach(k => $(k).classList.remove('show')); $('award').classList.remove('fin');
  layer('award'); awSndLabel();
}
function endAward(keepLayer) {
  if (!AW) return;
  AW.mechs.forEach(m => m && m.dispose()); AW.sprites.forEach(s => { if (s) { s.material.map.dispose(); s.material.dispose(); s.removeFromParent(); } });
  AW = null; stage.visible = false; AWS.halo.visible = false; CF.forEach(c => c.life = 0);
  if (!keepLayer) layer('award', false);
}
function awCap(i, show) {
  const c = $('awCap');
  if (!show) return c.classList.remove('show');
  c.style.setProperty('--mc', i == null ? '#ffc83a' : MEDAL_CSS[i]); c.classList.toggle('big', i === 0);
  $('awCapS').textContent = i == null ? '' : PLACE_TXT[i]; $('awCapN').textContent = i == null ? '冠軍是……' : AW.names[i];
  c.classList.add('show');
}
function stepAward(dt) {
  const A = AW; A.t += dt; const t = A.t, once = (k, at, f) => { if (t >= at && !A.done[k]) { A.done[k] = 1; f(); } };
  const narrow = cam.aspect < 0.9;
  once('w', 0.05, () => sfx('whoosh'));
  once('ti', AT.title, () => $('awTitle').classList.add('show'));
  once('to', AT.p3 - 0.4, () => $('awTitle').classList.remove('show'));
  // 三名機甲從天而降
  [[2, AT.p3], [1, AT.p2], [0, AT.p1]].forEach(([i, at]) => {
    const m = A.mechs[i]; if (!m) return;
    const k = clamp01((t - at) / DROP); m.root.visible = t >= at - 0.05;
    m.root.position.y = PODH[i] + 9 * Math.pow(1 - k, 3); m.pose.boost = t < at + DROP ? 1 - k * 0.6 : Math.max(0, m.pose.boost - dt * 2);
    once('d' + i, at, () => sfx('whoosh'));
    once('l' + i, at + DROP, () => {
      const p = new THREE.Vector3(PODX[i], PODH[i] + 0.1, 0.4); burst(p, i ? 60 : 160, i ? MEDAL[i] : 0xffd23f); sfx('thud'); A.shake = i ? 0.25 : 0.6;
      if (i) { sfx('chime'); awCap(i, true); }
      else { sfx('fanfare'); awCap(0, true); confCannon(-6, 1); confCannon(6, -1); AWS.halo.visible = true; }
    });
    if (t > at + DROP) { const tgt = i ? 0.5 : 0.7; m.pose.aim += (tgt - m.pose.aim) * Math.min(1, dt * 3); if (!i) m.pose.charge += (0.4 - m.pose.charge) * Math.min(1, dt * 2); }
    const s = A.sprites[i]; if (s) s.material.opacity = clamp01((t - at - DROP - 0.2) / 0.5);
    m.update(dt);
  });
  once('c3', AT.p2 - 0.4, () => awCap(2, false));
  once('c2', AT.roll - 0.3, () => awCap(1, false));
  once('r', AT.roll, () => { sfx('roll'); awCap(null, true); });
  once('cr', AT.p1 - 0.2, () => awCap(null, false));
  once('f', AT.final, () => { awCap(0, false); confRain(220); });
  once('e', AT.end, () => { $('award').classList.add('fin'); $('awEnd').classList.add('show'); });
  if (t > AT.final + 1 && Math.random() < dt * 6) confRain(6);
  // 燈光
  const lit = [t > AT.p1 + DROP, t > AT.p2 + DROP, t > AT.p3 + DROP], dark = t > AT.roll && t < AT.p1 + DROP;
  AWS.spots.forEach((s, i) => { const want = dark ? (i === 0 ? 0 : 5) : lit[i] ? (i ? 55 : 70) : 0; s.intensity += (want - s.intensity) * Math.min(1, dt * 4); });
  const pod = i => new THREE.Vector3(PODX[i], PODH[i], 0);
  AWS.beams.forEach((b, i) => {
    let want, op = 0.2;
    const sweep = (sp, r) => new THREE.Vector3(Math.sin(t * sp + i * 1.7) * r, 0, Math.cos(t * sp * 0.8 + i) * 3);
    if (t < AT.p3 + DROP) want = sweep(0.9, 6);
    else if (t < AT.roll) want = (i < 2 || (t > AT.p2 + DROP && i < 4)) ? pod(i < 2 ? 2 : 1) : sweep(0.6, 6);
    else if (t < AT.p1 + DROP) { want = sweep(3.2, 5); op = Math.random() < 0.25 ? 0.05 : 0.28; }
    else if (t < AT.final) want = pod(0);
    else { want = i === 2 || i === 1 ? pod(0) : i === 0 ? pod(1) : i === 3 ? pod(2) : sweep(0.5, 7); op = 0.17; }
    b.cur.lerp(want, Math.min(1, dt * (t > AT.roll && t < AT.p1 ? 8 : 3))); b.op += (op - b.op) * Math.min(1, dt * 5);
    const dir = b.cur.clone().sub(b.o), len = dir.length(); b.m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize()); b.m.scale.set(1, len, 1); b.m.material.opacity = b.op;
  });
  AWS.pillar.material.opacity = t > AT.p1 - 0.8 && t < AT.p1 + DROP + 1.2 ? Math.min(0.32, (t - AT.p1 + 0.8) * 0.3) * clamp01((AT.p1 + DROP + 1.2 - t) / 0.8) : 0;
  if (AWS.halo.visible) { const k = clamp01((t - AT.p1 - DROP) / 0.8); AWS.halo.position.set(0, PODH[0] + A.top + 0.18 + Math.sin(t * 2) * 0.04, 0); AWS.halo.rotation.set(Math.PI / 2 + 0.25, 0, t * 1.5); AWS.halo.scale.setScalar(0.2 + ease(k) * 0.8); }
  tickConf(dt);
  // 鏡頭
  const f = narrow ? 1.7 : 1;
  let P, L;
  if (t < AT.p3) { P = new THREE.Vector3(0, 6.5 - t * 0.4, (17 - t * 1.2) * f); L = new THREE.Vector3(0, 3.0, 0); }
  else if (t < AT.p2) { P = new THREE.Vector3(PODX[2] + 1.8 * f, 2.6 + 0.4 * f, 7.4 * f); L = new THREE.Vector3(PODX[2], PODH[2] + 1.75, 0); }
  else if (t < AT.roll) { P = new THREE.Vector3(PODX[1] - 1.8 * f, 2.8 + 0.4 * f, 7.4 * f); L = new THREE.Vector3(PODX[1], PODH[1] + 1.75, 0); }
  else if (t < AT.p1 + DROP) { P = new THREE.Vector3(Math.sin(t * 0.7) * 1.5, 3.6, 11 * f); L = new THREE.Vector3(0, PODH[0] + 1.2, 0); }
  else if (t < AT.final) { P = new THREE.Vector3(1.0, PODH[0] + 1.9, 7.6 * f); L = new THREE.Vector3(0, PODH[0] + 1.8, 0); }
  else {
    const a = Math.sin((t - AT.final) * 0.18) * 0.38, panel = t > AT.end - 0.3 ? 1 : 0, dx = panel && !narrow ? 2.4 : 0, dy = panel && narrow ? -2.6 : 0;
    P = new THREE.Vector3(Math.sin(a) * 11.5 * f + dx, 3.9 + dy, Math.cos(a) * 11.5 * f); L = new THREE.Vector3(dx, 2.0 + dy, 0);
  }
  const k = Math.min(1, dt * (t < AT.p3 ? 1.2 : 2.2)); A.camP.lerp(P, k); A.camL.lerp(L, k);
  A.shake = Math.max(0, A.shake - dt * 1.5);
  cam.position.copy(A.camP).add(new THREE.Vector3((Math.random() - 0.5) * A.shake * 0.3, (Math.random() - 0.5) * A.shake * 0.3, 0)); cam.lookAt(A.camL);
  const fov = narrow ? 50 : 34; if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
  A.silent = false;
}
function awSndLabel() { $('awSnd').textContent = !sndOn() ? '音效：關' : (AC && AC.state === 'running') ? '音效：開' : '開啟音效'; }
$('awSnd').onclick = () => { if (sndOn() && !(AC && AC.state === 'running')) { audio(); setTimeout(awSndLabel, 200); return; } try { localStorage.setItem('sml.snd', sndOn() ? '0' : '1'); } catch (e) { } if (sndOn()) audio(); awSndLabel(); };
$('awSkip').onclick = () => { if (!AW) return; if (AW.t >= AT.end) return; AW.silent = true; const dt = 0.05; while (AW.t < AT.end + 0.1) { AW.silent = true; stepAward(dt); } AW.camP.copy(cam.position); };
$('awAgain').onclick = () => { if (AW) startAward(AW.eid); };
$('awBack').onclick = () => { const eid = AW && AW.eid; endAward(); openEvents(eid); };
const awSeen = id => { try { return localStorage.getItem('sml.aw.' + id) === '1'; } catch (e) { return true; } };
const awMark = id => { try { localStorage.setItem('sml.aw.' + id, '1'); } catch (e) { } };

/* ================= 主迴圈 ================= */
let last = performance.now(), clock = 0;
const spotsPos = {};
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
  if (mode === 'editor' || document.hidden) { if (mode === 'editor' && !document.hidden) pvFrame(dt); requestAnimationFrame(frame); return; }
  if (mode !== 'battle' && mode !== 'award' && cam.fov !== 34) { cam.fov = 34; cam.updateProjectionMatrix(); }
  if (hero && (mode === 'title' || mode === 'hangar' || mode === 'install' || mode === 'loading')) {
    hero.update(dt);
    camT += dt * 0.12;
    const narrow = innerWidth < 820, termOn = false;
    const r = mode === 'title' ? (narrow ? 8.2 : 6.6) : narrow ? 8.6 : 5.4, ang = mode === 'title' ? Math.sin(camT) * 0.45 + 0.5 : Math.sin(camT * 0.5) * 0.06 - 0.12;
    const tx = termOn && !narrow ? (mode === 'paint' ? 2.1 : 1.35) : 0;
    cam.position.set(Math.sin(ang) * r + tx, 1.75, Math.cos(ang) * r); cam.lookAt(tx, narrow ? 1.05 : 1.25, 0);
    if (mode === 'title') { if (!narrow) { cam.position.x -= 1.6; cam.lookAt(-1.6, 1.25, 0); } else cam.lookAt(0, 0.7, 0); }
    if (installing) {
      const it = installing; it.t += dt;
      const v = ease(it.t / 0.9); hero.setInstalled(it.slot, Math.max(0.01, v));
      if (it.t < 0.05) burst(hero.partPos(it.slot), 50, 0x52f6ff);
      hero.pose.charge = Math.sin(Math.min(1, it.t / 1.2) * Math.PI) * 0.8;
      if (it.t > 1.3) { installing = null; hero.pose.charge = 0; it.done(); }
    }
  } else if (mode === 'award' && AW) {
    stepAward(dt);
  } else if (mode === 'battle' && B) {
    stepBattle(dt);
    const xa = fighters[0].root.position.x, xb = fighters[1].root.position.x;
    const hfT = Math.tan(Math.atan(Math.tan(17 * Math.PI / 180) * cam.aspect));
    const hw = Math.max(3.2, Math.abs(xa - xb) / 2 + 2.2), d = Math.min(30, Math.max(hw / hfT, 3.6 / Math.tan(17 * Math.PI / 180)));
    const mid = (xa + xb) / 2 * 0.8;
    const fov = cam.aspect < 0.8 ? 56 : 34; if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
    if (cam.aspect < 0.8) { const dist = Math.max(7, Math.abs(xa - xb) * 1.0 + 4.5), a = 0.78 + Math.sin(clock * 0.25) * 0.05; cam.position.set(mid + Math.sin(a) * dist, 2.4 + dist * 0.18, Math.cos(a) * dist); cam.lookAt(mid, 1.0, 0); }
    else { cam.position.set(mid + Math.sin(clock * 0.25) * 0.6, 1.4 + d * 0.15, d); cam.lookAt(mid, 1.35, 0); }
  }
  tickSparks(dt);
  composer.render();
  requestAnimationFrame(frame);
}
cam.fov = 34; requestAnimationFrame(frame);
