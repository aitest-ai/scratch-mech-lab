// 舞蹈引擎的單元測試：node tests/dance.test.mjs
import assert from 'node:assert/strict';
import { fromLandmarks, poseDistance, poseSimilarity, REST, maxJointDelta } from '../public/dance/pose.js';
import { RULES, simulate, scoreDance, travelSec, poseAt } from '../public/dance/score.js';

// 造一組假的關鍵點：學生面對鏡頭，所以學生的左肩在畫面右邊（x 比較大）
function fake({ l = [0, 0], r = [0, 0], tilt = 0 } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
  const set = (i, x, y) => lm[i] = { x: x / (4 / 3), y, visibility: 1 };
  const rad = d => d * Math.PI / 180, L = 0.15;
  const SLx = 0.767, SRx = 0.567, sy = 0.4, dy = Math.tan(rad(tilt)) * 0.1;
  set(11, SLx, sy + dy); set(12, SRx, sy - dy); set(7, 0.70, 0.25); set(8, 0.634, 0.25);
  const arm = (sh, el, wr, sx, sy0, side, [up, bend]) => {
    const ex = sx + side * Math.sin(rad(up)) * L, ey = sy0 + Math.cos(rad(up)) * L;
    const wx = ex + side * Math.sin(rad(up + bend)) * L, wy = ey + Math.cos(rad(up + bend)) * L;
    set(el, ex, ey); set(wr, wx, wy);
  };
  arm(11, 13, 15, SLx, sy, 1, l); arm(12, 14, 16, SRx, sy, -1, r);
  return lm;
}
const near = (a, b, tol = 2) => assert.ok(Math.abs(a - b) <= tol, `${a} 應該接近 ${b}`);

// 1. 關鍵點 → 角度
{
  let p = fromLandmarks(fake({ l: [90, 0], r: [0, 0] })).pose;
  near(p.lu, 90); near(p.lf, 0); near(p.ru, 0); near(p.lean, 0);
  p = fromLandmarks(fake({ l: [90, 90], r: [170, 0] })).pose;   // 左手平舉再往上彎，右手舉高
  near(p.lu, 90); near(p.lf, 90); near(p.ru, 170);
  p = fromLandmarks(fake({ l: [185, 0], r: [-20, 0] })).pose;   // 舉過頭、往內交叉
  near(p.lu, 185); near(p.ru, -20);
  p = fromLandmarks(fake({ tilt: 10 })).pose; near(p.lean, 10, 3); // 左肩（畫面右）比較低 = 往學生的左邊傾
  const hidden = fake(); hidden[13].visibility = 0.1;
  const r = fromLandmarks(hidden, 4 / 3, { ...REST, lu: 77 }); assert.equal(r.ok.l, false); assert.equal(r.pose.lu, 77); // 看不清楚就沿用上一幀
}
// 2. 姿勢差異
{
  const A = { lu: 0, lf: 0, ru: 0, rf: 0, lean: 0, head: 0 }, B = { ...A, lu: 90, ru: 90 };
  near(poseDistance(A, B), 52.9, 0.2); assert.equal(poseDistance(A, A), 0); near(poseSimilarity(A, B), 0.41, 0.01);
  assert.equal(maxJointDelta(A, B), 90); near(travelSec(A, B), 0.375, 0.001);
}
// 3. 排隊與慢到位
const P = [{ lu: 140, lf: 0, ru: 140, rf: 0, lean: 0, head: 0 }, { lu: 0, lf: 0, ru: 0, rf: 0, lean: 0, head: 0 }, { lu: 90, lf: 90, ru: 90, rf: -90, lean: 10, head: 0 }];
const T = RULES.TPB;
{
  // 100 BPM 一拍 0.6 秒，140 度要 0.583 秒：每拍換一次剛好來得及
  const ok = simulate({ v: 1, bpm: 100, beats: 4, poses: P, cues: [0, 1, 2, 3].map(b => ({ t: b * T, p: b % 2 })) });
  assert.ok(ok.moves.every(m => m.late < 1e-9));
  assert.ok(ok.moves[0].start < 0); // 第一拍的舞步在預備拍裡就先出發
  // 200 BPM 一拍 0.3 秒：來不及，越排越慢
  const fast = simulate({ v: 1, bpm: 200, beats: 4, poses: P, cues: [0, 1, 2, 3].map(b => ({ t: b * T, p: b % 2 })) });
  assert.ok(fast.moves[3].late > fast.moves[1].late && fast.moves[1].late > 0.1);
  const mid = poseAt(ok, (ok.moves[1].start + ok.moves[1].arrive) / 2); near(mid.lu, 70, 1);
}
// 4. 評分
{
  const mk = (seq, bpm = 100) => ({ v: 1, bpm, beats: seq.length, poses: P, cues: seq.map((p, b) => p < 0 ? null : { t: b * T, p }).filter(Boolean) });
  const good = scoreDance(mk([0, 1, 0, 1, 0, 2, 0, 2, 0, 1, 0, 1, 2, 1, 2, 0]));
  const flat = scoreDance(mk([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]));
  const lazy = scoreDance(mk([0, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1]));
  const empty = scoreDance(mk(Array(16).fill(-1)));
  const rush = scoreDance(mk([0, 1, 0, 1, 0, 2, 0, 2, 0, 1, 0, 1, 2, 1, 2, 0], 220));
  const far = scoreDance({ v: 1, bpm: 100, beats: 16, poses: [{ ...P[0], lu: 190, ru: 190 }, P[1]], cues: Array.from({ length: 16 }, (_, b) => ({ t: b * T, p: b % 2 })) });
  assert.ok(far.beat < 8 && far.detail.missed > 4); // 每拍在「舉到最高」和「放下」之間換：來不及，越來越慢
  console.table({ good, flat, lazy, empty, rush, far }, ['beat', 'rich', 'struct', 'done', 'auto']);
  console.log(good.detail.bars, flat.detail.bars, lazy.detail.bars);
  assert.ok(good.auto > flat.auto && flat.auto > lazy.auto && lazy.auto > empty.auto);
  assert.equal(empty.auto, 0); assert.ok(flat.struct === 0); assert.ok(rush.beat < good.beat - 5);
  assert.ok(good.auto <= good.max && good.auto > 50);
  assert.deepEqual(scoreDance(mk([0, 1, 2, 1])).detail, scoreDance(mk([0, 1, 2, 1])).detail); // 結果固定
}
console.log('全部通過');
