// 內嵌的 Scratch 編輯器：只建立一次；加上「機甲」積木，只留下需要的積木分類
const ed = { vm: null, ready: null, host: null, store: null, onChange: null };
export const editor = ed;

const COLOR = { color1: '#2f8fd8', color2: '#2370b0', color3: '#1b5a8f' };
const ACTS = ['前進', '後退', '揮劍', '雷射', '護盾', '充能', '待機'];
const PARTS = ['主裝甲', '配色', '飾條', '骨架', '光芒', '光劍', '眼睛'];

// 機甲擴充積木。按綠旗時不會真的打架，所以這裡只回傳示範用的數值
class MechExtension {
  getInfo() {
    const cmd = (opcode, text) => ({ opcode, blockType: 'command', text });
    const rep = (opcode, text) => ({ opcode, blockType: 'reporter', text });
    const bool = (opcode, text) => ({ opcode, blockType: 'Boolean', text });
    return {
      id: 'mech', name: '機甲', ...COLOR,
      blocks: [
        { opcode: 'whenStart', blockType: 'hat', text: '當比賽開始', isEdgeActivated: false },
        { opcode: 'whenTurn', blockType: 'hat', text: '當回合開始', isEdgeActivated: false },
        '---',
        cmd('forward', '前進'), cmd('back', '後退'), cmd('slash', '揮劍'), cmd('laser', '發射雷射'), cmd('shield', '開護盾'), cmd('charge', '充能'),
        { opcode: 'say', blockType: 'command', text: '說 [TEXT]', arguments: { TEXT: { type: 'string', defaultValue: '看招！' } } },
        '---',
        rep('distance', '敵人距離'), rep('myHp', '我的生命'), rep('enemyHp', '敵人生命'), rep('myEnergy', '我的能量'), rep('enemyEnergy', '敵人能量'),
        rep('enemyLast', '敵人上回合的動作'), rep('myLast', '我上回合的動作'), rep('turn', '回合數'), rep('round', '第幾局'), rep('myWins', '我贏了幾局'), rep('enemyWins', '敵人贏了幾局'),
        rep('lastTaken', '上回合我受到的傷害'), rep('lastDealt', '上回合我造成的傷害'),
        rep('behind', '背後的空間'), rep('enemyPos', '敵人背後的空間'), rep('orbDistance', '能量球在前方幾格'),
        bool('inSlash', '敵人在劍的範圍內？'), bool('inLaser', '敵人在雷射範圍內？'), bool('hasOrb', '場上有能量球？'),
        { opcode: 'enemyDid', blockType: 'Boolean', text: '敵人上回合 [ACT] ？', arguments: { ACT: { type: 'string', menu: 'ACT', defaultValue: '揮劍' } } },
        '---',
        { opcode: 'whenPaint', blockType: 'hat', text: '當機甲上色', isEdgeActivated: false },
        { opcode: 'setColor', blockType: 'command', text: '把 [PART] 設成 [COLOR]', arguments: { PART: { type: 'string', menu: 'PART', defaultValue: '主裝甲' }, COLOR: { type: 'color', defaultValue: '#2652c4' } } },
        { opcode: 'setAntenna', blockType: 'command', text: '天線換成 [KIND]', arguments: { KIND: { type: 'string', menu: 'ANT', defaultValue: 'V' } } },
        { opcode: 'setShoulder', blockType: 'command', text: '肩甲大小設為 [SIZE] %', arguments: { SIZE: { type: 'number', defaultValue: 110 } } },
        { opcode: 'setWings', blockType: 'command', text: '背翼 [ONOFF]', arguments: { ONOFF: { type: 'string', menu: 'WING', defaultValue: '展開' } } },
        { opcode: 'setFinish', blockType: 'command', text: '塗裝質感 [KIND]', arguments: { KIND: { type: 'string', menu: 'FIN', defaultValue: '金屬' } } },
        { opcode: 'setSpikes', blockType: 'command', text: '肩上尖刺 [ONOFF]', arguments: { ONOFF: { type: 'string', menu: 'ONOFF', defaultValue: '裝上' } } },
        { opcode: 'setVisor', blockType: 'command', text: '護目鏡 [ONOFF]', arguments: { ONOFF: { type: 'string', menu: 'ONOFF', defaultValue: '裝上' } } },
        { opcode: 'setName', blockType: 'command', text: '機甲名字叫 [TEXT]', arguments: { TEXT: { type: 'string', defaultValue: '閃電號' } } },
      ],
      menus: {
        ACT: { acceptReporters: false, items: ACTS },
        PART: { acceptReporters: false, items: PARTS },
        ANT: { acceptReporters: false, items: ['V', '單角', '無'] },
        WING: { acceptReporters: false, items: ['展開', '收起'] },
        FIN: { acceptReporters: false, items: ['亮面', '霧面', '金屬'] },
        ONOFF: { acceptReporters: false, items: ['裝上', '拿掉'] },
      },
    };
  }
  whenStart() { return false; } whenTurn() { return false; } whenPaint() { return false; }
  forward() {} back() {} slash() {} laser() {} shield() {} charge() {} say() {}
  distance() { return 6; } myHp() { return 12; } enemyHp() { return 12; } myEnergy() { return 2; } enemyEnergy() { return 2; }
  enemyLast() { return '無'; } myLast() { return '無'; } turn() { return 1; } round() { return 1; } behind() { return 2; } orbDistance() { return 0; }
  myWins() { return 0; } enemyWins() { return 0; } lastTaken() { return 0; } lastDealt() { return 0; } enemyPos() { return 2; }
  inSlash() { return false; } inLaser() { return true; } hasOrb() { return false; } enemyDid() { return false; }
  setColor() {} setAntenna() {} setShoulder() {} setWings() {} setFinish() {} setSpikes() {} setVisor() {} setName() {}
}

