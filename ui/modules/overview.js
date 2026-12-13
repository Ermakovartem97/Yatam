import { data } from '../core/store.js';
import { badge, card, dueText, empty, esc, heading, localToday, month, monthText, routeLink, rub } from '../core/ui.js';
import { resolvedRecord } from '../core/relations.js';
import { canManageStudio } from '../core/studio-access.js';
import { ideaStage } from './ideas.js';
import { actual, varianceText } from './finance.js';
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

function overview() {
  const milestones = isModuleEnabled('projects') ? data.projects.map(p=>resolvedRecord('projects',p))
    .filter(p=>p.next || p.due).sort((a,b)=>(a.due || '9999').localeCompare(b.due || '9999')).slice(0,4) : [];
  const tests = isModuleEnabled('ideas') ? data.ideas.filter(i=>ideaStage(i)==='testing').slice(0,3)
    .map(i=>resolvedRecord('ideas',i)) : [];
  const day = new Intl.DateTimeFormat('ru-RU',{ weekday:'long', day:'numeric', month:'long', timeZone:'UTC' }).format(new Date(localToday+'T00:00:00Z'));
  const header=heading('Обзор студии','',`<span class="overview-date">${esc(day)}</span>${isModuleEnabled('inbox')?'<button class="attention-jump" type="button" hidden></button>':''}`,'studio-heading')
    + (data.demo ? `<div class="demo-strip"><span>Демо-данные</span><button class="text-btn" data-action="clear-demo">Начать с пустого пространства</button></div>` : '');
  const daily=[
    isModuleEnabled('tasks') && card('Мой день',dayPanel(),routeLink('Доска задач','tasks'),'today-card'),
    isModuleEnabled('inbox') && card('Требует внимания','<div data-mailbox data-attention>Загружаем события…</div>',routeLink('Входящие','inbox'),'attention-card')
  ].filter(Boolean);
  const panels=[
    isModuleEnabled('projects') && card('Следующие шаги проектов',milestones.length ? `<ul class="list home-list">${milestones.map(p=>`<li class="list-row"><div><button class="row-link" data-route="project/${esc(p.id)}">${esc(p.name)}</button>${p.next ? `<div class="meta">${esc(p.next)}</div>` : ''}</div>${p.due ? badge(dueText(p.due),p.due<localToday?'amber':'') : ''}</li>`).join('')}</ul>` : empty('Добавь следующий шаг в карточке проекта.'),routeLink('Все проекты','projects')),
    isModuleEnabled('finance') && financeSummary(),
    isModuleEnabled('ideas') && card('Идеи на проверке',tests.length ? `<ul class="list home-list">${tests.map(idea=>`<li class="list-row"><div><button class="row-link" data-action="idea-open" data-id="${esc(idea.id)}">${esc(idea.title)}</button><div class="meta">${esc(idea.test || 'Нужен способ проверки')}</div></div></li>`).join('')}</ul>` : empty('Идеи, которые вы проверяете сейчас, появятся здесь.'),routeLink('Банк идей','ideas')),
  ].filter(Boolean);
  if (!daily.length && !panels.length) return header + empty('В студии пока нет активных разделов для сводки.') +
    (canManageStudio() ? routeLink('Настроить модули','profile/modules') : '');
  return header + (daily.length?`<div class="home-workspace daily-grid">${daily.join('')}</div>`:'') +
    (panels.length?`<div class="home-workspace studio-pulse">${panels.join('')}</div>`:'');
}
export default {id:'overview', title:'Обзор', icon:'▦', render:overview,afterRender:bindDay};
