import { overviewBlocks, customize, gridStyle, watchOverview } from './overview-layout.js';
import { railIcon } from '../core/rail.js';
import { hiddenOverview } from '../core/profile.js';
import { data } from '../core/store.js';
import { badge, card, dueText, empty, esc, heading, localToday, month, monthText, routeLink, rub, skeleton } from '../core/ui.js';
import { resolvedRecord } from '../core/relations.js';
import { canManageStudio, canWork } from '../core/studio-access.js';
import { ideaStage } from './ideas.js';
import { actual, varianceText } from './finance.js';
import inbox from './inbox.js';
import { dayPanel, bindDay } from './day.js';
import { isModuleEnabled } from '../core/modules.js';

function financeSummary() {
  const period=month();
  const now=actual(period);
  const delta=now.profit-actual(month(-1)).profit;
  return card('Итог месяца',`<p class="meta">Результат до налогов · ${monthText(period)}</p>
    <p class="home-result ${now.profit<0?'negative':''}">${rub(now.profit)}</p>
    <p class="meta">${varianceText(delta)} к прошлому месяцу</p>
    <dl class="overview-money"><div><dt>Выручка</dt><dd>${rub(now.revenue)}</dd></div>
      <div><dt>Расходы с комиссиями</dt><dd>${rub(now.costs)}</dd></div></dl>`,
    routeLink('Открыть финансы','finance'),'home-finance');
}

function overview(editing=false) {
  const layout=overviewBlocks().filter(item=>isModuleEnabled(item.id));
  const available=layout.length>0;
  const shown=layout.filter(item=>editing || !item.hidden);
  const visible=id=>shown.some(item=>item.id===id);
  const emptyAction=(records,label,action,fallback)=>!editing && canWork() && !records.length
    ? `<button type="button" class="text-btn" data-action="${action}">${label}</button>` : fallback;
  const milestones = visible('projects') ? data.projects.map(p=>resolvedRecord('projects',p))
    .filter(p=>p.next || p.due).sort((a,b)=>(a.due || '9999').localeCompare(b.due || '9999')).slice(0,4) : [];
  const tests = visible('ideas') ? data.ideas.filter(i=>ideaStage(i)==='testing').slice(0,3)
    .map(i=>resolvedRecord('ideas',i)) : [];
  const customizeButton=available?`<button type="button" data-customize-overview aria-label="Настроить обзор" title="Настроить обзор">${railIcon('settings')}</button>`:'';
  const attention=visible('inbox')?'<button class="attention-jump" type="button" hidden></button>':'';
  const header=heading('Обзор студии','',customizeButton+attention,'studio-heading')
    + (data.demo ? `<div class="demo-strip"><span>Демо-данные</span><button class="text-btn" data-action="clear-demo">Начать с пустого пространства</button></div>` : '');
  const cards={
    tasks: ()=>card('Мой день',dayPanel(),routeLink('Доска задач','tasks'),'today-card'),
    inbox: ()=>card('Требует внимания',`<div data-mailbox data-attention>${skeleton('Загружаем события…',2)}</div>`,routeLink('Уведомления','inbox'),'attention-card'),
    projects: ()=>card('Следующие шаги проектов',milestones.length ? `<ul class="list home-list">${milestones.map(p=>`<li class="list-row"><div><button class="row-link" data-route="project/${esc(p.id)}">${esc(p.name)}</button>${p.next ? `<div class="meta">${esc(p.next)}</div>` : ''}</div>${p.due ? badge(dueText(p.due),p.due<localToday?'amber':'') : ''}</li>`).join('')}</ul>` : empty(data.projects.length?'Добавь следующий шаг в карточке проекта.':'Здесь появятся ближайшие сроки и следующие шаги.'),emptyAction(data.projects,'Создать проект','project',routeLink('Все проекты','projects'))),
    finance: financeSummary,
    ideas: ()=>card('Идеи на проверке',tests.length ? `<ul class="list home-list">${tests.map(idea=>`<li class="list-row"><div><button class="row-link" data-action="idea-open" data-id="${esc(idea.id)}">${esc(idea.title)}</button><div class="meta">${esc(idea.test || 'Нужен способ проверки')}</div></div></li>`).join('')}</ul>` : empty('Идеи, которые вы проверяете сейчас, появятся здесь.'),emptyAction(data.ideas,'Записать идею','idea-create',routeLink('Банк идей','ideas'))),
  };
  if (available && !shown.length) return header+'<div class="home-workspace daily-grid"></div><p class="meta" data-overview-empty>Блоки скрыты. Нажми на значок ползунков рядом с заголовком, чтобы выбрать их.</p>';
  if (!shown.length) return header + empty('В студии пока нет активных разделов для сводки.') +
    (canManageStudio() ? routeLink('Настроить модули','profile/modules') : '');
  return header + '<div class="home-workspace daily-grid">'+shown.map(item=>
    `<div class="overview-block" data-block="${item.id}" style="${gridStyle(item,shown)}">${cards[item.id]()}</div>`
  ).join('')+'</div>';
}
export default {id:'overview', title:'Обзор', icon:'▦', render:()=>overview(),afterRender(root) {
  const trigger=root.querySelector('[data-customize-overview]');
  if (!trigger) return bindDay(root);
  const grid=root.querySelector('.home-workspace');
  const observer=watchOverview(grid);
  trigger.onclick=()=>{
    const template=document.createElement('template');
    if (hiddenOverview().length) template.innerHTML=overview(true);
    for (const tile of template.content.querySelectorAll('[data-block]')) {
      if (!grid.querySelector('[data-block="'+tile.dataset.block+'"]')) {
        grid.append(tile);
        observer.observe(tile);
      }
    }
    customize(root,grid);
    if (hiddenOverview().includes('tasks')) bindDay(grid);
    if (hiddenOverview().includes('inbox')) inbox.afterRender(grid);
  };
  return bindDay(root);
}};
