// 產生學生的起始作品 public/projects/starter.json（Scratch 3 作品格式）
import { writeFileSync, mkdirSync } from 'node:fs';

let n = 0; const id = p => `${p}_${(++n).toString(36)}`;
const blocks = {};
function B(opcode, o = {}) {
  const k = id(opcode.split('_')[1] || 'b');
  blocks[k] = { opcode, next: null, parent: null, inputs: o.inputs || {}, fields: o.fields || {}, shadow: !!o.shadow, topLevel: !!o.top, ...(o.top ? { x: o.x || 0, y: o.y || 0 } : {}) };
  return k;
}
const menu = (name, value) => B(`mech_menu_${name}`, { shadow: true, fields: { [name]: [value, null] } });
const color = v => B('colour_picker', { shadow: true, fields: { COLOUR: [v, null] } });
function chain(parent, ids) { // 把一串積木接起來，掛在 parent 下面（next）
  let prev = parent;
  ids.forEach((k, i) => { blocks[k].parent = prev; if (i === 0 && parent) blocks[parent].next = k; else if (i > 0) blocks[ids[i - 1]].next = k; prev = k; });
  return ids;
}
function sub(parent, input, ids) { // 放進 C 形積木的嘴巴
  if (!ids.length) return;
  blocks[parent].inputs[input] = [2, ids[0]];
  blocks[ids[0]].parent = parent;
  for (let i = 1; i < ids.length; i++) { blocks[ids[i]].parent = ids[i - 1]; blocks[ids[i - 1]].next = ids[i]; }
}
function setInput(k, name, child, shadowFirst = true) { blocks[k].inputs[name] = [1, child]; blocks[child].parent = k; }
function boolIn(k, name, child) { blocks[k].inputs[name] = [2, child]; blocks[child].parent = k; }

// 當比賽開始
const hStart = B('mech_whenStart', { top: true, x: 40, y: 40 });


// 當回合開始：在劍的範圍就揮劍，不然就前進
const hTurn = B('mech_whenTurn', { top: true, x: 40, y: 160 });
const iff = B('control_if');
const cond = B('mech_inSlash');
boolIn(iff, 'CONDITION', cond);
const slash = B('mech_slash');
sub(iff, 'SUBSTACK', [slash]);
const fwd = B('mech_forward');
chain(hTurn, [iff, fwd]);

// 當機甲上色
const hPaint = B('mech_whenPaint', { top: true, x: 420, y: 40 });
const c1 = B('mech_setColor'), c2 = B('mech_setColor'), c3 = B('mech_setColor');
// 不接受報告積木的選單，新版 Scratch 直接存成積木自己的欄位
[[c1, '主裝甲', '#a9b0ba'], [c2, '配色', '#2652c4'], [c3, '光芒', '#52f6ff']].forEach(([k, p, c]) => { blocks[k].fields.PART = [p, null]; blocks[k].inputs.COLOR = [1, [9, c]]; });
chain(hPaint, [c1, c2, c3]);

const BLANK = { name: '空白', bitmapResolution: 1, dataFormat: 'svg', assetId: 'cd21514d0531fdffb22204e0ec5ed84a', md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg', rotationCenterX: 240, rotationCenterY: 180 };
const project = {
  targets: [
    { isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {}, currentCostume: 0, costumes: [BLANK], sounds: [], volume: 100, layerOrder: 0, tempo: 60, videoTransparency: 50, videoState: 'off', textToSpeechLanguage: null },
    { isStage: false, name: '機甲', variables: {}, lists: {}, broadcasts: {}, blocks, comments: {}, currentCostume: 0, costumes: [{ ...BLANK, rotationCenterX: 0, rotationCenterY: 0 }], sounds: [], volume: 100, layerOrder: 1, visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around' },
  ],
  monitors: [], extensions: ['mech'], meta: { semver: '3.0.0', vm: '0.2.0', agent: 'scratch-mech-lab' },
};
mkdirSync(new URL('../public/projects/', import.meta.url), { recursive: true });
writeFileSync(new URL('../public/projects/starter.json', import.meta.url), JSON.stringify(project));
console.log('starter.json', Object.keys(blocks).length, 'blocks');
