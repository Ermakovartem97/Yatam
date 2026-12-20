import { priorities,setFocus } from './inbox.js';
import { blocker,checkRefs } from './task-links.js';
import { report } from '../core/store.js';
import { assistantPanel, bindAssistant } from '../core/assistant.js';
import { empty, esc, localToday, options, skeleton } from '../core/ui.js';
import { canWork } from '../core/studio-access.js';

import { taskPeople } from './task-people.js';
import { focusTasks, recentTasks } from './tasks.js';

let team=false;
const scenarios={
  plan:['План дня','Предложи порядок работы на сегодня. Выбери до трёх главных задач, объясни выбор и назови первый шаг.'],
  team:['Сводка команды','Подготовь короткую сводку для команды. Отметь риски по срокам и вопросы для обсуждения.'],
  steps:['Разбить задачу','Разбей задачу на выполнимые шаги, добавь критерии готовности и проверки.'],
  ux:['Проверка UX','Составь сценарии проверки интерфейса и ожидаемые результаты. Не утверждай, что уже провёл тесты.'],
  ideas:['Креативы','Предложи три разных творческих решения и способ быстро проверить каждое.'],
  custom:['Свой запрос',''],
};

export function dayPanel() {
  return `<div data-day><div class="day-switch" role="group" aria-label="Чьи задачи">
    <button type="button" aria-pressed="${!team}">Мои</button>
    <button type="button" aria-pressed="${team}">Вся команда</button>
    <span class="meta"></span></div>
    <div class="day-totals" role="group" aria-label="Отбор задач" hidden></div>
    <div data-focus>${skeleton('Загружаем задачи…',2)}</div>
    ${canWork()?assistantPanel(`      <div class="day-options">
        <label>Сценарий<select data-scenario>${options(Object.fromEntries(Object.entries(scenarios).map(([k,v])=>[k,v[0]])),team?'team':'plan')}</select></label>
        <label>Задачи<select data-context></select></label>
      </div>
`) : ''}
  </div>`;
}

