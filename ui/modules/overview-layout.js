import { hiddenOverview, overviewLayout, saveProfile } from '../core/profile.js';
import { render } from '../core/navigation.js';
import { isModuleEnabled } from '../core/modules.js';

const names={tasks:'Мой день',inbox:'Внимание',projects:'Проекты',finance:'Финансы',ideas:'Идеи'};
const widths=[4,6,8,12],heights=[240,360,480];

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

function displaySpan(tile,item,list) {
  return Number(tile.style.getPropertyValue('--fill')) || span(item,list);
}

export function gridStyle(item,shown) {
  return `--span:${span(item,shown)};--block-height:${item.height?item.height+'px':'auto'};--fixed:${item.width}`;
}

// Four-pixel grid tracks include the 12px gutter below each card.
function measureRows(tiles) {
  const rows=tiles.map(el=>{
    const fixed=parseInt(el.style.getPropertyValue('--block-height'),10);
    return Math.ceil((fixed || el.getBoundingClientRect().height)/4)+3;
  });
  tiles.forEach((el,i)=>el.style.setProperty('--rows',rows[i]));
}

function pack(grid) {
  const tiles=[...grid.children].filter(el=>!el.hidden);
  for (const el of tiles) el.style.removeProperty('--fill');
  if (matchMedia('(max-width:900px)').matches || !grid.clientWidth) return;
  measureRows(tiles);
  grid.classList.add('packed');
  // Measure layout coordinates, unaffected by transforms during a gesture.
  const unit=(grid.clientWidth+12)/12;
  for (const el of tiles) {
    if (Number(el.style.getPropertyValue('--fixed'))) continue;
    const left=el.offsetLeft,top=el.offsetTop,bottom=top+el.offsetHeight;
    let right=grid.clientWidth+12;
    for (const other of tiles) {
      if (other.offsetLeft>left && other.offsetTop<bottom && other.offsetTop+other.offsetHeight>top) {
        right=Math.min(right,other.offsetLeft);
      }
    }
    const fit=widths.findLast(w=>w<=Math.round((right-left)/unit));
    if (fit>Number(el.style.getPropertyValue('--span'))) {
      el.style.setProperty('--fill',fit);
      measureRows([el]);
    }
  }
}

export function watchOverview(grid) {
  let frame;
  const observer=new ResizeObserver(entries=>{
    cancelAnimationFrame(frame);
    if (!grid.isConnected) return observer.disconnect();
    // Reserve room before paint when task lists or inbox contents change.
    measureRows(entries.map(entry=>entry.target).filter(el=>!el.hidden));
    frame=requestAnimationFrame(()=>{if (grid.isConnected) pack(grid)});
  });
  for (const tile of grid.children) observer.observe(tile);
  pack(grid);
  return observer;
}

