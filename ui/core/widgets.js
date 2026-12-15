import { refreshInbox } from '../modules/inbox.js';
import { railIcon } from './rail.js';
import { isModuleEnabled } from './modules.js';
import { personalWidgets, saveProfile } from './profile.js';
import { studioEndpoint } from './studio-directory.js';
import { $, esc } from './ui.js';

const definitions={date:'Дата',clock:'Местное время',health:'Связь со студией',inbox:'Входящие'};
const dateFormat=new Intl.DateTimeFormat('ru-RU',{weekday:'short',day:'numeric',month:'short'});
const clockFormat=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'});
const formatters={date:dateFormat,clock:clockFormat};
const signals={checking:'Проверяем',ok:'В сети',unavailable:'Нет связи',offline:'Офлайн'};

let health='checking';
let checking=false;
let saving=false;

const supported=id=>Object.hasOwn(definitions,id) && (id!=='inbox' || isModuleEnabled('inbox'));
const visibleWidgets = () => personalWidgets().filter(supported);

function displayHealth() {
  const widget=$('[data-widget="health"]');
  if (!widget) return;
  widget.dataset.health=health;
  widget.querySelector('strong').textContent=signals[health];
}

async function checkHealth() {
  if (checking || document.hidden || !visibleWidgets().includes('health')) return;
  if (!navigator.onLine) {
    health='offline';
    displayHealth();
    return;
  }
  checking=true;
  try {
    const response=await fetch(studioEndpoint('/api/health'),{cache:'no-store',signal:AbortSignal.timeout(6000)});
    health=response.ok && (await response.json()).status==='ok' ? 'ok' : 'unavailable';
  } catch {
    health=navigator.onLine ? 'unavailable' : 'offline';
  } finally {
    checking=false;
    displayHealth();
  }
}

function displayClock() {
  if (document.hidden) return;
  const now=new Date();
  for (const [id,formatter] of Object.entries(formatters)) {
    const output=$(`[data-widget="${id}"] time`);
    if (!output) continue;
    const value=formatter.format(now);
    if (output.textContent!==value) {
      output.textContent=value;
      output.dateTime=now.toISOString();
    }
  }
}

const control = (id,action,label,content,disabled=false) =>
  `<button type="button" class="widget-control" data-widget-action="${action}" data-id="${id}" aria-label="${esc(label)}" ${disabled?'disabled':''}>${content}</button>`;

export function renderWidgets() {
  const selected=visibleWidgets();
  const available=Object.keys(definitions).filter(id=>supported(id) && !selected.includes(id));
  $('#widget-items').innerHTML=selected.map(id=>id==='inbox'?'<button type="button" class="widget-tile" data-route="inbox">Входящие <strong data-inbox-count>…</strong></button>':id==='health'
    ? `<div class="widget-tile" data-widget="health" title="Доступность сервера и хранилища студии"><span class="widget-signal" aria-hidden="true"></span><span class="sr-only">${definitions.health}</span><strong></strong></div>`
    : `<div class="widget-tile" data-widget="${id}" title="${definitions[id]} устройства">${railIcon(id)}<span class="sr-only">${definitions[id]}</span><time></time></div>`).join('');
  $('#widget-options').innerHTML=(selected.length?`<h2>На полосе</h2><ul class="widget-picker-list">${selected.map((id,index)=>{
    const label=definitions[id];
    return `<li data-widget-row="${id}" tabindex="-1"><span>${label}</span><div class="widget-controls">
      ${control(id,'left',`Переместить влево · ${label}`,'Влево',index===0)}${control(id,'right',`Переместить вправо · ${label}`,'Вправо',index===selected.length-1)}
      ${control(id,'remove',`Убрать · ${label}`,'×')}</div></li>`;
  }).join('')}</ul>`:'')+(available.length?`<h2>Добавить</h2><ul class="widget-picker-list">${available.map(id=>`<li>
    <button class="widget-add" type="button" data-widget-action="add" data-id="${id}"><span aria-hidden="true">＋</span>${definitions[id]}</button></li>`).join('')}</ul>`:'');
  displayClock();
  if (selected.includes('inbox')) void refreshInbox().catch(()=>{});
  displayHealth();
}

export function bindWidgets() {
  setInterval(()=>{ if (!document.hidden) void refreshInbox().catch(()=>{}); },30000);
  const picker=$('#widget-picker');
  const trigger=picker.querySelector('summary');
  renderWidgets();
  checkHealth();
  window.setInterval(displayClock,1000);
  window.setInterval(checkHealth,60000);
  document.addEventListener('visibilitychange',()=>{ displayClock(); checkHealth(); });
  window.addEventListener('online',checkHealth);
  window.addEventListener('offline',()=>{ health='offline'; displayHealth(); });

  document.addEventListener('click',event=>{
    if (picker.open && !picker.contains(event.target) && !saving) picker.open=false;
  });
  picker.addEventListener('keydown',event=>{
    if (event.key!=='Escape' || !picker.open) return;
    event.stopPropagation();
    picker.open=false;
    trigger.focus();
  });
  picker.addEventListener('click',async event=>{
    const button=event.target.closest('[data-widget-action]');
    if (!button || saving) return;
    const {id,widgetAction:action}=button.dataset;
    const ids=personalWidgets();
    const index=ids.indexOf(id);
    if (action==='add') {
      if (index!==-1) return;
      ids.push(id);
    } else {
      if (index===-1) return;
      if (action==='remove') ids.splice(index,1);
      else {
        const shown=visibleWidgets();
        const adjacent=shown.indexOf(id)+(action==='left'?-1:1);
        const neighbor=ids.indexOf(shown[adjacent]);
        if (neighbor<0) return;
        [ids[index],ids[neighbor]]=[ids[neighbor],ids[index]];
      }
    }
    const message=$('#widget-message');
    message.hidden=true;
    saving=true;
    picker.setAttribute('aria-busy','true');
    try {
      await saveProfile({widgets:ids});
      renderWidgets();
      checkHealth();
      if (picker.open) {
        const next=picker.querySelector(`[data-widget-action="${action}"][data-id="${id}"]:not(:disabled)`);
        (next ?? picker.querySelector(`[data-widget-row="${id}"]`) ?? picker.querySelector(`[data-widget-action="add"][data-id="${id}"]`) ?? trigger).focus();
      }
    } catch (error) {
      message.textContent=error.message;
      message.hidden=false;
    } finally {
      saving=false;
      picker.removeAttribute('aria-busy');
    }
  });
}