// 只留下在機甲裡有作用的積木；每一類只留能用的那幾塊
const ALLOW = {
  motion: ['motion_movesteps', 'motion_xposition'],
  looks: ['looks_sayforsecs', 'looks_say', 'looks_thinkforsecs', 'looks_think'],
  events: ['event_whenflagclicked', 'event_whenbroadcastreceived', 'event_broadcast', 'event_broadcastandwait'],
  sensing: ['sensing_timer'],
};
const KEEP = new Set(['mech', 'motion', 'looks', 'events', 'control', 'sensing', 'operators', 'variables', 'myBlocks']);
const DROP_BLOCKS = new Set(['control_wait', 'control_wait_until', 'control_start_as_clone', 'control_create_clone_of', 'control_delete_this_clone']);
function filterToolbox(xml) {
  if (!xml || xml.includes('data-mech-filtered')) return null;
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const root = doc.documentElement; if (!root || root.nodeName === 'parsererror') return null;
  let mech = null;
  [...root.children].forEach(c => {
    if (c.nodeName !== 'category') return;
    const id = c.getAttribute('toolboxitemid') || c.getAttribute('id') || '';
    if (id === 'mech') mech = c;
    if (!KEEP.has(id)) { c.remove(); return; }
    const allow = ALLOW[id];
    [...c.children].forEach(b => {
      if (b.nodeName !== 'block') return;
      const t = b.getAttribute('type');
      if ((allow && !allow.includes(t)) || DROP_BLOCKS.has(t)) b.remove();
    });
    if (allow) { // 把剩下的積木之間多餘的分隔線清掉
      let prevSep = true; [...c.children].forEach(b => { const sep = b.nodeName === 'sep' || b.nodeName === 'label'; if (sep && prevSep) b.remove(); prevSep = sep; });
    }
  });
  if (mech) root.insertBefore(mech, root.firstChild);
  root.setAttribute('data-mech-filtered', '1');
  return new XMLSerializer().serializeToString(doc);
}

function loadScript(src) {
  const once = k => new Promise((res, rej) => {
    if (window.GUI) return res();
    const s = document.createElement('script'); s.src = src + (k ? '?r=' + k : ''); s.onload = res; s.onerror = () => { s.remove(); rej(new Error('編輯器下載失敗')); };
    document.head.append(s);
  });
  return (async () => { let e; for (let k = 0; k < 3; k++) { try { return await once(k); } catch (x) { e = x; await new Promise(r => setTimeout(r, 1500 * (k + 1))); } } throw new Error('Scratch 編輯器下載失敗（網路不穩），請重新整理網頁'); })();
}
export function preload() { loadScript('/editor/scratch-gui-standalone.js').catch(() => {}); }

export function mount(slot) {
  if (!ed.host) { ed.host = document.createElement('div'); ed.host.id = 'scratchHost'; }
  slot.append(ed.host);
  if (ed.ready) return ed.ready;
  ed.ready = loadScript('/editor/scratch-gui-standalone.js').then(() => new Promise(resolve => {
    GUI.setAppElement(ed.host);
    const state = new GUI.EditorState({ locale: 'zh-tw' });
    ed.store = state.store;
    const root = GUI.createStandaloneRoot(state, ed.host);
    root.render({ menuBarHidden: true, canSave: false, canEditTitle: false, backpackVisible: false, onVmInit: vm => {
      ed.vm = vm; window.__vm = vm;
      try { const em = vm.extensionManager, sn = em._registerInternalExtension(new MechExtension()); em._loadedExtensions.set('mech', sn); } catch (e) { console.error('mech extension', e); }
      vm.on('PROJECT_CHANGED', () => ed.onChange && ed.onChange());
    } });
    state.store.subscribe(() => {
      const st = state.store.getState(), xml = st.scratchGui && st.scratchGui.toolbox && st.scratchGui.toolbox.toolboxXML;
      const f = filterToolbox(xml); if (f) state.store.dispatch({ type: 'scratch-gui/toolbox/UPDATE_TOOLBOX', toolboxXML: f });
    });
    state.store.dispatch(GUI.setProjectId(String(GUI.defaultProjectId)));
    const t = setInterval(() => { if (ed.vm && ed.vm.editingTarget) { clearInterval(t); setTimeout(resolve, 300); } }, 200);
  })).catch(e => { ed.ready = null; throw e; });
  return ed.ready;
}

export async function loadProject(json) {
  ed.vm.stopAll();
  const pj = typeof json === 'string' ? JSON.parse(json) : json;
  pj.extensions = Array.from(new Set([...(pj.extensions || []), 'mech']));
  await ed.vm.loadProject(JSON.stringify(pj));
  const sp = ed.vm.runtime.targets.find(t => !t.isStage && t.isOriginal);
  if (sp) ed.vm.setEditingTarget(sp.id);
}
export const projectJSON = () => ed.vm.toJSON();
export const stopAll = () => ed.vm && ed.vm.stopAll();
