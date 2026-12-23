import { bindPicker,blocker,checkRefs,linkFields,taskSignals } from './task-links.js';
import { railIcon } from '../core/rail.js';
import { priorities,setFocus } from './inbox.js';
import { bindPlanJournal, journalPanel } from '../core/plan-tools.js';
import { parseTasks } from './task-csv.js';
import { assistantPanel, bindAssistant } from '../core/assistant.js';
import { data, lookup, persist, report, saving } from '../core/store.js';
import { badge, button, dialog, dueText, empty, esc, field, firstRecord, heading, localToday, main, options, uid } from '../core/ui.js';
import { projectOptions, projectTitle } from './projects.js';
import { batchObserver, boardBatches } from '../workspace/board-position.js';
import { viewState } from '../workspace/state.js';
import { render } from '../core/navigation.js';
import { canWork, lockStudioForm } from '../core/studio-access.js';
import { lockLinkedFields, resolvedRecord } from '../core/relations.js';
import { bindTaskDiscussion, bindTaskSubtasks, taskDiscussion, taskSubtasks } from './task-details.js';
import { showTaskAvatars, taskAvatar, taskPeople } from './task-people.js';

const defaultColumns = [
  {id:'todo',title:'К выполнению',done:false},
  {id:'doing',title:'В работе',done:false},
  {id:'done',title:'Готово',done:true},
];

const taskTypes = {task:'Задача',feature:'Функция',bug:'Ошибка'};

const taskPriorities = {high:'Высокий',normal:'Обычный',low:'Низкий'};

const columns = () => data.taskColumns ?? defaultColumns;

const openColumn = () => columns().find(column=>!column.done);

const doneColumn = () => columns().find(column=>column.done);

const isDone = task => columns().some(column=>column.id===task.stage && column.done);

const columnChoices = (list=columns()) => Object.fromEntries(list.map(column=>[column.id,column.title]));

const taskKey = task => 'Д-'+task.number;
// Both ticket prefixes are valid in shared references regardless of UI language.
const ticketAliases = task => Number.isSafeInteger(task.number) ? `\u0414-${task.number} T-${task.number}` : '';
const ticket = task => Number.isSafeInteger(task.number) ? `<span class="task-ticket">${taskKey(task)}</span>` : '';

const tagsFor = task => Array.isArray(task.tags) ? task.tags : [];

const taskTypeOf = task => Object.hasOwn(taskTypes,task.type) ? task.type : 'task';

const taskPriorityOf = task => Object.hasOwn(taskPriorities,task.priority) ? task.priority : 'normal';

function assignTaskNumbers(workspace) {
  let next=workspace.nextTaskNumber || 1;
  for (const task of workspace.tasks) if (Number.isSafeInteger(task.number)) next=Math.max(next,task.number+1);
  for (const task of workspace.tasks) if (!Number.isSafeInteger(task.number)) task.number=next++;
  workspace.nextTaskNumber=next;
}

function focusTasks(personId) {
  const rank=t=>t.due && t.due<localToday ? 0 : t.due===localToday ? 1 :
    t.priority==='high' ? 2 : t.priority==='low' ? 4 : 3;
  return data.tasks.map(task=>resolvedRecord('tasks',task))
    .filter(t=>!isDone(t) && (!personId || t.assigneeId===personId))
    .sort((a,b)=>rank(a)-rank(b) || (a.due || '9999').localeCompare(b.due || '9999'));
}

