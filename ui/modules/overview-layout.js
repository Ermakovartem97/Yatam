import { hiddenOverview, overviewLayout, saveProfile } from '../core/profile.js';
import { render } from '../core/navigation.js';
import { options } from '../core/ui.js';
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

export function customize(root,grid) {
  let items=overviewBlocks();
  const enabled=()=>items.filter(item=>isModuleEnabled(item.id));
  const shown=()=>enabled().filter(item=>!item.hidden);
  let selected=shown()[0];
  const form=document.createElement('form');
  form.className='overview-settings card';
  form.innerHTML=`<div class="layout-bar"><h1>Мой обзор</h1>
      <div class="actions"><button type="button" class="text-btn" data-default>Сбросить</button>
      <button type="button" class="button" data-cancel>Отмена</button>
      <button class="button primary" type="submit">Сохранить</button></div></div>
    <p class="meta">Перетащи блок за заголовок. Меняй размер за правый нижний угол.</p>
    <div class="layout-choices">${enabled().map(({id,hidden})=>
      `<label><input type="checkbox" value="${id}" ${hidden?'':'checked'}>${names[id]}</label>`).join('')}</div>
    <div class="layout-fields">
      <strong data-selected></strong>
      <label>Позиция<select name="position"></select></label>
      <label>Ширина<select name="width">${options(widths,'0')}</select></label>
      <label>Высота<select name="height">${options(heights,'0')}</select></label>
    </div>
    <p role="alert" class="dialog-error" hidden></p>`;
  root.querySelector('.studio-heading').replaceWith(form);
  grid.classList.add('layout-editing');
  root.querySelector('[data-overview-empty]')?.remove();
  const tiles=new Map();
  for (const tile of grid.children) {
    const id=tile.dataset.block;
    tiles.set(id,tile);
    tile.firstElementChild.inert=true;
    tile.insertAdjacentHTML('beforeend',`<button type="button" data-grip aria-label="Настроить блок «${names[id]}»"></button><span data-resize aria-hidden="true"></span>`);
  }
  const fields=form.querySelector('.layout-fields');
  const {position,width,height}=form.elements;
  const block=id=>items.find(item=>item.id===id);
  function draw() {
    const list=shown();
    if (!list.includes(selected)) selected=list[0];
    enabled().forEach((item,index)=>{
      const tile=tiles.get(item.id);
      if (grid.children[index]!==tile) grid.insertBefore(tile,grid.children[index]);
      tile.hidden=item.hidden;
      if (item.hidden) return;
      tile.style.cssText=gridStyle(item,list);
      tile.querySelector('[data-grip]').setAttribute('aria-pressed',String(item===selected));
    });
    fields.hidden=!selected;
    if (!selected) return;
    fields.querySelector('[data-selected]').textContent=names[selected.id];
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
    const tile=event.target.closest('[data-block]');
    if (!tile) return;
    selected=block(tile.dataset.block);
    draw();
  };
  grid.onpointerdown=event=>{
    const tile=event.target.closest('[data-block]');
    if (!tile || !event.target.matches('[data-grip],[data-resize]') || event.button!==0 || !event.isPrimary) return;
    selected=block(tile.dataset.block);
    draw();
    const resize=event.target.hasAttribute('data-resize');
    const bounds=grid.getBoundingClientRect(),initial=tile.getBoundingClientRect();
    const startHeight=tile.offsetHeight;
    const startScroll=window.scrollY;
    const original={...selected};
    const start=span(selected,shown());
    grid.setPointerCapture(event.pointerId);
    const nearest=(values,n)=>values.reduce((a,b)=>Math.abs(a-n)<Math.abs(b-n)?a:b);
    let target,frame;
    function update(e) {
      cancelAnimationFrame(frame);
      if (!grid.isConnected) return;
      const edge=e.clientY<56?-1:e.clientY>innerHeight-56?1:0;
      if (edge) {
        const before=window.scrollY;
        window.scrollBy({top:edge*8,behavior:'instant'});
        if (window.scrollY!==before) frame=requestAnimationFrame(()=>update(e));
      }
      const dx=e.clientX-event.clientX,dy=e.clientY-event.clientY+window.scrollY-startScroll;
      if (resize) {
        const w=nearest([4,6,8,12],start+(matchMedia('(max-width:900px)').matches?0:dx*12/grid.clientWidth));
        const h=nearest([240,360,480],startHeight+dy);
        const nextWidth=w===start?original.width:w;
        const nextHeight=Math.abs(dy)<8?original.height:h;
        if (selected.width===nextWidth && selected.height===nextHeight) return;
        selected.width=nextWidth;
        selected.height=nextHeight;
        draw();
        return;
      }
      tile.classList.add('moving');
      const x=Math.max(bounds.left-initial.left,Math.min(bounds.right-initial.right,dx));
      const y=Math.max(bounds.top-initial.top,Math.min(bounds.bottom-initial.bottom,dy));
      tile.style.transform=`translate(${x}px,${y}px)`;
      target?.classList.remove('drop');
      target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-block]');
      if (!target || target===tile || !grid.contains(target)) target=null;
      target?.classList.add('drop');
    }
    grid.onpointermove=e=>{if (e.pointerId===event.pointerId) update(e)};
    function finish(cancel) {
      cancelAnimationFrame(frame);
      grid.onpointermove=grid.onpointerup=grid.onlostpointercapture=null;
      tile.classList.remove('moving');
      tile.style.transform='';
      target?.classList.remove('drop');
      if (cancel) Object.assign(selected,original);
      else if (target) move(block(target.dataset.block));
      draw();
      tile.querySelector('[data-grip]').focus({preventScroll:true});
    }
    grid.onlostpointercapture=e=>{if (e.pointerId===event.pointerId) finish(true)};
    grid.onpointerup=e=>{if (e.pointerId===event.pointerId) finish(false)};
  };
  function close() {
    render();
    root.querySelector('[data-customize-overview]')?.focus();
  }
  form.querySelector('[data-cancel]').onclick=close;
  form.onsubmit=async event=>{
    event.preventDefault();
    const error=form.querySelector('[role=alert]');
    if (form.inert) return;
    form.inert=true;
    grid.inert=true;
    try {
      await saveProfile({hiddenOverview:items.filter(i=>i.hidden).map(i=>i.id),
        overviewLayout:items.map(({id,width,height})=>({id,width,height}))});
      if (form.isConnected) close();
    } catch (e) {
      error.hidden=false;
      error.textContent=e.message;
      form.inert=false;
      grid.inert=false;
    }
  };
  draw();
  form.querySelector('[data-cancel]').focus({preventScroll:true});
}

document.addEventListener('keydown',event=>{
  if (event.key==='Escape' && !document.querySelector('dialog[open]') && !event.target.matches('select')) {
    document.querySelector('.overview-settings:not([inert]) [data-cancel]')?.click();
  }
});
