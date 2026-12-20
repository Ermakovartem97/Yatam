import { railIcon } from '../core/rail.js';
import { aiRequest } from '../core/agents.js';
import { isModuleEnabled } from '../core/modules.js';
import { data,report } from '../core/store.js';
import { dueText, esc, heading, skeleton } from '../core/ui.js';
import { checkRefs,taskSignals,blocker } from './task-links.js';

const types={assigned:'Назначения',mention:'Упоминания',reply:'Ответы',due:'Сроки',review:'На проверку',error:'Ошибки'};
const flows={week:'Итоги недели',silent:'Задачи без ответа',reply:'Новый ответ',steps:'Подзадачи завершены'};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date());
const request=(body,suffix='')=>aiRequest('desk&day='+today()+suffix,body);
export const priorities=async (withInbox=false)=> (await (withInbox?events():request(undefined,'&focus=1'))).focus;
export const setFocus=(key,active)=>request({kind:'focus',key,stamp:active?today():''});
let filter='all';
const filters={
  all:['Все','Новых событий пока нет','Здесь появятся назначения, упоминания и ответы агентов.'],
  new:['Новые','Всё прочитано','Новые события появятся здесь.'],
  review:['На проверку','Нет результатов на проверку','Когда агент закончит работу, здесь можно будет открыть результат.'],
  error:['Ошибки','Нет сообщений об ошибках','Если запуск потребует внимания, здесь появятся подробности.']
};
let studio='',pending;
function events() {
  if (!pending) {
    const load=request().finally(()=>{ if (pending===load) pending=null; });
    pending=load;
  }
  return pending;
}
function count(items) {
  const unread=items.filter(item=>!item.read).length;
  const bell=document.querySelector('#bell');
  bell.querySelector('span').textContent=unread>99?'99+':unread || '';
  bell.title=unread?'Непрочитанных уведомлений: '+unread:'Уведомления';
  bell.setAttribute('aria-label',bell.title);
}

export function syncBell(id) {
  const bell=document.querySelector('#bell');
  const menu=document.querySelector('#notifications');
  if (studio===id) return;
  studio=id;
  pending=null;
  filter='all';
  menu.hidePopover();
  bell.hidden=!id;
  if (!id) return;
  bell.innerHTML=railIcon('inbox')+'<span aria-hidden="true"></span>';
  count([]);
  menu.onbeforetoggle=e=>{
    if (e.newState!=='open') return;
    const rect=bell.getBoundingClientRect();
    menu.style.setProperty('--bell-top',Math.max(8,rect.bottom+8)+'px');
    menu.style.right=Math.max(8,Math.min(innerWidth-400,innerWidth-rect.right))+'px';
    const panel=menu.querySelector('[data-recent]');
    panel.innerHTML=skeleton('Загружаем уведомления…',2);
    void mount(panel);
  };
  menu.ontoggle=e=>{
    if (e.newState==='closed') {
      const panel=menu.querySelector('[data-recent]');
      panel.pending=null;
      panel.replaceChildren();
    }
  };
  menu.onclick=e=>{
    if (e.target.closest('[data-route],[data-action],a')) menu.hidePopover();
  };
  events().then(result=>{ if (id===studio) count(result.items); }).catch(()=>{});
}

function row(r,compact=false) {
  const task=r.task && data.tasks.find(t=>t.id===r.task);
  if (r.task && !task) return '';
  const label=task?.title || r.title || flows[r.trigger];
  const tags=Object.keys(r.events).map(k=>k==='due' && task?.due ? 'Срок '+dueText(task.due) : types[k]);
  const b=task && blocker(task);
  return `<article class="mail-item" data-key="${esc(r.key)}" data-read="${r.read}" data-tone="${r.events.error?'error':r.events.review?'review':'normal'}">
    <div><button class="row-link" ${task?`data-action="task" data-id="${esc(task.id)}"`:`data-route="${esc(r.route)}"`} data-mail-open>${esc(label)}</button>
    <div class="meta">${esc(tags.join(' · '))}${r.time?' · '+new Date(r.time).toLocaleDateString('ru-RU'):''}</div>
    ${task && !compact?taskSignals(task):''}
    ${b?`<button class="text-btn" data-action="task" data-id="${esc(b.id)}">Открыть препятствие</button>`:''}</div>
    ${compact?'':`<button class="text-btn" data-mark>${r.read?'В новые':'Пометить прочитанным'}</button>`}</article>`;
}

