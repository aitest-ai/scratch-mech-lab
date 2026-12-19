// 機甲街舞大賽：小驗證頁（鏡頭教舞步 → 排 16 拍 → 機甲跟著音樂跳 → 自動評分）
// 規格與接手說明見 docs/dance/SPEC.md。這一頁不登入、不存檔，只沿用機甲模型（js/rig.js）。
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadTemplate, makeMech } from '../js/rig.js';
import { REST, fromLandmarks, smoothPose, poseDistance, clampPose } from './pose.js';
import { RULES, scoreDance, poseAt } from './score.js';

const $ = id => document.getElementById(id);
const rad = d => d * Math.PI / 180;
const SONG = { bpm: 100, beats: 16, countIn: 4 };
const COLORS = ['#52f6ff', '#ffb020', '#ff4fa3'];
const DEMO = [
  { lu: 150, lf: 0, ru: 150, rf: 0, lean: 0, head: 0 },
  { lu: 90, lf: 90, ru: 35, rf: -95, lean: -8, head: -6 },
  { lu: 20, lf: 100, ru: 135, rf: 0, lean: 10, head: 8 },
];
const S = { slots: [null, null, null], grid: Array(SONG.beats).fill(-1), live: null, liveOk: null, playing: null, shown: REST, last: null };

/* ---------------- 3D 舞台 ---------------- */
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.prepend(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x07090d); scene.fog = new THREE.Fog(0x07090d, 9, 22);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.45;
const cam = new THREE.PerspectiveCamera(32, 1, 0.2, 60);
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return;
  renderer.setSize(w, h, false); cam.aspect = w / h;
  const d = cam.aspect < 0.9 ? 7.4 / Math.max(0.45, cam.aspect) * 0.62 : 6.6; // 直式畫面拉遠一點，舉手才不會被切掉
  cam.position.set(0, 1.55, d); cam.lookAt(0, 1.38, 0); cam.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