export async function bindDay(root) {
  const panel=root.querySelector('[data-day]');
  if (!panel) return;
  const [mine,all]=panel.querySelectorAll('.day-switch button');
  const focus=panel.querySelector('[data-focus]');
  const assistant=panel.querySelector('[data-assistant]');
  const context=panel.querySelector('[data-context]');
  const scenario=panel.querySelector('[data-scenario]');
  const prompt=panel.querySelector('textarea');
  for (const control of [mine,all,context,scenario,prompt]) if (control) control.disabled=true;
  let self,pins=[],rows=[],preset='';
  function compose() {
    const tasks=context.value==='pinned'?rows.filter(t=>pins.includes(t.id)):context.value==='top'?rows.slice(0,5):context.value==='none'?[]:[rows[Number(context.value)]].filter(Boolean);
    const lines=tasks.map(t=>`• ${t.title}${blocker(t)?' · ждёт: '+blocker(t).title:''} · ${t.due || 'без срока'}${t.priority==='high'?' · важно':''}${team && t.owner?' · '+t.owner:''}`);
    preset=[scenarios[scenario.value][1],...(lines.length?['Сегодня '+localToday,...lines]:[])].filter(Boolean).join('\n').slice(0,6000);
    prompt.value=preset;
  }
  const totals=panel.querySelector('.day-totals');
  let active='all',size=5;
  const groups={
    all:['Открыто',()=>true],
    due:['Срок сегодня',t=>t.due===localToday],
    late:['Просрочено',t=>t.due && t.due<localToday],
    pinned:['В фокусе',t=>pins.includes(t.id)]
  };
  function showList() {
    const filtered=rows.filter(groups[active][1]);
    const visible=Math.max(size,filtered.filter(groups.pinned[1]).length);
    panel.querySelector('.day-switch span').textContent=filtered.length>visible?visible+' из '+filtered.length:'';
    totals.hidden=!rows.length;
    totals.innerHTML=Object.entries(groups).map(([id,[label,test]])=>{
      const count=rows.filter(test).length;
      return `<button type="button" data-day-group="${id}" class="${count?'has-tasks':''}" aria-pressed="${active===id}"><strong>${count}</strong>${label}</button>`;
    }).join('');
    focus.innerHTML=!team && !self?empty('Не удалось определить твой профиль. Открой задачи команды.'):
      !team && !rows.length?empty('Тебе пока не назначены задачи. Открой «Вся команда» и выбери задачу звёздочкой.'):
      filtered.length?recentTasks(filtered,pins,size):empty({all:'Открытых задач нет.',due:'На сегодня сроков нет.',late:'Нет просроченных задач.',pinned:'Нажми на звезду рядом с задачей, чтобы добавить её в фокус дня.'}[active]);
    checkRefs(focus);
  }
  totals.onclick=e=>{
    const button=e.target.closest('button');
    if (!button) return;
    active=button.dataset.dayGroup;
    size=5;
    showList();
    totals.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  };
  function show() {
    mine.setAttribute('aria-pressed',String(!team));
    all.setAttribute('aria-pressed',String(team));
    rows=focusTasks(null).filter(t=>team || pins.includes(t.id) || self && t.assigneeId===self)
      .sort((a,b)=>Number(pins.includes(b.id))-Number(pins.includes(a.id)));
    showList();
    if (!assistant) return;
    context.innerHTML=options({none:'Без задач',top:'Первые пять',pinned:'Приоритеты дня'},rows.length?'top':'none')+
      rows.map((t,i)=>`<option value="${i}">${esc(t.title)}</option>`).join('');
    scenario.value=team?'team':'plan';
    compose();
  }
  [pins,self]=await Promise.all([
    priorities(Boolean(root.querySelector('[data-attention]'))).catch(()=>[]),
    taskPeople().then(people=>people.find(person=>person.self)?.id).catch(()=>undefined)
  ]);
  if (!panel.isConnected) return;
  show();
  for (const control of [mine,all,context,scenario,prompt]) if (control) control.disabled=false;
  const replaceDraft=()=>!prompt || prompt.value===preset || confirm('Заменить отредактированный запрос?');
  panel.addEventListener('day-changed',async()=>{
    const draft=prompt && prompt.value!==preset?prompt.value:null;
    pins=await priorities().catch(()=>pins);
    show();
    if (draft!==null) prompt.value=draft;
  });
  focus.onclick=async e=>{
    if (e.target.closest('[data-more-day]')) {
      const shown=focus.querySelectorAll('li').length;
      size=shown+10;
      showList();
      focus.querySelectorAll('li .row-link')[shown]?.focus();
      return;
    }
    const button=e.target.closest('[data-pin]');
    if (!button || !replaceDraft()) return;
    button.disabled=true;
    const id=button.dataset.pin;
    try {
      const on=!pins.includes(id);
      await setFocus(id,on);
      pins=on?[...pins,id]:pins.filter(x=>x!==id);
      show();
      (focus.querySelector('[data-pin="'+CSS.escape(id)+'"]') ?? totals.querySelector('[aria-pressed=true]')).focus({preventScroll:true});
    } catch (e) { button.disabled=false; report(e); }
  };
  for (const control of [mine,all]) control.onclick=()=>{
    if (team===(control===all) || !replaceDraft()) return;
    team=control===all;
    active='all';
    size=5;
    show();
  };
  if (!assistant) return;
  for (const select of [scenario,context]) {
    select.onfocus=()=>{select.dataset.previous=select.value;};
    select.onchange=()=>{
      if (!replaceDraft()) { select.value=select.dataset.previous; return; }
      select.dataset.previous=select.value;
      compose();
    };
  }
  bindAssistant(assistant,[mine,all,context,scenario]);
}
