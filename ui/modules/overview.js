import { hiddenOverview, saveProfile } from '../core/profile.js';
import { render } from '../core/navigation.js';
import { data } from '../core/store.js';
import { badge, card, dialog, dueText, empty, esc, heading, localToday, month, monthText, routeLink, rub } from '../core/ui.js';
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

const blocks={tasks:'Мой день',inbox:'Требует внимания',projects:'Следующие шаги проектов',finance:'Итог месяца',ideas:'Идеи на проверке'};
function customize() {
  const hidden=hiddenOverview();
  dialog.innerHTML=`<form class="dialog-inner overview-settings">
    <h2 id="dialog-title">Мой обзор</h2><p class="meta">Выбери блоки для своего профиля. У команды ничего не изменится.</p>
    ${Object.entries(blocks).filter(([id])=>isModuleEnabled(id)).map(([id,title])=>
      `<label><input type="checkbox" value="${id}" ${hidden.includes(id)?'':'checked'}>${title}</label>`).join('')}
    <p role="alert" class="dialog-error" hidden></p>
    <div class="dialog-actions"><button type="button" class="button" data-action="close">Отмена</button>
    <button class="button primary" type="submit">Сохранить</button></div></form>`;
  const form=dialog.querySelector('form');
  form.onsubmit=async event=>{
    event.preventDefault();
    const next=new Set(hidden);
    for (const box of form.querySelectorAll('input')) {
      if (box.checked) next.delete(box.value);
      else next.add(box.value);
    }
    const error=form.querySelector('[role=alert]');
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    try {
      await saveProfile({hiddenOverview:[...next]});
      if (!form.isConnected || !dialog.open) return;
      dialog.close();
      render();
      document.querySelector('[data-customize-overview]')?.focus();
    } catch (e) {
      error.hidden=false;
      error.textContent=e.message;
      submit.disabled=false;
    }
  };
  dialog.showModal();
}

function overview() {
  const visible=id=>isModuleEnabled(id) && !hiddenOverview().includes(id);
  const available=Object.keys(blocks).some(id=>isModuleEnabled(id));
  const milestones = visible('projects') ? data.projects.map(p=>resolvedRecord('projects',p))
    .filter(p=>p.next || p.due).sort((a,b)=>(a.due || '9999').localeCompare(b.due || '9999')).slice(0,4) : [];
  const tests = visible('ideas') ? data.ideas.filter(i=>ideaStage(i)==='testing').slice(0,3)
    .map(i=>resolvedRecord('ideas',i)) : [];
  const day = new Intl.DateTimeFormat('ru-RU',{ weekday:'long', day:'numeric', month:'long', timeZone:'UTC' }).format(new Date(localToday+'T00:00:00Z'));
  const header=heading('Обзор студии','',`<span class="overview-date">${esc(day)}</span>${available?'<button type="button" class="button" data-customize-overview>Настроить обзор</button>':''}${visible('inbox')?'<button class="attention-jump" type="button" hidden></button>':''}`,'studio-heading')
    + (data.demo ? `<div class="demo-strip"><span>Демо-данные</span><button class="text-btn" data-action="clear-demo">Начать с пустого пространства</button></div>` : '');
  const daily=[
    visible('tasks') && card('Мой день',dayPanel(),routeLink('Доска задач','tasks'),'today-card'),
    visible('inbox') && card('Требует внимания','<div data-mailbox data-attention>Загружаем события…</div>',routeLink('Входящие','inbox'),'attention-card')
  ].filter(Boolean);
  const panels=[
    visible('projects') && card('Следующие шаги проектов',milestones.length ? `<ul class="list home-list">${milestones.map(p=>`<li class="list-row"><div><button class="row-link" data-route="project/${esc(p.id)}">${esc(p.name)}</button>${p.next ? `<div class="meta">${esc(p.next)}</div>` : ''}</div>${p.due ? badge(dueText(p.due),p.due<localToday?'amber':'') : ''}</li>`).join('')}</ul>` : empty('Добавь следующий шаг в карточке проекта.'),routeLink('Все проекты','projects')),
    visible('finance') && financeSummary(),
    visible('ideas') && card('Идеи на проверке',tests.length ? `<ul class="list home-list">${tests.map(idea=>`<li class="list-row"><div><button class="row-link" data-action="idea-open" data-id="${esc(idea.id)}">${esc(idea.title)}</button><div class="meta">${esc(idea.test || 'Нужен способ проверки')}</div></div></li>`).join('')}</ul>` : empty('Идеи, которые вы проверяете сейчас, появятся здесь.'),routeLink('Банк идей','ideas')),
  ].filter(Boolean);
  if (available && !daily.length && !panels.length) return header+empty('Блоки скрыты. Нажми «Настроить обзор», чтобы выбрать их.');
  if (!daily.length && !panels.length) return header + empty('В студии пока нет активных разделов для сводки.') +
    (canManageStudio() ? routeLink('Настроить модули','profile/modules') : '');
  return header + (daily.length?`<div class="home-workspace daily-grid">${daily.join('')}</div>`:'') +
    (panels.length?`<div class="home-workspace studio-pulse">${panels.join('')}</div>`:'');
}
export default {id:'overview', title:'Обзор', icon:'▦', render:overview,afterRender(root) {
  const trigger=root.querySelector('[data-customize-overview]');
  if (trigger) trigger.onclick=customize;
  return bindDay(root);
}};