function floorTex() {
  const N = 1024, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d');
  g.fillStyle = '#0b0f16'; g.fillRect(0, 0, N, N);
  const n = 8, s = N / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { g.fillStyle = (x + y) % 2 ? '#111823' : '#0d131c'; g.fillRect(x * s + 2, y * s + 2, s - 4, s - 4); }
  g.strokeStyle = '#223247'; g.lineWidth = 3; for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, N); g.moveTo(0, i * s); g.lineTo(N, i * s); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const floor = new THREE.Mesh(new THREE.CircleGeometry(5.5, 64), new THREE.MeshStandardMaterial({ map: floorTex(), roughness: 0.35, metalness: 0.5 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
const ringM = new THREE.MeshBasicMaterial({ color: 0x52f6ff, transparent: true, opacity: 0.5, toneMapped: false });
const ring = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.56, 96), ringM); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; scene.add(ring);
const ring2 = new THREE.Mesh(new THREE.RingGeometry(5.4, 5.5, 96), new THREE.MeshBasicMaterial({ color: 0x2652c4, toneMapped: false })); ring2.rotation.x = -Math.PI / 2; ring2.position.y = 0.01; scene.add(ring2);
const key = new THREE.SpotLight(0xffffff, 90, 20, 0.5, 0.5, 1.6); key.position.set(2.5, 6.5, 5); key.target.position.set(0, 1.2, 0); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0005; scene.add(key, key.target);
const spots = [[-4, 0x52f6ff], [4, 0xff4fa3]].map(([x, c]) => { const l = new THREE.SpotLight(c, 60, 18, 0.45, 0.7, 1.5); l.position.set(x, 5, -3); l.target.position.set(0, 1.2, 0); scene.add(l, l.target); return l; });
scene.add(new THREE.HemisphereLight(0x8fb4ff, 0x10131a, 0.5));

let mech = null;
const LEG = { L1: 0.469, L2: 0.508, H: 0.96 }; // 大腿、小腿長度與髖到腳踝的高度（從模型量的），用來讓膝蓋彎的時候腳底不離地
function applyPose(p, dip) {
  const J = mech.J;
  J.shL.rotation.set(-0.08, 0, -rad(p.lu)); J.elL.rotation.set(0, 0, -rad(p.lf));
  J.shR.rotation.set(-0.08, 0, rad(p.ru)); J.elR.rotation.set(0, 0, rad(p.rf));
  J.handL.rotation.set(0, 0, 0); J.handR.rotation.set(0, 0, 0);
  J.torso.rotation.set(0.03, 0, rad(p.lean)); J.head.rotation.z = rad(p.head);
  const H = LEG.H - dip, a = Math.acos((LEG.L1 ** 2 + H * H - LEG.L2 ** 2) / (2 * LEG.L1 * H)), b = Math.acos((LEG.L2 ** 2 + H * H - LEG.L1 ** 2) / (2 * LEG.L2 * H));
  for (const k of ['L', 'R']) { J['hip' + k].rotation.x = -a; J['knee' + k].rotation.x = a + b; J['ankle' + k].rotation.x = -b; }
  J.pelvis.position.y -= dip;
}

/* ---------------- 舞步格與小人圖 ---------------- */
function drawFigure(cv, p, color) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height, u = W / 100;
  g.clearRect(0, 0, W, H); if (!p) { g.strokeStyle = '#2a3646'; g.setLineDash([4 * u, 4 * u]); g.lineWidth = 1.5 * u; g.strokeRect(22 * u, 14 * u, 56 * u, 72 * u); g.setLineDash([]); return; }
  g.save(); g.translate(50 * u, 78 * u); g.rotate(-rad(p.lean)); g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = '#8a9bb0'; g.lineWidth = 5 * u; g.beginPath(); g.moveTo(-9 * u, 0); g.lineTo(-13 * u, -34 * u); g.lineTo(13 * u, -34 * u); g.lineTo(9 * u, 0); g.closePath(); g.stroke();
  g.save(); g.translate(0, -34 * u); g.rotate(-rad(p.head)); g.beginPath(); g.arc(0, -11 * u, 7 * u, 0, 7); g.stroke(); g.restore();
  g.strokeStyle = color; g.lineWidth = 6 * u;
  for (const [sx, up, bend] of [[-1, p.lu, p.lf], [1, p.ru, p.rf]]) {
    const L = 17 * u, x0 = sx * 13 * u, y0 = -34 * u;
    const x1 = x0 + sx * Math.sin(rad(up)) * L, y1 = y0 + Math.cos(rad(up)) * L;
    const x2 = x1 + sx * Math.sin(rad(up + bend)) * L, y2 = y1 + Math.cos(rad(up + bend)) * L;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.lineTo(x2, y2); g.stroke();
  }
  g.restore();
}
const hint = (t, warn) => { $('hint').textContent = t; $('hint').classList.toggle('warn', !!warn); };

$('slots').innerHTML = [0, 1, 2].map(i => `<div class="slot" data-i="${i}"><b>舞步 ${i + 1}</b><canvas width="200" height="200"></canvas><button class="btn" data-rec="${i}" disabled>記住</button></div>`).join('');
const slotCv = [...document.querySelectorAll('.slot canvas')];
function renderSlots() {
  slotCv.forEach((c, i) => drawFigure(c, S.slots[i], COLORS[i]));
  document.querySelectorAll('[data-rec]').forEach((b, i) => { b.textContent = S.slots[i] ? '重新記' : '記住'; });
  $('play').disabled = !S.slots.some(Boolean) || !!S.playing;
}
function setSlot(i, pose) {
  S.slots[i] = clampPose(pose); S.last = null;
  const twin = S.slots.findIndex((p, j) => p && j !== i && poseDistance(p, S.slots[i]) < RULES.DISTINCT);
  hint(twin >= 0 ? `舞步 ${i + 1} 和舞步 ${twin + 1} 太像了，換一個差多一點的姿勢分數會更高。` : `記住舞步 ${i + 1} 了。`, twin >= 0);
  S.grid = S.grid.map(v => (v >= 0 && !S.slots[v]) ? -1 : v); renderSlots(); renderGrid();
}

