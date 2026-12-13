import { aiRequest } from '../core/agents.js';
import { isModuleEnabled } from '../core/modules.js';
import { data,report } from '../core/store.js';
import { esc,heading } from '../core/ui.js';
import { checkRefs,taskSignals,blocker } from './task-links.js';

const types={assigned:'Назначения',mention:'Упоминания',reply:'Ответы',due:'Сроки',review:'На проверку',error:'Ошибки'};
const flows={week:'Итоги недели',silent:'Задачи без ответа',reply:'Новый ответ',steps:'Подзадачи завершены'};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date());
const request=(body,suffix='')=>aiRequest('desk&day='+today()+suffix,body);
export const priorities=async()=> (await request(undefined,'&focus=1')).focus;
export const setFocus=(key,active)=>request({kind:'focus',key,stamp:active?today():''});
let filter='all';
const count=items=>{
  const unread=items.filter(item=>!item.read).length;
  for (const element of document.querySelectorAll('[data-inbox-count]')) element.textContent=String(unread);
};

function row(r) {
  const task=r.task && data.tasks.find(t=>t.id===r.task);
  if (r.task && !task) return '';
  const label=task?.title || r.title || flows[r.trigger];
  const tags=Object.keys(r.events).map(k=>k==='due'?('Срок · '+task.due):types[k]);
  const b=task && blocker(task);
  return `<article class="mail-item" data-key="${esc(r.key)}" data-read="${r.read}">
    <div><button class="row-link" ${task?`data-action="task" data-id="${esc(task.id)}"`:`data-route="${esc(r.route)}"`} data-mail-open>${esc(label)}</button>
    <div class="meta">${esc(tags.join(' · '))}${r.time?' · '+new Date(r.time).toLocaleDateString('ru-RU'):''}</div>
    ${task?taskSignals(task):''}
    ${b?`<button class="text-btn" data-action="task" data-id="${esc(b.id)}">Открыть препятствие →</button>`:''}</div>
    <button class="button quiet" data-mark>${r.read?'Не прочитано':'Прочитано'}</button></article>`;
}

async function mount(panel) {
  const result=await request();
  if (!panel.isConnected) return;
  const {items,muted}=result;
  panel.innerHTML=`<div class="mail-head"><div class="day-switch">${Object.entries({all:'Все',new:'Новые',review:'На проверку',error:'Ошибки'}).map(([id,title])=>
    `<button data-filter-mail="${id}">${title}</button>`).join('')}</div>
    <details><summary>Уведомления</summary><div>${Object.entries(types).map(([id,title])=>
      `<label class="skill-check"><input type="checkbox" data-mute="${id}" ${muted.includes(id)?'':'checked'}>${title}</label>`).join('')}</div></details></div>
    <div data-mails></div>`;
  function show() {
    count(items);
    panel.querySelectorAll('[data-filter-mail]').forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.filterMail===filter)));
    const visible=items.filter(r=>filter==='all' || (filter==='new'?!r.read:Object.hasOwn(r.events,filter)));
    panel.querySelector('[data-mails]').innerHTML=visible.map(row).join('') || '<p class="meta">Здесь пока нет событий.</p>';
    checkRefs(panel);
  }
  show();
  panel.onclick=async e=>{
    const button=e.target.closest('button');
    if (!button) return;
    if (button.dataset.filterMail) { filter=button.dataset.filterMail; show(); return; }
    const r=items.find(r=>r.key===button.closest('[data-key]')?.dataset.key);
    if (!r || !button.matches('[data-mark],[data-mail-open]')) return;
    if (r.task && button.hasAttribute('data-mail-open')) setTimeout(()=>{
      const form=document.querySelector('dialog[open] .task-modal');
      if (!form) return;
      const target=r.events.review || r.events.error?form.querySelector('[data-assistant]'):
        r.events.mention || r.events.reply?form.querySelector('[data-task-discussion]'):null;
      if (target) {
        if (target.matches('details')) target.open=true;
        target.scrollIntoView({block:'center'});
      }
    });
    const read=button.hasAttribute('data-mail-open') || !r.read;
    if (read===r.read) return;
    try {
      await request({kind:'seen',key:r.key,stamp:read?r.stamp:''});
      r.read=read;
      if (panel.isConnected) show();
    } catch (e) { report(e); }
  };
  panel.onchange=async e=>{
    const input=e.target;
    if (!input.dataset.mute) return;
    input.disabled=true;
    try {
      await request({kind:'mute',key:input.dataset.mute,stamp:input.checked?'':'1'});
      await mount(panel);
      panel.querySelector('details').open=true;
      panel.querySelector('[data-mute="'+input.dataset.mute+'"]').focus();
    } catch (error) { input.checked=!input.checked; input.disabled=false; report(error); }
  };
}

export async function refreshInbox() {
  if (!isModuleEnabled('inbox')) return;
  const panel=document.querySelector('[data-mailbox]');
  if (panel && !panel.querySelector('details[open]') && !panel.contains(document.activeElement)) return mount(panel);
  if (document.querySelector('[data-inbox-count]')) count((await request()).items);
}

export default {
  id:'inbox',title:'Входящие',icon:'▱',
  render() {
    return heading('Входящие','Назначения, обсуждения и результаты на проверку')+
      '<section class="skill-pane skill-stack" data-mailbox>Открываю события…</section>';
  },
  afterRender(root) {
    const panel=root.querySelector('[data-mailbox]');
    if (panel) mount(panel).catch(e=>{panel.textContent=e.message;});
  },
  search:()=>[{kind:'route',id:'inbox',label:'Результаты на проверку',detail:'Входящие',context:'упоминания ответы назначения ошибки'}]
};