function recentTasks(rows,pins=[],size=5) {
  if (!rows.length) return empty('Открытых задач нет.');
  const finish=canWork() && doneColumn();
  const limit=Math.max(size,rows.filter(t=>pins.includes(t.id)).length);
  return `<ul class="list home-list">${rows.slice(0,limit).map(t=>{
    const overdue=t.due && t.due<localToday;
    const today=t.due===localToday;
    const important=t.priority==='high';
    const blocking=blocker(t);
    const prefix=overdue?'Просрочено · ':important?'Важно · ':'';
    return `<li class="list-row">
      ${finish?`<button type="button" class="task-toggle" data-action="finish" data-id="${esc(t.id)}"
        aria-label="Завершить задачу ${esc(t.title)}" title="Завершить задачу"></button>`:''}
      <div><button class="row-link" data-action="task" data-id="${esc(t.id)}">${esc(t.title)}</button>
        <div class="meta">${esc(projectTitle(t.project))}${t.owner?' · '+esc(t.owner):''}</div>${taskSignals(t)}${blocking?`<button class="text-btn" data-action="task" data-id="${esc(blocking.id)}">Открыть препятствие</button>`:''}</div>
      <button class="day-pin" type="button" aria-label="В приоритеты дня" aria-pressed="${pins.includes(t.id)}" data-pin="${esc(t.id)}">${railIcon('focus')}</button>
      ${badge(today?'Сегодня':prefix+dueText(t.due),overdue || today || important?'amber':'')}
    </li>`;
  }).join('')}</ul>${rows.length>limit?`<button class="text-btn" data-more-day>Показать ещё ${Math.min(10,rows.length-limit)}</button>`:''}`;
}
function openTaskImport() {
  if (!canWork()) return;
  dialog.innerHTML=`<form id="task-import" class="dialog-inner" data-kind="task">
    <h2>Импорт задач из CSV</h2>
    <p class="meta">До 1000 новых задач в UTF-8. Разделитель — запятая, точка с запятой или табуляция. Обязательно только «Название».</p>
    <p class="meta">Дополнительно — Описание, Статус, Проект, Исполнитель, Срок (ГГГГ-ММ-ДД), Тип, Приоритет, Метки.</p>
    <label>Файл CSV<input type="file" accept=".csv,text/csv" required></label>
    <p role="status" class="day-answer"></p><p class="dialog-error" role="alert" hidden></p>
    <div class="dialog-actions">${button('Отмена','close')}<button class="button primary" type="submit" disabled>Добавить задачи</button></div>
  </form>`;
  const form=dialog.querySelector('form'),file=form.querySelector('input'),submit=form.querySelector('[type=submit]');
  const preview=form.querySelector('[role=status]');
  let tasks=[];
  file.onchange=async()=>{
    tasks=[];
    submit.disabled=true;
    form.querySelector('.dialog-error').hidden=true;
    const source=file.files[0];
    if (!source || source.size>4000000) { preview.textContent='Выбери CSV до 4 МБ.'; return; }
    try {
      preview.textContent='Проверяем строки…';
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await source.arrayBuffer());
      const people=await taskPeople();
      if (source!==file.files[0]) return;
      tasks=parseTasks(text,{columns:columns(),projects:data.projects,people,types:taskTypes,priorities:taskPriorities}).map(task=>({...task,id:uid()}));
      preview.textContent='Новых задач · '+tasks.length+'\n'+tasks.slice(0,5).map(t=>t.title+' · '+columnChoices()[t.stage]).join('\n')+
        '\nСуществующие задачи останутся. Повторный импорт создаст дубликаты.';
      submit.textContent='Добавить · '+tasks.length;
      submit.disabled=false;
    } catch (error) { preview.textContent=error instanceof TypeError?'Проверь кодировку UTF-8 и соединение.':error.message; }
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if (submit.disabled || !tasks.length || !canWork()) return;
    file.disabled=true;
    const ok=await persist(state=>{
      for (const task of tasks) state.tasks.push({...task,number:state.nextTaskNumber++});
    },'Добавлено задач · '+tasks.length,['tasks']);
    file.disabled=false;
    if (ok) { if (form.isConnected) dialog.close(); render(); }
  };
  dialog.showModal();
}

function tasksPage(_,current) {
  if (!data.tasks.length && current.id!=='board') {
    const csv=canWork()?button('Импорт CSV','tasks:csv','','quiet'):'';
    return heading('Задачи','',csv)+firstRecord({
      title:'Здесь будут задачи студии',
      description:'Добавь задачу, назначь исполнителя и укажи срок. На доске можно менять статус перетаскиванием.',
      controls:`<div class="actions">${canWork()?button('Создать задачу','task','','primary'):''}
        <button type="button" class="button" data-route="tasks/board">Открыть доску</button></div>`,
      example:'Проверить форму заявки',
      sample:`<div class="sample-task"><span>${esc(openColumn().title)}</span><span>Сегодня</span></div><ul class="sample-steps"><li>Проверить поля</li><li>Отправить тестовую заявку</li></ul>`,
    });
  }
  if (viewState.taskFilter && !lookup('projects',viewState.taskFilter)) viewState.taskFilter='';
  return heading('Задачи','',(canWork()?button('Импорт CSV','tasks:csv','','quiet'):'')+button('Новая задача','task',`data-project="${esc(viewState.taskFilter)}"`,'primary'))+taskBoard();
}

function ownerAvatar(task) {
  return !task.assigneeId && task.owner?.trim().length===1 ? '' : taskAvatar(task.owner || '',task.assigneeId);
}

function ownerKey(task) {
  if (task.assigneeId) return 'id:'+task.assigneeId;
  return task.owner ? 'name:'+task.owner : 'unassigned';
}