/* ---------------- 16 拍格子 ---------------- */
$('grid').innerHTML = S.grid.map((_, b) => `<button class="cell" data-b="${b}" aria-label="第 ${b + 1} 拍"><small>${b + 1}</small><span></span><i></i></button>`).join('');
const cells = [...document.querySelectorAll('.cell')];
function renderGrid(marks) {
  cells.forEach((c, b) => {
    const v = S.grid[b]; c.dataset.p = v; c.children[1].textContent = v < 0 ? '' : v + 1;
    const m = marks && marks[b], tag = c.children[2]; tag.className = m ? m.cls : ''; tag.textContent = m ? m.text : '';
  });
}
$('grid').addEventListener('click', e => {
  const c = e.target.closest('.cell'); if (!c || S.playing) return;
  const have = [0, 1, 2].filter(i => S.slots[i]); if (!have.length) return hint('先記住至少一個舞步。', true);
  const b = +c.dataset.b, order = [...have, -1], at = order.indexOf(S.grid[b]);
  S.grid[b] = order[(at + 1) % order.length]; S.last = null; $('score').classList.remove('on'); renderGrid();
  if (S.grid[b] >= 0) S.peek = { pose: S.slots[S.grid[b]], until: performance.now() + 900 };
});
$('clear').onclick = () => { if (S.playing) return; S.grid.fill(-1); S.last = null; $('score').classList.remove('on'); renderGrid(); };

const toDance = () => ({ v: 1, bpm: SONG.bpm, beats: SONG.beats, poses: S.slots.map(p => p || REST), cues: S.grid.map((p, b) => p >= 0 ? { t: b * RULES.TPB, p, mode: 'hit' } : null).filter(Boolean) });

/* ---------------- 音樂（瀏覽器直接合成，沒有授權問題） ---------------- */
let actx = null, noiseBuf = null;
function audio() {
  if (!actx) { actx = new (window.AudioContext || window.webkitAudioContext)(); noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate); const d = noiseBuf.getChannelData(0); let s = 1; for (let i = 0; i < d.length; i++) { s = (s * 16807) % 2147483647; d[i] = s / 1073741823.5 - 1; } }
  if (actx.state === 'suspended') actx.resume(); return actx;
}
function tone(t, f0, f1, dur, vol, type = 'sine') { const o = actx.createOscillator(), g = actx.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(S.out); o.start(t); o.stop(t + dur + 0.02); }
function noise(t, dur, vol, freq, q = 1, type = 'highpass') { const n = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain(); n.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); n.connect(f).connect(g).connect(S.out); n.start(t); n.stop(t + dur + 0.02); }
function scheduleSong(t0) {
  const spb = 60 / SONG.bpm, bass = [55, 55, 65.4, 49];
  S.out = actx.createGain(); S.out.gain.value = 0.8; S.out.connect(actx.destination);
  for (let i = 0; i < SONG.countIn; i++) tone(t0 + (i - SONG.countIn) * spb, 1400, 1200, 0.06, 0.25, 'square');
  for (let b = 0; b < SONG.beats; b++) {
    const t = t0 + b * spb;
    tone(t, 150, 45, 0.22, 0.9);
    if (b % 2 === 1) { noise(t, 0.16, 0.45, 1800, 0.8, 'bandpass'); tone(t, 220, 160, 0.08, 0.25, 'triangle'); }
    noise(t, 0.04, 0.16, 7000); noise(t + spb / 2, 0.04, 0.22, 7000);
    const f = bass[Math.floor(b / 4) % 4]; tone(t, f, f, spb * 0.45, 0.35, 'sawtooth'); tone(t + spb * 0.75, f * 2, f * 2, spb * 0.2, 0.18, 'sawtooth');
  }
  tone(t0 + SONG.beats * spb, 150, 40, 0.5, 0.9); noise(t0 + SONG.beats * spb, 0.6, 0.3, 5000);
}

/* ---------------- 播放與評分 ---------------- */
function play() {
  if (S.playing) return;
  const dance = toDance(), result = scoreDance(dance), ctx = audio(), spb = 60 / SONG.bpm;
  const t0 = ctx.currentTime + 0.15 + SONG.countIn * spb;
  scheduleSong(t0);
  const wall0 = performance.now() / 1000 + (t0 - ctx.currentTime);
  S.playing = { result, clock: () => ctx.state === 'running' ? ctx.currentTime - t0 : performance.now() / 1000 - wall0 };
  $('score').classList.remove('on'); renderGrid(); renderSlots(); hint('預備拍四下之後開始。');
}
$('play').onclick = play;

