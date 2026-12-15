import { hiddenOverview, overviewLayout, saveProfile } from '../core/profile.js';
import { render } from '../core/navigation.js';
import { dialog, options } from '../core/ui.js';
import { isModuleEnabled } from '../core/modules.js';

const names={tasks:'Мой день',inbox:'Внимание',projects:'Проекты',finance:'Финансы',ideas:'Идеи'};
const widths={0:'Авто',4:'Треть',6:'Половина',8:'Две трети',12:'Вся строка'};
const heights={0:'По содержимому',240:'240 px',360:'360 px',480:'480 px'};

export function overviewBlocks(reset=false) {
  const saved=reset?[]:overviewLayout();
  const ids=new Set([...saved.map(item=>item.id),...Object.keys(names)]);
  return [...ids].map(id=>({id,width:0,height:0,...saved.find(item=>item.id===id),
    hidden:!reset && hiddenOverview().includes(id)}));
}

function span(item,shown) {
  if (item.width) return item.width;
  const primary=id=>id==='tasks' || id==='inbox';
  const peers=shown.filter(other=>primary(item.id)===primary(other.id));
  if (peers.length===1) return 12;
  if (peers.length===2) {
    const other=peers.find(peer=>peer!==item);
    if (other.width) return other.width===12?12:12-other.width;
    return primary(item.id)?(item.id==='tasks'?8:4):6;
  }
  return 4;
}

export function gridStyle(item,shown) {
  return `--span:${span(item,shown)};--block-height:${item.height?item.height+'px':'auto'}`;
}

export function customize() {
  let items=overviewBlocks();
  const enabled=()=>items.filter(item=>isModuleEnabled(item.id));
  const shown=()=>enabled().filter(item=>!item.hidden);
  let selected=shown()[0];
  dialog.innerHTML=`<form class="dialog-inner overview-settings">
    <h2 id="dialog-title">Мой обзор</h2>
    <p class="meta">Перетаскивай блоки за название, меняй размер за угол. Настройки видны только тебе.</p>
    <div class="layout-choices">${enabled().map(({id,hidden})=>
      `<label><input type="checkbox" value="${id}" ${hidden?'':'checked'}>${names[id]}</label>`).join('')}</div>
    <div class="layout-preview" role="group" aria-label="Расположение блоков"></div>
    <div class="layout-fields">
      <label>Позиция<select name="position"></select></label>
      <label>Ширина<select name="width">${options(widths,'0')}</select></label>
      <label>Высота<select name="height">${options(heights,'0')}</select></label>
    </div>
    <p class="meta">На телефоне блоки идут в одну колонку в выбранном порядке.</p>
    <p role="alert" class="dialog-error" hidden></p>
    <div class="dialog-actions"><button type="button" class="text-btn" data-default>Сбросить</button>
      <div class="actions"><button type="button" class="button" data-action="close">Отмена</button>
      <button class="button primary" type="submit">Сохранить</button></div></div></form>`;
  const form=dialog.querySelector('form');
  const grid=form.querySelector('.layout-preview');
  const fields=form.querySelector('.layout-fields');
  const {position,width,height}=form.elements;
  const block=id=>items.find(item=>item.id===id);
  function draw() {
    const list=shown();
    if (!list.includes(selected)) selected=list[0];
    grid.innerHTML=list.map(item=>`<div data-tile="${item.id}" style="${gridStyle(item,list)};--preview-height:${item.height?item.height/4:76}px">
      <button type="button" aria-pressed="${selected===item}">${names[item.id]}</button>
      <span data-resize aria-hidden="true"></span></div>`).join('') || '<p class="meta">Выбери блоки для обзора.</p>';
    fields.hidden=!selected;
    if (!selected) return;
    position.innerHTML=list.map((item,i)=>`<option value="${item.id}" ${item===selected?'selected':''}>${i+1}</option>`).join('');
    width.value=selected.width;
    height.value=selected.height;
  }
  function move(target) {
    const index=items.indexOf(target);
    items.splice(items.indexOf(selected),1);
    items.splice(index,0,selected);
  }
  form.onchange=({target})=>{
    if (target.type==='checkbox') {
      const item=block(target.value);
      item.hidden=!target.checked;
      if (target.checked) selected=item;
    } else if (target===position) move(block(position.value));
    else if (target===width || target===height) selected[target.name]=Number(target.value);
    draw();
  };
  form.querySelector('[data-default]').onclick=()=>{
    items=overviewBlocks(true);
    for (const box of form.querySelectorAll('input')) box.checked=true;
    draw();
  };
  grid.onclick=event=>{
    const tile=event.target.closest('[data-tile]');
    if (!tile || event.detail) return;
    selected=block(tile.dataset.tile);
    draw();
    grid.querySelector('[aria-pressed=true]').focus();
  };
  grid.onpointerdown=event=>{
    const tile=event.target.closest('[data-tile]');
    if (!tile || event.button!==0 || !event.isPrimary) return;
    selected=block(tile.dataset.tile);
    const resize=event.target.hasAttribute('data-resize');
    const original={...selected};
    const start=span(selected,shown());
    grid.setPointerCapture(event.pointerId);
    const nearest=(values,n)=>values.reduce((a,b)=>Math.abs(a-n)<Math.abs(b-n)?a:b);
    let target;
    grid.onpointermove=e=>{
      const dx=e.clientX-event.clientX,dy=e.clientY-event.clientY;
      if (resize) {
        const w=nearest([4,6,8,12],start+dx*12/grid.clientWidth);
        const h=nearest([240,360,480],(original.height || 304)+dy*4);
        const nextWidth=w===start?original.width:w;
        const nextHeight=Math.abs(dy)<8?original.height:h;
        if (selected.width===nextWidth && selected.height===nextHeight) return;
        selected.width=nextWidth;
        selected.height=nextHeight;
        draw();
        return;
      }
      tile.classList.add('moving');
      tile.style.transform=`translate(${dx}px,${dy}px)`;
      target?.classList.remove('drop');
      target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-tile]');
      if (!grid.contains(target)) target=null;
      target?.classList.add('drop');
    };
    grid.onlostpointercapture=()=>{
      grid.onpointermove=grid.onpointerup=grid.onlostpointercapture=null;
      Object.assign(selected,original);
      draw();
    };
    grid.onpointerup=()=>{
      grid.onpointermove=grid.onpointerup=grid.onlostpointercapture=null;
      if (target) move(block(target.dataset.tile));
      draw();
      grid.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    };
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    const error=form.querySelector('[role=alert]');
    if (form.inert) return;
    form.inert=true;
    const preventCancel=e=>e.preventDefault();
    dialog.addEventListener('cancel',preventCancel);
    try {
      await saveProfile({hiddenOverview:items.filter(i=>i.hidden).map(i=>i.id),
        overviewLayout:items.map(({id,width,height})=>({id,width,height}))});
      if (!form.isConnected || !dialog.open) return;
      dialog.close();
      render();
      document.querySelector('[data-customize-overview]')?.focus();
    } catch (e) {
      error.hidden=false;
      error.textContent=e.message;
      form.inert=false;
    } finally {
      dialog.removeEventListener('cancel',preventCancel);
    }
  };
  draw();
  dialog.showModal();
}