function dismissSettings(event) {
  const settings=document.querySelector('.mail-head details[open]');
  if (settings && !settings.contains(event.target)) settings.open=false;
}
document.addEventListener('pointerdown',dismissSettings);
document.addEventListener('focusin',dismissSettings);

async function mount(panel) {
  const token=Symbol(),origin=studio;
  panel.pending=token;
  let result;
  try { result=await events(); }
  catch (error) {
    if (origin!==studio || panel.pending!==token || !panel.isConnected) return;
    if (panel.querySelector('[data-mails]')) throw error;
    panel.innerHTML='<div class="mail-empty"><strong role="alert">Не удалось загрузить события</strong><button class="button">Повторить</button></div>';
    panel.querySelector('button').onclick=()=>mount(panel);
    return;
  }
  if (origin!==studio || panel.pending!==token || !panel.isConnected) return;
  const {items,muted}=result;
  const recent=panel.hasAttribute('data-recent');
  const compact=recent || panel.hasAttribute('data-attention');
  const keepSettings=panel.querySelector('.mail-head details[open]');
  if (compact) panel.innerHTML='<div data-mails></div>';
  else panel.innerHTML=`<div class="mail-head"><div class="day-switch">${Object.entries(filters).map(([id,[title]])=>
    `<button data-filter-mail="${id}">${title}<span></span></button>`).join('')}</div>
    <details><summary>Настроить</summary><div>${Object.entries(types).map(([id,title])=>
      `<label class="skill-check"><input type="checkbox" data-mute="${id}" ${muted.includes(id)?'':'checked'}>${title}</label>`).join('')}</div></details></div>
    <div data-mails></div>`;
  const settings=panel.querySelector('.mail-head details');
  if (settings) {
    settings.open=Boolean(keepSettings);
    panel.onkeydown=event=>{
      if (event.key!=='Escape' || !settings.open) return;
      event.preventDefault();
      settings.open=false;
      settings.querySelector('summary').focus();
    };
  }
  function show() {
    const matches=(r,id)=>id==='all' || (id==='new'?!r.read:Object.hasOwn(r.events,id));
    count(items);
    if (recent) {
      const first=items.filter(r=>!r.read).concat(items.filter(r=>r.read)).slice(0,6);
      panel.querySelector('[data-mails]').innerHTML=first.map(r=>row(r,true)).join('') ||
        '<div class="mail-empty"><strong>Пока тихо</strong><p class="meta">Здесь появятся назначения, ответы и упоминания.</p></div>';
      return;
    }
    if (compact) {
      const important=r=>r.events.review || r.events.error || r.events.mention || r.events.reply;
      const queue=items.filter(r=>r.events.review || !r.read)
        .sort((a,b)=>Number(Boolean(important(b)))-Number(Boolean(important(a))));
      const jump=document.querySelector('.attention-jump');
      if (jump) {
        jump.hidden=!queue.length;
        jump.textContent='Требует внимания · '+queue.length;
        jump.onclick=()=>{
          panel.scrollIntoView({block:'center'});
          panel.querySelector('[data-mail-open]')?.focus({preventScroll:true});
        };
      }
      const messages=queue.slice(0,4).map(r=>row(r,true)).join('');
      panel.querySelector('[data-mails]').innerHTML=messages?
        messages+(queue.length>4?`<button class="text-btn" data-route="inbox">Ещё ${queue.length-4} в уведомлениях</button>`:''):
        '<div class="attention-clear"><strong>Всё разобрано</strong><p class="meta">Здесь появятся новые уведомления и результаты на проверку.</p></div>';
      return;
    }
    for (const button of panel.querySelectorAll('[data-filter-mail]')) {
      const id=button.dataset.filterMail;
      button.setAttribute('aria-pressed',String(id===filter));
      button.querySelector('span').textContent=items.filter(r=>matches(r,id)).length || '';
    }
    const [,title,hint]=filters[filter];
    panel.querySelector('[data-mails]').innerHTML=items.filter(r=>matches(r,filter)).map(r=>row(r)).join('') ||
      `<div class="mail-empty" role="status"><strong>${title}</strong><p class="meta">${hint}</p>
      ${filter!=='all' && items.length?'<button class="text-btn" data-reset-mail>Показать все</button>':''}</div>`;
    checkRefs(panel);
  }
  show();
  panel.onclick=async e=>{
    const button=e.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-reset-mail')) {
      filter='all';
      show();
      panel.querySelector('[data-filter-mail=all]').focus();
      return;
    }
    if (button.dataset.filterMail) { settings.open=false; filter=button.dataset.filterMail; show(); return; }
    const r=items.find(r=>r.key===button.closest('[data-key]')?.dataset.key);
    if (!r || !button.matches('[data-mark],[data-mail-open]')) return;
    if (r.task && button.hasAttribute('data-mail-open')) setTimeout(()=>{
      const form=document.querySelector('dialog[open] .task-modal');
      if (!form) return;
      const target=r.events.review || r.events.error?form.querySelector('[data-assistant]'):
        r.events.mention || r.events.reply?form.querySelector('[data-task-discussion]'):null;
      if (target) {
        form.querySelector(target.matches('[data-assistant]')?'[data-task-tab=ai]':'[data-task-tab=discussion]').click();
      }
    });
    const read=button.hasAttribute('data-mail-open') || !r.read;
    if (read===r.read) return;
    try {
      await request({kind:'seen',key:r.key,stamp:read?r.stamp:''});
      r.read=read;
      if (origin!==studio) return;
      pending=null;
      if (recent) {
        count(items);
        void refreshInbox().catch(()=>{});
        return;
      }
      if (!panel.isConnected) return;
      const restore=button===document.activeElement;
      const index=[...panel.querySelectorAll('[data-mark]')].indexOf(button);
      show();
      if (restore && !compact) {
        const marks=panel.querySelectorAll('[data-mark]');
        (marks[index] ?? marks[marks.length-1] ?? panel.querySelector('[aria-pressed=true]')).focus();
      }
    } catch (e) { report(e); }
  };
  panel.onchange=async e=>{
    const input=e.target;
    if (!input.dataset.mute) return;
    input.disabled=true;
    try {
      await request({kind:'mute',key:input.dataset.mute,stamp:input.checked?'':'1'});
      pending=null;
      await mount(panel);
      panel.querySelector('details[open] [data-mute="'+input.dataset.mute+'"]')?.focus();
    } catch (error) { input.checked=!input.checked; input.disabled=false; report(error); }
  };
}

export async function refreshInbox() {
  if (!studio || !isModuleEnabled('inbox')) return;
  const panel=document.querySelector('[data-mailbox]');
  if (panel && !panel.querySelector('details[open]') && !panel.contains(document.activeElement)) return mount(panel);
  const id=studio;
  const result=await events();
  if (id===studio) count(result.items);
}

export default {
  id:'inbox',title:'Уведомления',icon:'▱',
  render() {
    return heading('Уведомления','')+
      `<section class="skill-pane skill-stack" data-mailbox>${skeleton('Открываю события…')}</section>`;
  },
  afterRender(root) {
    const panel=root.querySelector('[data-mailbox]');
    if (panel?.hasAttribute('data-attention')) filter='all';
    if (panel) mount(panel).catch(e=>{panel.textContent=e.message;});
  },
  search:()=>[{kind:'route',id:'inbox',label:'Результаты на проверку',detail:'Уведомления',context:'упоминания ответы назначения ошибки'}]
};