function finish() {
  const r = S.playing.result; S.playing = null; S.last = r; S.out && S.out.gain.linearRampToValueAtTime(0, actx.currentTime + 0.4);
  cells.forEach(c => c.classList.remove('now')); lamps.forEach(l => l.classList.remove('on'));
  const marks = {}; r.detail.moves.forEach(m => { const b = m.t / RULES.TPB; marks[b] = m.s >= 1 ? { cls: 'ok', text: '準' } : m.s > 0 ? { cls: 'late', text: `慢${(m.lateMs / 1000).toFixed(1)}秒` } : { cls: 'miss', text: '沒到' }; });
  renderGrid(marks); renderSlots();
  const d = r.detail, n = d.moves.length, onTime = d.moves.filter(m => m.s >= 1).length, nb = d.bars.length;
  const why = {
    beat: !n ? '還沒有排舞步。' : onTime === n ? (d.cover < 1 ? '都準時，但舞步太少，至少排滿一半的拍子。' : '每個舞步都準時到位。') : `${n} 個舞步有 ${onTime} 個準時。差很遠的舞步來不及換，隔一拍再換。`,
    rich: `用了 ${d.distinct} 種舞步，目標 ${d.target} 種。${d.distinct > 1 && d.spread < 0.7 ? '舞步之間再差多一點。' : ''}`,
    struct: !n ? '還沒有排舞步。' : d.kinds === 1 ? '四個小節都一樣，加一點變化。' : d.kinds === nb ? '每個小節都不一樣，讓其中一段重複出現。' : '有重複，也有變化。',
    done: d.missed ? `有 ${d.missed} 個舞步沒跳到。` : n ? '從頭跳到尾。' : '還沒有排舞步。',
  };
  const box = (k, name, max) => `<div class="sc"><span>${name}</span><b>${r[k]}<small> / ${max}</small></b><p>${why[k]}</p></div>`;
  $('score').innerHTML = box('beat', '節拍準度', 20) + box('rich', '舞步豐富度', 15) + box('struct', '編排結構', 15) + box('done', '穩定完成', 10) + `<div class="sc total"><span>系統分數</span><b>${r.auto}<small> / ${r.max}</small></b><p>正式比賽還有同學投票和老師評分。</p></div>`;
  $('score').classList.add('on'); hint('改一改格子，再播放一次看看分數怎麼變。');
}

/* ---------------- 鏡頭與姿勢辨識（影像只在這台電腦裡處理，不會上傳） ---------------- */
const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
let landmarker = null; const video = $('video'), overlay = $('overlay'), recent = [];
async function startCamera() {
  const msg = $('camMsg'); msg.innerHTML = '<p>正在打開鏡頭</p>';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
    video.srcObject = stream; await video.play();
    msg.innerHTML = '<p>正在準備姿勢辨識</p>';
    const { PoseLandmarker, FilesetResolver } = await import(/* @vite-ignore */ MP + '/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(MP + '/wasm');
    const make = delegate => PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numPoses: 1 });
    try { landmarker = await make('GPU'); } catch { landmarker = await make('CPU'); }
    msg.style.display = 'none'; overlay.width = video.videoWidth; overlay.height = video.videoHeight;
    document.querySelectorAll('[data-rec]').forEach(b => b.disabled = false);
    hint('按「記住」後有 3 秒可以擺好姿勢。');
  } catch (e) {
    console.warn(e);
    msg.innerHTML = `<p>${e && e.name === 'NotAllowedError' ? '鏡頭沒有打開。請在網址列旁邊允許使用鏡頭，再按一次。' : '鏡頭或姿勢辨識沒有啟動成功。'}</p><button class="btn hot" id="camOn">再試一次</button><button class="btn ghost" id="demo">用示範舞步</button>`;
    bindCamButtons();
  }
}
function useDemo() { DEMO.forEach((p, i) => { S.slots[i] = clampPose(p); }); $('camMsg').innerHTML = '<p>已放入三個示範舞步。</p><button class="btn ghost" id="camOn">改用鏡頭</button>'; bindCamButtons(); renderSlots(); renderGrid(); hint('點下面的格子，把舞步排進 16 拍。'); }
function bindCamButtons() { const a = $('camOn'), b = $('demo'); if (a) a.onclick = startCamera; if (b) b.onclick = useDemo; }
bindCamButtons();