function taskBoard(project) {
  const scoped=taskScope(project);
  const owners=new Map();
  for (const task of scoped) owners.set(ownerKey(task),task);
  const tags=[...new Set(scoped.flatMap(tagsFor))].sort((a,b)=>a.localeCompare(b,'ru'));
  if (viewState.taskTag && !tags.includes(viewState.taskTag)) viewState.taskTag='';
  if (!owners.has(viewState.taskOwner)) viewState.taskOwner='';
  const boardProject = lookup('projects',project ?? viewState.taskFilter);
  const boards=data.projects.filter(p=>/^https?:\/\//i.test(p.trackerUrl));
  const boardLinks=(boardProject ? boards.filter(p=>p.id===boardProject.id) : boards).map(p=>`<a class="button" href="${esc(p.trackerUrl)}" target="_blank" rel="noopener noreferrer">Доска · ${esc(p.name)}</a>`).join('');
  const active = [
    ['owner',viewState.taskOwner==='unassigned' ? 'Без исполнителя' : owners.get(viewState.taskOwner)?.owner],
    ['project',project===undefined && viewState.taskFilter ? projectTitle(viewState.taskFilter) : ''],
    ['type',taskTypes[viewState.taskType]],['priority',viewState.taskPriority ? 'Приоритет: '+taskPriorities[viewState.taskPriority] : ''],['tag',viewState.taskTag],
  ].filter(([,label])=>label);
  const addColumn=viewState.taskView==='board' ? button('Добавить колонку','task-column') : '';
  const chips=active.length ? `<div class="board-active-filters" aria-label="Активные фильтры">${active.map(([id,label])=>`<button type="button" class="filter-chip" data-action="task-filter-remove" data-id="${id}" aria-label="Убрать фильтр ${esc(label)}">${esc(label)} <span aria-hidden="true">×</span></button>`).join('')}</div>` : '';
  return `<section class="task-workspace ${viewState.compactCards?'compact-cards':''}" aria-label="Задачи">
    <div class="board-toolbar">
      <div class="board-toolbar-main">
        <label class="task-search"><span class="search-glyph" aria-hidden="true"></span><span class="sr-only">Поиск задач</span><input type="search" data-filter="taskSearch" placeholder="Поиск задач" value="${esc(viewState.taskSearch)}"></label>
        <div class="board-people" role="group" aria-label="Фильтр по исполнителю">
          ${ownerFilterButton('','Все исполнители')}
          ${[...owners.entries()].sort(([,a],[,b])=>(a.owner || '').localeCompare(b.owner || '','ru'))
            .map(([key,task])=>ownerFilterButton(key,task.owner || 'Без исполнителя',taskAvatar(task.owner || '',task.assigneeId))).join('')}
        </div>
        ${boardPopover('filters',`<span class="filter-glyph" aria-hidden="true"></span>Фильтры${active.length ? `<span class="lane-count">${active.length}</span>` : ''}`,
          '<div class="filter-heading"><strong>Фильтры</strong>'+(active.length?button('Сбросить','task-filter-clear','','quiet'):'')+'</div>'+
          (project===undefined ? field('Проект','taskProject',viewState.taskFilter,{choices:projectOptions(),placeholder:'Все проекты'}) : '')+
          field('Тип','taskType',viewState.taskType,{choices:taskTypes,placeholder:'Все типы'})+
          field('Приоритет','taskPriority',viewState.taskPriority,{choices:taskPriorities,placeholder:'Все приоритеты'})+
          (tags.length ? field('Метка','taskTag',viewState.taskTag,{choices:Object.fromEntries(tags.map(tag=>[tag,tag])),placeholder:'Все метки'}) : ''))}
        <div class="board-tools">
          <div class="board-view-switch" role="group" aria-label="Вид задач">${[['board','Доска'],['list','Список']].map(([id,label])=>`<button type="button" data-action="task-view" data-id="${id}" aria-pressed="${viewState.taskView===id}">${label}</button>`).join('')}</div>
          ${boardPopover('view',railIcon('settings')+'<span class="sr-only">Настройки карточек</span>',[
            ['hideCompleted','Скрыть завершённые'],['compactCards','Компактные карточки'],
            ['taskCardDescription','Описание'],['taskCardTags','Метки'],['taskCardDue','Срок'],
          ].map(([key,label])=>`<label class="board-completed"><input type="checkbox" data-filter="${key}" ${viewState[key]?'checked':''}> ${label}</label>`).join('')+addColumn)}
          ${addColumn}${boardLinks}
        </div>
      </div>
      ${chips}
    </div>
    <div id="task-results" ${project===undefined?'':`data-project="${esc(project)}"`} tabindex="0" role="region" aria-label="${viewState.taskView==='board'?'Колонки доски задач':'Список задач'}">${taskResults(scoped,project)}</div></section>`;
}

function boardPopover(id,label,body) {
  const open=id===viewState.boardPanel;
  return `<div class="board-popover-wrap"><button type="button" class="button board-popover-trigger" data-action="board-panel" ${id==='view'?'title="Настройки карточек"':''} data-id="${id}" aria-expanded="${open}" aria-controls="board-panel-${id}">${label}</button>
    <div class="board-popover" id="board-panel-${id}" ${open?'':'hidden'}>${body}</div></div>`;
}

function ownerFilterButton(value,label,mark='') {
  return `<button type="button" class="board-person" data-action="task-owner" data-id="${esc(value)}" aria-label="${esc(label)}" aria-pressed="${viewState.taskOwner===value}" title="${esc(label)}">${mark || 'Все'}</button>`;
}

function taskScope(project) {
  const selection=project ?? viewState.taskFilter;
  const tasks=selection ? data.tasks.filter(t=>t.project===selection) : data.tasks;
  return data.recordLinks?.length ? tasks.map(task=>resolvedRecord('tasks',task)) : tasks;
}

function taskResults(scoped,project) {
  batchObserver.disconnect();
  if (scoped.some(task=>task.assigneeId)) {
    taskPeople().then(people=>{
      showTaskAvatars(main,people);
      const self=people.find(person=>person.self);
      if (!self) return;
      const mine=main.querySelector(`[data-action="task-owner"][data-id="id:${CSS.escape(self.id)}"]`);
      if (mine && !mine.classList.contains('board-mine')) {
        mine.classList.add('board-mine');
        mine.setAttribute('aria-label','Мои задачи');
        mine.append('Мои задачи');
        mine.parentElement.firstElementChild.after(mine);
      }
    }).catch(()=>{});
  }
  const search = viewState.taskSearch.toLocaleLowerCase('ru-RU').trim();
  const visible = scoped.filter(task=>(!viewState.taskOwner || ownerKey(task)===viewState.taskOwner) &&
    (!viewState.taskType || taskTypeOf(task)===viewState.taskType) &&
    (!viewState.taskPriority || taskPriorityOf(task)===viewState.taskPriority) &&
    (!viewState.taskTag || tagsFor(task).includes(viewState.taskTag)) &&
    (!viewState.hideCompleted || !isDone(task)) &&
    (!search || [ticketAliases(task),task.title,task.description,task.owner,...tagsFor(task)].join(' ').toLocaleLowerCase('ru-RU').includes(search)));
  if (!visible.length && search) {
    return '<div class="board-no-results" role="status">По запросу ничего не найдено.'+button('Очистить поиск','task-search-clear','','quiet')+'</div>';
  }
  return viewState.taskView==='list' ? taskTable(visible,project) : taskLanes(visible,project);
}

// Keep search and counts over the full dataset, but only build DOM for batches in reach.
function taskBatch(items,key,renderItem,table=false) {
  const size=80;
  const batches=boardBatches();
  const filters=JSON.stringify([viewState.taskSearch,viewState.taskFilter,viewState.taskOwner,
    viewState.taskType,viewState.taskPriority,viewState.taskTag,viewState.hideCompleted]);
  const prior=batches.get(key);
  let end=prior?.filters===filters?prior.end:size;
  const initial=items.slice(0,end).map(renderItem).join('');
  if (end>=items.length) return initial;
  const id=uid();
  const more=`<button type="button" class="text-btn" data-more-tasks="${id}" data-task-card-next="${esc(items[end].id)}">Показать остальные · ${items.length-end}</button>`;
  queueMicrotask(()=>{
    const button=main.querySelector(`[data-more-tasks="${id}"]`);
    if (!button) return;
    const marker=table?button.closest('tr'):button;
    marker.addEventListener('load-batch',()=>append(false));
    function append(all) {
      batchObserver.unobserve(marker);
      const start=end;
      end=all?items.length:Math.min(end+size,items.length);
      batches.set(key,{filters,end});
      const previous=marker.previousElementSibling;
      marker.insertAdjacentHTML('beforebegin',items.slice(start,end).map(renderItem).join(''));
      const container=marker.parentElement;
      checkRefs(container);
      if (container.querySelector('[data-task-person]')) taskPeople().then(people=>showTaskAvatars(container,people)).catch(()=>{});
      if (all) previous.nextElementSibling.querySelector('[data-action="task"]')?.focus();
      if (end===items.length) return marker.remove();
      button.textContent='Показать остальные · '+(items.length-end);
      button.dataset.taskCardNext=items[end].id;
      batchObserver.observe(marker);
    }
    button.onclick=()=>append(true);
    batchObserver.observe(marker);
  });
  return initial+(table?`<tr><td colspan="6">${more}</td></tr>`:more);
}

function taskTable(visible,project) {
  if (!visible.length) return `<section class="card">${empty('По этим условиям задач нет.')}</section>`;
  const labels=columnChoices();
  return `<div class="table-scroll task-table-wrap"><table class="task-table"><thead><tr><th>Задача</th>${project===undefined?'<th>Проект</th>':''}<th>Статус</th><th>Исполнитель</th><th>Приоритет</th><th>Срок</th></tr></thead>
    <tbody>${taskBatch(visible,'list',task=>`<tr><td>${ticket(task)} <button class="row-link" data-action="task" data-id="${esc(task.id)}">${esc(task.title)}</button>${taskSignals(task)}</td>
    ${project===undefined?`<td>${esc(projectTitle(task.project))}</td>`:''}
    <td>${badge(labels[task.stage],isDone(task)?'green':'')}</td><td><span class="board-owner">${ownerAvatar(task)}<span>${esc(task.owner || 'Без исполнителя')}</span></span></td>
    <td>${taskPriorities[taskPriorityOf(task)]}</td><td>${task.due ? dueText(task.due) : '—'}</td></tr>`,true)}</tbody></table></div>`;
}

function taskLanes(visible,project) {
  return `<div class="task-lanes">${columns().filter(column=>!viewState.hideCompleted || !column.done).map(column=>{
    const cards=visible.filter(t=>t.stage===column.id);
    return `<section class="task-lane" data-column="${esc(column.id)}" data-complete="${column.done}" aria-label="${esc(column.title)}">
      <header class="task-lane-head"><span class="lane-mark" aria-hidden="true"></span><h2>${esc(column.title)}</h2><span class="lane-count" aria-label="Карточек: ${cards.length}">${cards.length}</span>
      <button type="button" class="board-icon" data-action="task-column" data-id="${esc(column.id)}" aria-label="Настроить колонку ${esc(column.title)}">⋯</button></header>
      <div class="task-lane-cards">${taskBatch(cards,'lane:'+column.id,t=>taskCard(t,project)) || '<p class="lane-empty">Пока нет задач</p>'}</div>
      <button type="button" class="lane-add" data-action="task" data-stage="${esc(column.id)}" data-project="${esc(project ?? viewState.taskFilter)}" aria-label="Добавить задачу в колонку ${esc(column.title)}">Новая задача</button>
    </section>`;
  }).join('')}</div>`;
}

function taskCard(task,project) {
  const owner=task.owner || 'Без исполнителя';
  const type=taskTypeOf(task), priority=taskPriorityOf(task), tags=tagsFor(task);
  const steps=task.subtasks ?? [];
  const completed=steps.filter(step=>step.done).length;
  const priorityLabel=taskPriorities[priority]+' приоритет';
  return `<article class="board-task" data-task-card="${esc(task.id)}">
    <div class="board-task-head">
      ${ticket(task)}<span class="board-task-priority" data-priority="${priority}" role="img" aria-label="${priorityLabel}" title="${priorityLabel}"><i></i><i></i><i></i></span>
      ${project===undefined && task.project ? `<span class="task-project-name" title="${esc(projectTitle(task.project))}">${esc(projectTitle(task.project))}</span>` : ''}
      ${type!=='task'?`<span class="board-task-kind" data-type="${type}">${taskTypes[type]}</span>`:''}
      <span class="drag-handle" aria-hidden="true" title="Перетащить карточку">⠿</span>
    </div>
    <button type="button" class="board-task-title" data-action="task" data-id="${esc(task.id)}">${esc(task.title)}</button>
    ${viewState.taskCardDescription && task.description ? `<p class="board-task-description">${esc(task.description)}</p>` : ''}
    ${viewState.taskCardTags && tags.length ? `<div class="board-tags">${tags.slice(0,3).map(tag=>`<span class="board-tag" title="${esc(tag)}">${esc(tag)}</span>`).join('')}${tags.length>3 ? `<span class="board-tag" aria-label="Ещё меток: ${tags.length-3}">+${tags.length-3}</span>` : ''}</div>` : ''}
    ${taskSignals(task)}
    <footer class="board-task-footer">
      <span class="board-owner" title="${esc(owner)}">${task.owner?ownerAvatar(task):'<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="8" cy="5" r="3"/><path d="M2 15a6 6 0 0 1 12 0"/></svg>'}<span>${esc(owner)}</span></span>
      ${steps.length ? `<span class="board-progress" title="Готово подзадач: ${completed} из ${steps.length}"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" role="img" aria-label="Подзадачи"><circle cx="8" cy="8" r="6" opacity=".25"/><circle cx="8" cy="8" r="6" pathLength="100" stroke-dasharray="${100*completed/steps.length} 100" transform="rotate(-90 8 8)"/></svg>${completed}/${steps.length}</span>` : ''}
      ${viewState.taskCardDue && task.due ? `<span class="board-due ${!isDone(task) && task.due<localToday?'overdue':''}" title="Срок">${dueText(task.due)}</span>` : ''}</footer>
  </article>`;
}

function assigneeField(task) {
  const selected=task.assigneeId || (task.owner?'previous':'');
  return `<div class="task-assignee">
    <label>Исполнитель
      <span class="task-assignee-control">
        <span data-assignee-avatar ${task.owner?'':'hidden'}>${task.owner?taskAvatar(task.owner,task.assigneeId):''}</span>
        <select data-task-assignee>${options(task.owner?{[selected]:task.owner}:{},selected,'Без исполнителя')}</select>
      </span>
    </label>
    <input type="hidden" name="owner" value="${esc(task.owner)}">
    <input type="hidden" name="assigneeId" value="${esc(task.assigneeId)}">
    <button class="text-btn" type="button" data-assign-self hidden>Назначить себе</button>
    <small class="meta" data-assignee-status role="status" hidden></small>
  </div>`;
}

async function bindAssigneeField(form) {
  const select=form.querySelector('[data-task-assignee]');
  const self=form.querySelector('[data-assign-self]');
  const status=form.querySelector('[data-assignee-status]');
  const picture=form.querySelector('[data-assignee-avatar]');
  const {owner,assigneeId}=form.elements;
  if (owner.hasAttribute('data-live-field')) {
    select.disabled=true;
    status.hidden=false;
    status.textContent='Исполнитель назначается автоматически.';
    return;
  }
  if (!canWork()) {
    taskPeople().then(people=>showTaskAvatars(picture,people)).catch(()=>{});
    return;
  }
  const assigned={id:select.value,name:owner.value};
  let members=[];
  select.addEventListener('change',()=>{
    const person=members.find(member=>member.id===select.value);
    assigneeId.value=person?.id ?? (select.value===assigned.id && assigned.id!=='previous'?assigned.id:'');
    owner.value=person?.name ?? (select.value===assigned.id?assigned.name:'');
    picture.hidden=!owner.value;
    picture.innerHTML=owner.value?taskAvatar(owner.value,assigneeId.value):'';
    showTaskAvatars(picture,members);
  });
  status.hidden=false;
  status.textContent='Загружаю участников…';
  try {
    members=[...await taskPeople()];
    if (!form.isConnected) return;
    members.sort((a,b)=>Number(b.self)-Number(a.self) || a.name.localeCompare(b.name,'ru'));
    const duplicateNames=new Set(members.filter((member,index)=>members.findIndex(item=>item.name===member.name)!==index).map(member=>member.name));
    const choices=Object.fromEntries(members.map(member=>[member.id,member.name+
      (member.self?' (ты)':duplicateNames.has(member.name)?' · '+member.id.slice(-4):'')]));
    if (assigned.id && !Object.hasOwn(choices,assigned.id)) choices[assigned.id]=assigned.name+' · ранее назначен';
    const value=select.value;
    select.innerHTML=options(choices,value,'Без исполнителя');
    showTaskAvatars(picture,members);
    status.hidden=true;
    const me=members.find(member=>member.self);
    if (me) {
      const syncSelf=()=>{self.hidden=select.value===me.id;};
      syncSelf();
      select.addEventListener('change',syncSelf);
      self.addEventListener('click',()=>{
        select.value=me.id;
        select.dispatchEvent(new Event('change',{bubbles:true}));
      });
    }
  } catch {
    status.textContent='Не удалось загрузить участников. Попробуй открыть задачу заново.';
  }
}

function bindTaskSections(form) {
  const tabs=form.querySelectorAll('[data-task-tab]');
  const body=form.querySelector('.task-modal-body');
  function show(id) {
    for (const tab of tabs) tab.setAttribute('aria-pressed',String(tab.dataset.taskTab===id));
    for (const panel of body.querySelectorAll('[data-task-pane]')) {
      const visible=panel.dataset.taskPane===id;
      if (panel.hidden!==visible) continue;
      panel.hidden=!visible;
      panel.dispatchEvent(new Event('task-visibility'));
    }
    body.scrollTop=0;
  }
  for (const tab of tabs) tab.onclick=()=>show(tab.dataset.taskTab);
  form.addEventListener('invalid',event=>{
    const panel=event.target.closest('[data-task-pane]');
    if (panel?.hidden) show(panel.dataset.taskPane);
  },true);

}

function openTaskDialog(task,project,stage) {
  task=resolvedRecord('tasks',task);
  const isEdit=Boolean(task.id);
  const type=taskTypeOf(task);
  const showAssistant=isEdit && canWork();
  const tabs={main:'Задача',fields:isEdit?'Параметры':'Параметры и подзадачи',...(isEdit?{discussion:'Обсуждение'}:{}),...(showAssistant?{ai:'Помощник'}:{}),...(isEdit?{journal:'Журнал'}:{})};
  dialog.innerHTML=`<form id="edit-form" class="task-modal" data-kind="task" data-id="${esc(task.id || '')}">
    <header class="task-modal-header">
      <div class="task-modal-context">
        <h2 class="sr-only" id="dialog-title">${isEdit?esc(task.title):'Новая задача'}</h2>
        ${ticket(task)}<span class="task-modal-project">${esc(projectTitle(project))}</span>
        ${isEdit?'<button type="button" data-focus-day disabled>На сегодня</button>':''}
        <button type="button" class="task-modal-close" data-action="close" aria-label="Закрыть задачу">×</button>
      </div>
      <textarea class="task-modal-title" aria-label="Название" rows="1" name="title" maxlength="180" required placeholder="Что нужно сделать?" ${isEdit?'':'autofocus'}>${esc(task.title)}</textarea>
      <div class="task-tabs" role="group" aria-label="Разделы задачи">${Object.entries(tabs).map(([id,name])=>
        `<button type="button" data-task-tab="${id}" aria-pressed="${id==='main'}">${name}</button>`).join('')}</div>
    </header>
    <div class="task-modal-body">
      <section data-task-pane="main">
        ${isEdit?taskSignals(task):''}
        <label class="task-modal-description"><span class="sr-only">Описание</span><textarea name="description" rows="3" maxlength="1000" placeholder="Какой результат нужен? Добавь детали или ссылки.">${esc(task.description)}</textarea></label>
        <div class="task-modal-primary">
          ${assigneeField(task)}
          ${field('Статус','stage',task.stage || stage || openColumn().id,{choices:columnChoices()})}
          ${field('Срок','due',task.due || '',{type:'date'})}
        </div>
        ${isEdit?taskSubtasks(task):''}
      </section>
      ${isEdit?`<section data-task-pane="discussion" hidden>${taskDiscussion()}</section>`:''}
      <section data-task-pane="fields" hidden>
        <div class="task-modal-fields">
          ${field('Проект','project',project,{choices:projectOptions(),placeholder:'Общее по студии'})}
          ${field('Приоритет','priority',taskPriorityOf(task),{choices:taskPriorities})}
          ${field('Тип','type',type,{choices:taskTypes})}
          ${field('Метки через запятую','tags',tagsFor(task).join(', '))}
        </div>
        ${linkFields(task,project)}
        ${isEdit?'':taskSubtasks(task)}
      </section>
      ${showAssistant?assistantPanel('',true):''}
      ${isEdit?journalPanel:''}
    </div>
    <p class="dialog-error task-modal-error" role="alert" hidden></p>
    <footer class="task-modal-footer">
      <div>${isEdit ? button('Удалить','delete-prompt',`data-kind="task" data-id="${esc(task.id)}"`,'danger') : ''}</div>
      <div class="actions">${button('Отмена','close')}<button class="button primary" type="submit">${isEdit ? 'Сохранить' : 'Создать задачу'}</button></div>
    </footer>
  </form>`;
  const opener=document.activeElement;
  dialog.showModal();
  const form=dialog.querySelector('form');
  if (isEdit) lockLinkedFields(form,'tasks',task.id);
  lockStudioForm(form);
  void bindAssigneeField(form);
  bindPicker(form);
  bindTaskSubtasks(form);
  bindTaskDiscussion(form,dialog);
  if (isEdit) {
    checkRefs(form);
    const pin=form.querySelector('[data-focus-day]');
    const set=on=>{pin.textContent=on?'В фокусе':'На сегодня'; pin.setAttribute('aria-pressed',String(on)); pin.disabled=false;};
    priorities().then(ids=>set(ids.includes(task.id))).catch(()=>{pin.hidden=true;});
    pin.onclick=async()=>{
      pin.disabled=true;
      const on=pin.getAttribute('aria-pressed')!=='true';
      try { await setFocus(task.id,on); set(on); main.querySelector('[data-day]')?.dispatchEvent(new Event('day-changed')); }
      catch (e) { pin.disabled=false; report(e); }
    };
  }
  bindTaskSections(form);
  bindPlanJournal(form);
  const assistant=form.querySelector('[data-assistant]');
  if (assistant) bindAssistant(assistant,[],form);
  if (isEdit) form.elements.title.addEventListener('input',()=>{
    form.querySelector('#dialog-title').textContent=form.elements.title.value.trim() || 'Задача';
  });
  if (opener?.matches('[data-action="task"]')) {
    dialog.addEventListener('close',()=>{
      if (dialog.open) return;
      const current=opener.isConnected ? opener : [...main.querySelectorAll('[data-action="task"]')]
        .find(control=>Object.keys(opener.dataset).every(key=>control.dataset[key]===opener.dataset[key]));
      (current ?? main.querySelector('#task-results'))?.focus({preventScroll:true});
    },{once:true});
  }
  if (!isEdit) dialog.querySelector('[name="title"]').focus();
}

function openColumnDialog(id, removing=false) {
  const list=columns();
  const column=list.find(item=>item.id===id);
  if (removing && !column) return;
  const remaining=list.filter(item=>item.id!==id);
  const taskCount=data.tasks.filter(task=>task.stage===id).length;
  const canRemove=remaining.some(item=>!item.done);
  const position=column ? list.indexOf(column)+1 : list.length+1;
  const fields = removing
    ? `<p>${taskCount ? 'Выбери колонку, в которую перейдут все карточки этого статуса по студии.' : 'Пустая колонка будет удалена.'}</p>
      ${taskCount ? field('Переместить карточки в','target','',{choices:columnChoices(remaining),placeholder:'Выбери колонку',required:true,wide:true}) : ''}`
    : field('Название колонки','title',column?.title,{required:true,wide:true})
      + field('Место слева направо','position',String(position),{choices:Object.fromEntries(Array.from({length:list.length+(column?0:1)},(_,i)=>[i+1,String(i+1)]))})
      + `<label class="column-done"><input type="checkbox" name="done" ${column?.done?'checked':''}>Задачи считаются завершёнными</label>`;
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<form id="column-form" class="dialog-inner" data-id="${esc(id)}" data-remove="${removing}">
    <h2 id="dialog-title">${removing ? 'Удалить колонку «'+esc(column.title)+'»' : column ? 'Настроить колонку' : 'Добавить колонку'}</h2>
    <div class="column-fields">${fields}</div><p class="dialog-error" role="alert" hidden></p>
    <div class="dialog-actions"><div>${column && !removing && canRemove ? button('Удалить колонку','column-delete',`data-id="${esc(id)}"`,'danger') : ''}</div>
    <div class="actions">${button('Отмена','close')}<button class="button primary" type="submit">${removing?'Удалить':'Сохранить'}</button></div></div></form>`;
  dialog.showModal();
}

async function saveColumn(form) {
  const id=form.dataset.id || (form.dataset.createId ??= uid());
  const values=new FormData(form);
  const remaining=columns().filter(column=>column.id!==id);
  const removing=form.dataset.remove==='true';
  const title=values.get('title')?.trim() || '';
  const done=values.has('done');
  const target=values.get('target');
  if ((done || removing) && !remaining.some(column=>!column.done)) {
    report(new Error('На доске должна быть хотя бы одна колонка для открытых задач.'));
    return;
  }
  if (!removing && (!title || remaining.some(column=>column.title.toLocaleLowerCase('ru-RU')===title.toLocaleLowerCase('ru-RU')))) {
    report(new Error(title ? 'Колонка с таким названием уже есть.' : 'Укажи название колонки.'));
    return;
  }
  if (!removing) remaining.splice(Number(values.get('position'))-1,0,{id,title,done});
  const ok=await persist(state=>{
    state.taskColumns=remaining;
    if (removing) state.tasks.filter(task=>task.stage===id).forEach(task=>{ task.stage=target; });
  },removing?'Колонка удалена':'Колонка сохранена');
  if (ok) {
    dialog.close();
    render();
    const lane=main.querySelector(`[data-column="${CSS.escape(id)}"]`);
    if (!removing) lane?.querySelector('[data-action="task-column"]')?.focus();
  }
}

let dropHint;

let cardDrag;

let suppressTaskClickUntil=0;

function setTaskStage(state,id,stage,placement) {
  const index=state.tasks.findIndex(task=>task.id===id);
  const task=state.tasks[index];
  if (!task || !columns().some(column=>column.id===stage)) return;
  task.stage=stage;
  if (!placement || placement.before===id) return;
  state.tasks.splice(index,1);
  const before=state.tasks.findIndex(item=>item.id===placement.before && item.stage===stage);
  const last=state.tasks.findLastIndex(item=>item.stage===stage);
  state.tasks.splice(before>=0 ? before : last>=0 ? last+1 : state.tasks.length,0,task);
}

function showDropHint(element, className) {
  if (dropHint && dropHint.element===element && dropHint.className===className) return;
  if (dropHint) dropHint.element.classList.remove(dropHint.className);
  dropHint=element ? {element,className} : null;
  if (element) element.classList.add(className);
}

function clearDrag() {
  showDropHint();
  cardDrag?.card.classList.remove('is-dragging');
  cardDrag?.ghost?.remove();
  cardDrag=null;
}

function dropLocation(event) {
  const element=document.elementFromPoint(event.clientX,event.clientY);
  const lane=element?.closest('.task-lane');
  if (!lane) return null;
  const card=element.closest('.board-task');
  if (!card) return {lane,before:null,element:lane,className:'drop-lane'};
  const position=card.getBoundingClientRect();
  const above=event.clientY < position.top+position.height/2;
  return {
    lane,
    before:above ? card.dataset.taskCard : card.nextElementSibling?.dataset.taskCard ?? card.nextElementSibling?.dataset.taskCardNext ?? null,
    element:card,className:above ? 'drop-before' : 'drop-after',
  };
}

main.addEventListener('pointerdown',event=>{
  if (!canWork()) return;
  const card=event.target.closest('.board-task');
  if (!card || saving || event.button!==0 || !event.isPrimary ||
      (event.pointerType==='touch' && !event.target.closest('.drag-handle'))) return;
  const box=card.getBoundingClientRect();
  cardDrag={card,pointerId:event.pointerId,x:event.clientX,y:event.clientY,box,ghost:null};
});

document.addEventListener('pointermove',event=>{
  if (cardDrag?.pointerId!==event.pointerId) return;
  if (event.buttons===0) { clearDrag(); return; }
  if (!cardDrag.ghost) {
    if (Math.hypot(event.clientX-cardDrag.x,event.clientY-cardDrag.y)<7) return;
    const ghost=cardDrag.card.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.setAttribute('aria-hidden','true');
    ghost.inert=true;
    ghost.style.width=cardDrag.box.width+'px';
    document.body.append(ghost);
    cardDrag.ghost=ghost;
    cardDrag.card.classList.add('is-dragging');
    cardDrag.card.setPointerCapture(event.pointerId);
  }
  const {box,ghost,x,y}=cardDrag;
  ghost.style.transform=`translate(${box.left+event.clientX-x}px,${box.top+event.clientY-y}px)`;
  const placement=dropLocation(event);
  if (!placement) { showDropHint(); return; }
  event.preventDefault();
  showDropHint(placement.element,placement.className);
});

document.addEventListener('pointercancel',clearDrag);

document.addEventListener('pointerup',async event=>{
  if (cardDrag?.pointerId!==event.pointerId) return;
  if (!cardDrag.ghost) { clearDrag(); return; }
  suppressTaskClickUntil=Date.now()+250;
  const placement=dropLocation(event);
  if (!placement) { clearDrag(); return; }
  event.preventDefault();
  const id=cardDrag.card.dataset.taskCard, stage=placement.lane.dataset.column;
  const {before}=placement;
  clearDrag();
  if (id===before) return;
  const column=columns().find(item=>item.id===stage);
  if (!column || saving || !canWork()) return;
  // Preview only the board. The store retains its server revision for conflict checks.
  const results=placement.lane.closest('#task-results');
  const project=results.dataset.project;
  const tasks=taskScope(project).map(task=>task.id===id ? {...task} : task);
  const move=state=>setTaskStage(state,id,stage,{before});
  move({tasks});
  results.innerHTML=taskResults(tasks,project);
  checkRefs(results);
  const saved=await persist(move,'Карточка перемещена · '+column.title,[],id);
  if (saved || results.isConnected) render();
});

export { assignTaskNumbers, defaultColumns, doneColumn, openColumnDialog, openTaskDialog, focusTasks, recentTasks, saveColumn, setTaskStage, suppressTaskClickUntil, taskResults, taskScope };

export default {
  id:'tasks', title:'Задачи', icon:'☑', render:tasksPage, afterRender:checkRefs, actions:{csv:openTaskImport},
  records:{
    collection:'tasks',title:'title',
    fields:{
      title:{label:'Название',map:true,wide:true},
      description:{label:'Описание',type:'textarea',map:true},
      owner:{label:'Исполнитель',map:true},
      due:{label:'Срок',type:'date'},
      project:{label:'Проект',choices:projectOptions,placeholder:'Общее по студии'},
      type:{label:'Тип',default:'task',choices:taskTypes},
      priority:{label:'Приоритет',default:'normal',choices:taskPriorities},
    },
  },
  count:()=>data.tasks.filter(task=>!isDone(task)).length,
  create:{label:'Задачу',action:'task',projectScoped:true},
  projectSections:{tasks:{title:'Задачи',render:project=>taskBoard(project.id),create:{label:'Новая задача',action:'task'}}},
  search:()=>data.tasks.map(task=>resolvedRecord('tasks',task)).map(task=>({
    kind:'task',id:task.id,label:task.title,detail:taskKey(task),
    context:[ticketAliases(task),task.description,task.owner,task.pullRef?'PR #'+task.pullRef:'',task.commitRef,blocker(task)?.title,projectTitle(task.project),...tagsFor(task)].join(' '),
  })),
};