export function customize(root,grid) {
  let items=overviewBlocks();
  const enabled=()=>items.filter(item=>isModuleEnabled(item.id));
  const shown=()=>enabled().filter(item=>!item.hidden);
  let selected=shown()[0];
  const form=document.createElement('form');
  form.className='overview-settings card';
  form.innerHTML=`<div class="layout-bar"><h1>Мой обзор</h1>
      <button type="button" class="button" aria-expanded="false" aria-controls="layout-choices">Виджеты</button>
      <button type="button" class="text-btn" data-cancel>Отмена</button>
      <button class="button primary" type="submit">Сохранить</button></div>
    <div id="layout-choices" hidden>
      <div class="layout-choices">${enabled().map(({id,hidden})=>
        `<label><input type="checkbox" value="${id}" ${hidden?'':'checked'}>${names[id]}</label>`).join('')}
        <button type="button" class="text-btn" data-default>Сбросить</button>
      </div>
      <p class="meta" id="layout-help">Перетаскивай за заголовок, меняй размер за нижний правый угол. С клавиатуры используй стрелки для перемещения, Shift со стрелками для размера и Home для авторазмера.</p>
    </div>
    <span class="sr-only" role="status"></span>
    <p role="alert" class="dialog-error" hidden></p>`;
  root.querySelector('.studio-heading').replaceWith(form);
  grid.classList.add('layout-editing');
  root.querySelector('[data-overview-empty]')?.remove();
  const tiles=new Map();
  for (const tile of grid.children) {
    const id=tile.dataset.block;
    tiles.set(id,tile);
    tile.firstElementChild.inert=true;
    tile.insertAdjacentHTML('beforeend',`<button type="button" data-grip aria-describedby="layout-help" aria-label="Настроить блок «${names[id]}»"></button><span data-resize aria-hidden="true"></span>`);
  }
  const toggle=form.querySelector('[aria-controls]');
  const choices=form.querySelector('#layout-choices');
  toggle.onclick=()=>{
    choices.hidden=!choices.hidden;
    toggle.setAttribute('aria-expanded',String(!choices.hidden));
  };
  if (!selected) toggle.click();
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
    pack(grid);
  }
  function move(target) {
    const index=items.indexOf(target);
    items.splice(items.indexOf(selected),1);
    items.splice(index,0,selected);
  }
  form.onchange=({target})=>{
    const item=block(target.value);
    item.hidden=!target.checked;
    if (target.checked) selected=item;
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
  grid.onkeydown=event=>{
    const {target,key,shiftKey}=event;
    if (!target.matches('[data-grip]') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(key)) return;
    event.preventDefault();
    selected=block(target.parentElement.dataset.block);
    const list=shown();
    const step=key==='ArrowLeft' || key==='ArrowUp'?-1:1;
    if (key==='Home') selected.width=selected.height=0;
    else if (!shiftKey) {
      const other=list[list.indexOf(selected)+step];
      if (other) move(other);
    } else if (key==='ArrowLeft' || key==='ArrowRight') {
      const current=displaySpan(target.parentElement,selected,list);
      selected.width=widths[widths.indexOf(current)+step] ?? selected.width;
    } else {
      const current=target.parentElement.offsetHeight;
      const next=step>0?heights.find(h=>h>current):heights.findLast(h=>h<current);
      selected.height=next ?? selected.height;
    }
    reflow(target.parentElement);
    target.focus();
    target.scrollIntoView({block:'nearest'});
    form.querySelector('[role=status]').textContent=`${names[selected.id]}, ${shown().indexOf(selected)+1} из ${list.length}, ширина ${displaySpan(target.parentElement,selected,list)} из 12, высота ${selected.height || 'авто'}`;
  };
  const shifts=new Map();
  function stopShifts() {
    for (const animation of shifts.values()) animation.cancel();
    shifts.clear();
  }
  const motion=()=>!document.documentElement.hasAttribute('data-reduce-motion') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  function reflow(active) {
    const peers=motion()?[...tiles.values()].filter(el=>el!==active && !el.hidden):[];
    const before=peers.map(el=>el.getBoundingClientRect());
    stopShifts();
    draw();
    const after=peers.map(el=>el.getBoundingClientRect());
    peers.forEach((el,i)=>{
      const x=before[i].left-after[i].left,y=before[i].top-after[i].top;
      const scale=before[i].width/after[i].width;
      if (!x && !y && scale===1) return;
      shifts.set(el,el.animate([{transform:`translate(${x}px,${y}px) scaleX(${scale})`},{transform:'none'}],
        {duration:180,easing:'cubic-bezier(.2,.8,.2,1)'}));
    });
  }
  grid.onpointerdown=event=>{
    const tile=event.target.closest('[data-block]');
    if (!tile || grid.onpointermove || !event.target.matches('[data-grip],[data-resize]') || event.button!==0 || !event.isPrimary) return;
    stopShifts();
    selected=block(tile.dataset.block);
    draw();
    const resize=event.target.hasAttribute('data-resize');
    const bounds=grid.getBoundingClientRect(),initial=tile.getBoundingClientRect();
    const startHeight=tile.offsetHeight;
    const startScroll=window.scrollY;
    const original={...selected};
    const start=displaySpan(tile,selected,shown());
    grid.setPointerCapture(event.pointerId);
    const nearest=(values,n)=>values.reduce((a,b)=>Math.abs(a-n)<Math.abs(b-n)?a:b);
    const card=tile.firstElementChild;
    const order=items.slice();
    const peers=shown().map(item=>tiles.get(item.id));
    // Keep hit zones independent of moving cards, including when widths differ.
    const slots=peers.map(el=>el.getBoundingClientRect());
    const origin=peers.indexOf(tile);
    let index=origin,frame;
    function preview(next) {
      if (next===index) return;
      move(shown()[next]);
      index=next;
      reflow(tile);
    }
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
        const w=nearest(widths,start+(matchMedia('(max-width:900px)').matches?0:dx*12/grid.clientWidth));
        const h=nearest(heights,startHeight+dy);
        const nextWidth=w===start?original.width:w;
        const nextHeight=Math.abs(dy)<8?original.height:h;
        if (selected.width===nextWidth && selected.height===nextHeight) return;
        selected.width=nextWidth;
        selected.height=nextHeight;
        reflow(tile);
        return;
      }
      if (!tile.classList.contains('moving') && Math.hypot(dx,dy)<4) return;
      tile.classList.add('moving');
      const px=event.clientX+dx,py=event.clientY+dy;
      const next=slots.findIndex(r=>px>=r.left && px<=r.right && py>=r.top && py<=r.bottom);
      if (next>=0) preview(next);
      else if (px<bounds.left || px>bounds.right || py<bounds.top || py>bounds.bottom) preview(origin);
      const slot=tile.getBoundingClientRect();
      const x=Math.max(bounds.left-initial.left,Math.min(bounds.right-initial.right,dx));
      const y=Math.max(bounds.top-initial.top,Math.min(bounds.bottom-initial.bottom,dy));
      card.style.translate=`${initial.left+x-slot.left}px ${initial.top+y-slot.top+startScroll-window.scrollY}px`;
    }
    grid.onpointermove=e=>{if (e.pointerId===event.pointerId) update(e)};
    function finish(cancel) {
      cancelAnimationFrame(frame);
      grid.onpointermove=grid.onpointerup=grid.onlostpointercapture=null;
      const from=card.style.translate;
      tile.classList.remove('moving');
      card.style.translate='';
      if (cancel) {
        stopShifts();
        items=order;
        Object.assign(selected,original);
      } else if (motion() && from) {
        shifts.set(card,card.animate([{translate:from},{translate:'0px 0px'}],{duration:140,easing:'ease-out'}));
      }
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