const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16]];
let lastVideoT = -1;
function track(now) {
  if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoT) return;
  lastVideoT = video.currentTime;
  const res = landmarker.detectForVideo(video, now), lm = res.landmarks && res.landmarks[0];
  const g = overlay.getContext('2d'), W = overlay.width, H = overlay.height; g.clearRect(0, 0, W, H);
  if (!lm) { S.liveOk = null; return; }
  const { pose, ok } = fromLandmarks(lm, W / H, S.live || REST);
  S.live = S.live ? smoothPose(S.live, pose, 0.45) : pose; S.liveOk = ok;
  recent.push({ pose, ok, t: now }); while (recent.length > 12) recent.shift();
  g.lineWidth = 6; g.lineCap = 'round';
  for (const [a, b] of BONES) { const A = lm[a], B = lm[b]; if ((A.visibility ?? 1) < 0.5 || (B.visibility ?? 1) < 0.5) continue; g.strokeStyle = a === 11 && b === 12 ? '#ffffffcc' : '#52f6ffee'; g.beginPath(); g.moveTo(A.x * W, A.y * H); g.lineTo(B.x * W, B.y * H); g.stroke(); }
}
let rec = null;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-rec]'); if (!b || b.disabled || S.playing || rec) return;
  rec = { i: +b.dataset.rec, at: performance.now() + 3000 }; $('count').classList.add('on'); hint(`擺出舞步 ${rec.i + 1} 的姿勢，停住不要動。`);
});
function tickRecord(now) {
  if (!rec) return;
  const left = rec.at - now;
  if (left > 0) { $('count').textContent = Math.ceil(left / 1000); return; }
  $('count').classList.remove('on'); const i = rec.i; rec = null;
  const good = recent.filter(r => now - r.t < 400 && r.ok.body && r.ok.l && r.ok.r);
  if (good.length < 3) return hint('鏡頭要看得到肩膀和兩隻手，退後一點再試一次。', true);
  const avg = {}; for (const k of Object.keys(REST)) avg[k] = good.reduce((s, r) => s + r.pose[k], 0) / good.length;
  setSlot(i, avg);
}

/* ---------------- 主迴圈 ---------------- */
const lamps = [...document.querySelectorAll('#beatLamp s')];
const clock = new THREE.Clock();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, clock.getDelta());
  track(now); tickRecord(now);
  if (!mech) return;
  let target = S.live && S.liveOk ? S.live : REST, dip = 0, snap = false, pulse = 0;
  if (S.peek) { if (now < S.peek.until) target = S.peek.pose; else S.peek = null; }
  if (S.playing) {
    const t = S.playing.clock(), spb = 60 / SONG.bpm, sim = S.playing.result.sim;
    target = poseAt(sim, t); snap = true;
    const beatF = t / spb, ph = beatF - Math.floor(beatF); pulse = Math.exp(-ph * 5);
    dip = 0.05 * Math.sin(Math.min(1, ph * 2.2) * Math.PI) * (t > -SONG.countIn * spb ? 1 : 0); // 每拍屈膝一下，腳底不離地
    const b = Math.floor(beatF); cells.forEach((c, i) => c.classList.toggle('now', i === b));
    const lb = ((b % 4) + 4) % 4; lamps.forEach((l, i) => l.classList.toggle('on', i === lb && ph < 0.5));
    if (t > sim.duration + 0.6) finish();
  }
  const k = snap ? 1 : 1 - Math.exp(-dt * 12);
  S.shown = smoothPose(S.shown, target, k);
  mech.update(dt); applyPose(S.shown, dip);
  ringM.opacity = 0.25 + pulse * 0.6; ring.scale.setScalar(1 + pulse * 0.08);
  spots[0].intensity = 45 + pulse * 60; spots[1].intensity = 45 + pulse * 60;
  renderer.render(scene, cam);
}

(async () => {
  const { default: b64 } = await import('../assets/mechglb.js');
  mech = makeMech(await loadTemplate(b64), 'hero');
  mech.J.rifle.visible = false; mech.J.shield.visible = false; // 跳舞不拿武器
  scene.add(mech.root); $('loading').remove(); resize(); renderSlots(); renderGrid();
  requestAnimationFrame(frame);
})();

// 給自動測試與接手的人用：直接放舞步、排格子、看分數
window.__dance = { S, setSlot, toDance, scoreDance, play, useDemo, applyPose: p => { S.peek = { pose: clampPose(p), until: Infinity }; } };
