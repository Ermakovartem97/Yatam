import { railIcon } from './rail.js';
import { esc } from './ui.js';
import { installedModules } from './modules.js';
import { canManageStudio, requestAccess, studioAccess } from './studio-access.js';

export function moduleSettingsPanel() {
  const modules=installedModules();
  return `<section class="studio-team-section module-settings">
    <h2>Модули студии</h2>
    <p class="meta">Включи нужные разделы переключателями справа. Порядок можно менять перетаскиванием. Настройки общие для команды, данные скрытых разделов сохраняются.</p>
    <p id="module-sort-help" class="sr-only">Пробел берёт модуль. Перемести стрелками вверх или вниз. Пробел сохраняет порядок, Escape отменяет.</p>
    <ol class="module-settings-list" aria-label="Порядок модулей">${modules.map(module=>{
      const active=!studioAccess.hiddenModules.includes(module.id);
      return `<li data-module-row="${esc(module.id)}">
        <button type="button" class="module-drag-handle" data-module-drag aria-pressed="false"
          aria-label="Переместить модуль «${esc(module.title)}»" aria-describedby="module-sort-help"><svg aria-hidden="true" width="16" height="20" viewBox="0 0 16 20" fill="currentColor">${[4,10,16].map(y=>`<circle cx="5" cy="${y}" r="1.5"/><circle cx="11" cy="${y}" r="1.5"/>`).join('')}</svg></button>
        <span class="module-settings-icon" aria-hidden="true">${railIcon(module.id,module.icon)}</span>
        <label class="module-setting-name" for="module-visible-${esc(module.id)}">${esc(module.title)}</label>
        <input id="module-visible-${esc(module.id)}" class="module-switch" type="checkbox" role="switch" ${active?'checked':''} data-module-visible>
      </li>`;
    }).join('')}</ol>
    <p class="module-settings-message meta" role="status"></p>
  </section>`;
}

export function bindModuleSettings(main,refreshRail) {
  let busy=false;
  let drag;
  const rows=list=>Array.from(list.children);

  async function save(change,control,expected={hiddenModules:studioAccess.hiddenModules,moduleOrder:studioAccess.moduleOrder}) {
    const panel=control.closest('#profile-modules');
    if (!panel || busy || !canManageStudio() || studioAccess.archived) return;
    const id=control.closest('[data-module-row]').dataset.moduleRow;
    const handle=control.matches('[data-module-drag]');
    busy=true;
    panel.setAttribute('aria-busy','true');
    panel.querySelectorAll('button,input').forEach(item=>item.disabled=true);
    panel.querySelector('[role="status"]').textContent='Сохранение…';
    let message='Изменения сохранены';
    try {
      await requestAccess({action:'modules',...change,expected});
      refreshRail();
    } catch (error) {
      message=error.message;
      try { await requestAccess(); refreshRail(); } catch { /* The last loaded order stays available. */ }
    } finally {
      panel.innerHTML=moduleSettingsPanel();
      panel.querySelector('[role="status"]').textContent=message;
      const row=panel.querySelector(`[data-module-row="${CSS.escape(id)}"]`);
      panel.removeAttribute('aria-busy');
      busy=false;
      row?.querySelector(handle?'[data-module-drag]':'[data-module-visible]')?.focus({preventScroll:true});
    }
  }

  function start(handle,pointer) {
    if (busy || drag || !canManageStudio() || studioAccess.archived) return;
    const row=handle.closest('[data-module-row]');
    const list=row.parentElement;
    const panel=list.closest('#profile-modules');
    drag={handle,row,list,panel,pointer,original:rows(list),
      expected:{hiddenModules:studioAccess.hiddenModules,moduleOrder:studioAccess.moduleOrder}};
    panel.dataset.reordering='';
    handle.setAttribute('aria-pressed','true');
    row.dataset.dragging='';
    if (pointer===undefined) panel.querySelector('[role="status"]').textContent='Модуль взят. Стрелки меняют позицию.';
  }

  function move(slot) {
    const {row,list,handle,panel,pointer}=drag;
    const items=rows(list);
    if (slot===items.indexOf(row)) return;
    const rest=items.filter(item=>item!==row);
    list.insertBefore(row,rest[slot] ?? null);
    if (pointer===undefined) {
      handle.focus({preventScroll:true});
      panel.querySelector('[role="status"]').textContent=`Позиция ${slot+1} из ${items.length}`;
    }
  }

  function finish(commit) {
    if (!drag) return;
    const {handle,row,list,panel,original,expected}=drag;
    drag=undefined;
    handle.setAttribute('aria-pressed','false');
    delete row.dataset.dragging;
    delete panel.dataset.reordering;
    const order=rows(list);
    if (commit && order.some((item,index)=>item!==original[index])) {
      save({moduleOrder:order.map(item=>item.dataset.moduleRow)},handle,expected);
    } else {
      if (!commit) list.append(...original);
      if (list.isConnected) handle.focus({preventScroll:true});
      panel.querySelector('[role="status"]').textContent=commit?'':'Перемещение отменено';
    }
  }

  main.addEventListener('change',event=>{
    const control=event.target;
    if (!control.matches('[data-module-visible]')) return;
    const id=control.closest('[data-module-row]').dataset.moduleRow;
    if (drag) { control.checked=!studioAccess.hiddenModules.includes(id); return; }
    const hidden=new Set(studioAccess.hiddenModules);
    if (control.checked) hidden.delete(id);
    else hidden.add(id);
    save({hiddenModules:[...hidden]},control);
  });

  main.addEventListener('pointerdown',event=>{
    const handle=event.target.closest('[data-module-drag]');
    if (!handle || !event.isPrimary || event.button!==0) return;
    start(handle,event.pointerId);
    if (drag?.pointer!==event.pointerId) return;
    event.preventDefault();
    drag.list.setPointerCapture(event.pointerId);
  });
  main.addEventListener('pointermove',event=>{
    if (!drag || drag.pointer!==event.pointerId) return;
    const slot=rows(drag.list).filter(item=>{
      if (item===drag.row) return false;
      const {top,height}=item.getBoundingClientRect();
      return event.clientY>top+height/2;
    }).length;
    move(slot);
  });
  main.addEventListener('pointerup',event=>{
    if (drag?.pointer===event.pointerId) finish(true);
  });
  for (const type of ['pointercancel','lostpointercapture']) {
    main.addEventListener(type,event=>{ if (drag?.pointer===event.pointerId) finish(false); });
  }
  main.addEventListener('keydown',event=>{
    const handle=event.target.closest('[data-module-drag]');
    if (!handle || event.repeat && [' ','Enter'].includes(event.key)) return;
    if (event.key===' ' || event.key==='Enter') {
      event.preventDefault();
      if (!drag) start(handle);
      else if (drag.handle===handle && drag.pointer===undefined) finish(true);
    } else if (drag?.handle===handle && drag.pointer===undefined) {
      if (event.key==='Escape' || event.key==='Tab') {
        if (event.key==='Escape') event.preventDefault();
        finish(false);
      } else if (event.key==='ArrowUp' || event.key==='ArrowDown') {
        event.preventDefault();
        const index=rows(drag.list).indexOf(drag.row);
        const next=index+(event.key==='ArrowUp'?-1:1);
        if (next>=0 && next<drag.list.children.length) move(next);
      }
    }
  });
  window.addEventListener('hashchange',()=>finish(false));
}
