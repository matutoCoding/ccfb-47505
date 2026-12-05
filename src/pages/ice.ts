import { iceModel, PEBBLE_LABEL, type Pebble } from '../physics';
import { state, toast } from '../state';
import { getAllProfiles, saveProfile, deleteProfile } from '../db';

/** 冰场页:冰温 + 点冰颗粒状态 → 摩擦/弧线系数,可存为冰面档案 */
export function renderIcePage(): void {
  const el = document.getElementById('page-ice')!;
  el.innerHTML = `
    <div class="layout">
      <div class="panel" style="width:360px">
        <h3>冰面状态录入</h3>
        <div class="row">
          <label>冰温</label>
          <input type="range" id="ice-temp" min="-9" max="-2" step="0.5" value="${state.ice.tempC}">
          <output id="ice-temp-out">${state.ice.tempC.toFixed(1)}℃</output>
        </div>
        <h4>点冰颗粒状态</h4>
        <div class="row"><label></label>
          <select id="ice-pebble">
            <option value="fresh">新鲜颗粒(刚打点)</option>
            <option value="normal">正常磨损</option>
            <option value="worn">严重磨损(场次后段)</option>
          </select>
        </div>
        <h4>物理系数(自动计算)</h4>
        <div class="row"><label>摩擦系数 μ</label><output id="ice-mu"></output></div>
        <div class="row"><label>弧线系数</label><output id="ice-curl"></output></div>
        <div class="row"><label>冰面特点</label><span id="ice-desc" class="muted"></span></div>
        <div class="btnrow">
          <input type="text" id="profile-name" placeholder="档案名,如:早场新冰" style="flex:1;background:var(--panel2);color:var(--fg);border:1px solid #2c4d6d;border-radius:5px;padding:7px 9px;">
          <button class="btn secondary" id="save-profile">保存档案</button>
        </div>
      </div>
      <div class="panel" style="flex:1">
        <h3>冰面档案</h3>
        <div class="profiles" id="profiles"></div>
      </div>
    </div>
  `;

  const temp = el.querySelector<HTMLInputElement>('#ice-temp')!;
  const tempOut = el.querySelector<HTMLOutputElement>('#ice-temp-out')!;
  const pebble = el.querySelector<HTMLSelectElement>('#ice-pebble')!;
  pebble.value = state.ice.pebble;

  const update = () => {
    state.ice.tempC = parseFloat(temp.value);
    state.ice.pebble = pebble.value as Pebble;
    tempOut.textContent = `${state.ice.tempC.toFixed(1)}℃`;
    const m = iceModel(state.ice);
    el.querySelector('#ice-mu')!.textContent = m.mu.toFixed(5);
    el.querySelector('#ice-curl')!.textContent = m.curlK.toFixed(5);
    const speed = m.mu < 0.0076 ? '偏快(滑得远)' : m.mu > 0.0084 ? '偏慢(费力)' : '正常';
    const curl = m.curlK > 0.0046 ? '弧线大' : m.curlK < 0.0036 ? '弧线小(直)' : '弧线正常';
    el.querySelector('#ice-desc')!.textContent = `${speed} · ${curl} · ${PEBBLE_LABEL[state.ice.pebble]}`;
  };
  temp.addEventListener('input', update);
  pebble.addEventListener('change', update);
  update();

  el.querySelector('#save-profile')!.addEventListener('click', async () => {
    const name = el.querySelector<HTMLInputElement>('#profile-name')!.value.trim();
    if (!name) {
      toast('请先填写档案名');
      return;
    }
    await saveProfile({ name, ice: { ...state.ice } });
    toast(`已保存冰面档案「${name}」`);
    refreshProfiles();
  });

  const refreshProfiles = async () => {
    const list = await getAllProfiles();
    const box = el.querySelector('#profiles')!;
    if (list.length === 0) {
      box.innerHTML = '<div class="muted">暂无档案,录入冰面状态后可保存。</div>';
      return;
    }
    box.innerHTML = '';
    for (const p of list) {
      const item = document.createElement('div');
      item.className = 'profileitem';
      item.innerHTML = `<span>${p.name} — ${p.ice.tempC.toFixed(1)}℃ · ${PEBBLE_LABEL[p.ice.pebble]}</span>`;
      const use = document.createElement('button');
      use.className = 'btn secondary';
      use.textContent = '使用';
      use.addEventListener('click', () => {
        state.ice = { ...p.ice };
        toast(`已切换到「${p.name}」`);
        renderIcePage();
      });
      const del = document.createElement('button');
      del.className = 'btn danger';
      del.textContent = '删除';
      del.addEventListener('click', async () => {
        await deleteProfile(p.name);
        refreshProfiles();
      });
      item.append(use, del);
      box.appendChild(item);
    }
  };
  refreshProfiles();
}
