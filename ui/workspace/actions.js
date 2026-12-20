import { validateLinks } from '../modules/task-links.js';
import { viewState } from './state.js';
import { $, button, dialog, esc, main, options, uid } from '../core/ui.js';
import { data, lookup, persist, report, saving, upsert } from '../core/store.js';
import { defaultColumns, doneColumn, openColumnDialog, saveColumn, setTaskStage, suppressTaskClickUntil, taskResults, taskScope } from '../modules/tasks.js';
import { readTaskSubtasks } from '../modules/task-details.js';
import { go, moduleAction, moduleSubmit, navigate, render, route } from '../core/navigation.js';
import { enabledModules } from '../core/modules.js';
import { openCommand, pickCommand, updateCommand } from '../core/command.js';
import { collections, confirmDialog, openDialog } from './forms.js';
import { customFieldRow, ideaDrafts, openIdeaCreate, readIdeaForm, refreshIdeaDraft, saveIdea, showIdea } from '../modules/ideas.js';
import { refreshForecast } from '../modules/finance.js';
import { projectTitle, serviceOptions, validateProject } from '../modules/projects.js';
import { canManageStudio, canWork, studioAccess } from '../core/studio-access.js';
import { formRecordValues, freezeLinkedValues, pruneRecordLinks } from '../core/relations.js';

function closeBoardPanel(restoreFocus=false) {
  if (!viewState.boardPanel) return;
  const trigger=main.querySelector(`[data-action="board-panel"][data-id="${viewState.boardPanel}"]`);
  if (trigger) {
    trigger.setAttribute('aria-expanded','false');
    $('#board-panel-'+viewState.boardPanel).hidden=true;
    if (restoreFocus) trigger.focus();
  }
  viewState.boardPanel='';
}

function clearTaskFilter(id) {
  if (!id) viewState.taskSearch='';
  if (!id || id==='owner') viewState.taskOwner='';
  if (!id || id==='project') viewState.taskFilter='';
  if (!id || id==='type') viewState.taskType='';
  if (!id || id==='priority') viewState.taskPriority='';
  if (!id || id==='tag') viewState.taskTag='';
}

document.addEventListener('click',async event=>{
  if (viewState.boardPanel && !event.target.closest('.board-popover-wrap')) closeBoardPanel();
  const control=event.target.closest('button');
  if (!control) return;
  const {route:destination,action,id,project,kind} = control.dataset;
  if (action==='task' && Date.now()<suppressTaskClickUntil) return;
  if (destination) {
    if (control.closest('#nav') && location.hash==='#'+destination && !main.querySelector('[role=alert]:not([hidden])')) return;
    navigate(destination);
    return;
  }
  if (action==='close') { dialog.close(); return; }
  if (!data) return;
  if (!action || saving) return;
  if (!canManageStudio() && ['task-column','column-delete'].includes(action)) return;
  if (studioAccess.role!=='creator' && ['clear-demo','confirm-clear'].includes(action)) return;
  if (!canWork() && (Object.hasOwn(collections,action) && !id || ['quick','idea-create','idea-field-add','idea-field-remove','idea-stage','finish','delete-prompt','confirm-delete'].includes(action))) return;
  if (moduleAction(action,control)) return;
  if (action==='command') { openCommand(); return; }
  if (action==='command-pick') { pickCommand(Number(control.dataset.index)); return; }
  if (action==='quick') {
    const current=route();
    const currentProject=current.page==='project' ? current.id : '';
    const preferred=currentProject ? (current.tab==='finance' || current.tab==='model' ? 'finance' : 'tasks') : current.page;
    const selectedProject=current.page==='tasks' ? viewState.taskFilter :
      current.page==='finance' ? viewState.financeProject : '';
    const creation=enabledModules().filter(module=>module.create)
      .sort((a,b)=>Number(b.id===preferred)-Number(a.id===preferred))
      .map(module=>({...module.create,project:currentProject || (module.id===preferred && selectedProject) || ''}));
    if (!creation.length) return;
    dialog.innerHTML=`<div class="dialog-inner"><h2 id="dialog-title">Что создать?</h2><div class="dialog-list">
      ${creation.map(item=>button(item.label,item.action,item.projectScoped ? `data-project="${esc(item.project)}"` : '')).join('')}
      </div><div class="dialog-actions"><div></div>${button('Закрыть','close')}</div></div>`;
    dialog.showModal();
  } else if (Object.hasOwn(collections,action)) openDialog(action,id,project,control.dataset.stage);
  else if (action==='task-column' || action==='column-delete') openColumnDialog(id,action==='column-delete');
  else if (action==='board-panel') {
    const wasOpen=viewState.boardPanel===id;
    closeBoardPanel();
    if (!wasOpen) {
      viewState.boardPanel=id;
      control.setAttribute('aria-expanded','true');
      $('#board-panel-'+id).hidden=false;
    }
  }
  else if (action==='task-view') {
    viewState.taskView=id;
    render();
    main.querySelector('[data-action="task-view"][aria-pressed="true"]')?.focus({preventScroll:true});
  }
  else if (action==='task-search-clear') {
    const input=main.querySelector('[data-filter="taskSearch"]');
    input.value='';
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
  }
  else if (action==='task-filter-remove' || action==='task-filter-clear') {
    clearTaskFilter(action==='task-filter-remove' ? id : '');
    render();
    main.querySelector('[data-action="board-panel"][data-id="filters"]')?.focus({preventScroll:true});
  }
  else if (action==='project-filter') {
    viewState.projectFilter=id;
    render();
    main.querySelector('[data-action="project-filter"][aria-pressed="true"]')?.focus({preventScroll:true});
  }
  else if (action==='task-owner') {
    viewState.taskOwner=viewState.taskOwner===id ? '' : id;
    render();
    main.querySelector(`[data-action="task-owner"][data-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
  }
  else if (action==='idea-open') {
    showIdea(id);
  } else if (action==='idea-create') {
    openIdeaCreate();
  } else if (action==='idea-field-add') {
    const list=control.form.querySelector('.idea-custom-list');
    list.insertAdjacentHTML('beforeend',customFieldRow({id:uid(),name:'',value:''}));
    list.lastElementChild.querySelector('[data-custom-name]').focus();
  } else if (action==='idea-field-remove') {
    const form=control.form;
    control.closest('[data-custom-field]').remove();
    refreshIdeaDraft(form);
    form.querySelector('[data-action="idea-field-add"]').focus({preventScroll:true});
  } else if (action==='idea-select') {
    viewState.selectedIdea=id;
    if (location.hash!=='#ideas/'+id) history.replaceState(null,'','#ideas/'+id);
    render();
    main.querySelector('[data-action="idea-select"][aria-pressed="true"]')?.focus({preventScroll:true});
  } else if (action==='idea-stage') {
    if (await saveIdea(control.form,control.dataset.stage)) {
      main.querySelector('[data-idea-stage-focus]')?.focus({preventScroll:true});
    }
  }
  else if (action==='select-service') {
    viewState.selectedService=id;
    render();
    main.querySelector(`[data-action="select-service"][data-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
  } else if (action==='chart-month') {
    viewState.chartAnchor ??= viewState.chosenMonth;
    viewState.chosenMonth=control.dataset.month;
    render();
    main.querySelector(`[data-action="chart-month"][data-month="${viewState.chosenMonth}"]`)?.focus({preventScroll:true});
  } else if (action==='open-journal') {
    const current=route();
    viewState.financeService=id ?? null;
    viewState.financeKind=kind;
    viewState.financeView='journal';
    if (control.dataset.month) {
      viewState.chosenMonth=control.dataset.month;
      viewState.chartAnchor=control.dataset.month;
    }
    const focusSelection=()=>$('#journal-selection')?.focus();
    if (current.page==='project' && current.tab!=='finance') {
      window.addEventListener('hashchange',focusSelection,{once:true});
      go('project/'+current.id+'/finance');
    } else {
      if (current.page==='finance' && project!==undefined) viewState.financeProject=project;
      render();
      focusSelection();
    }
  } else if (action==='clear-journal') {
    viewState.financeService=null;
    viewState.financeKind='';
    render();
    main.querySelector('[data-action="finance-view"][data-id="journal"]')?.focus();
  }
  else if (action==='finance-view') {
    viewState.financeView=id;
    if (id!=='journal') {
      viewState.financeService=null;
      viewState.financeKind='';
    }
    render();
    main.querySelector('[data-action="finance-view"][aria-pressed="true"]')?.focus({preventScroll:true});
  }
  else if (action==='finish') {
    const destination=doneColumn()?.id;
    if (destination && await persist(state=>setTaskStage(state,id,destination),'Задача завершена')) render();
  } else if (action==='clear-demo') {
    confirmDialog('Очистить демонстрационное пространство?','Будут удалены все записи в этом пространстве, включая изменения и новые записи, сделанные во время работы с демоданными.', 'confirm-clear');
  } else if (action==='confirm-clear') {
    if (await persist(state=>{
      Object.assign(state,{projects:[],ideas:[],tasks:[],transactions:[],services:[],models:{},taskColumns:defaultColumns,nextTaskNumber:1,demo:false});
      pruneRecordLinks(state);
    },'Рабочее пространство очищено')) {
      ideaDrafts.clear();
      dialog.close();
      render();
    }
  } else if (action==='delete-prompt') {
    const message = {
      project:'Проект, его задачи, сервисы, операции и прогнозы будут удалены.',
      service:'Расходы и поступления сохранятся в проекте. Дочерние сервисы подключатся к родительскому узлу.',
    }[kind] || 'Запись будет удалена из рабочего пространства.';
    confirmDialog('Удалить запись?',message,'confirm-delete',`data-kind="${kind}" data-id="${id}"`);
  } else if (action==='confirm-delete') {
    const ok = await persist(state=>{
      const relatedTaskIds=new Set(kind==='project' ? state.tasks.filter(task=>task.project===id).map(task=>task.id) : []);
      freezeLinkedValues(state,({from})=>from.module===collections[kind] && from.id===id ||
        from.module==='tasks' && relatedTaskIds.has(from.id));
      state[collections[kind]] = state[collections[kind]].filter(x=>x.id!==id);
      if (kind==='project') {
        for (const key of ['tasks','services','transactions']) state[key]=state[key].filter(x=>x.project!==id);
        delete state.models[id];
      }
      if (kind==='service') {
        const parent=lookup('services',id).parent;
        state.services.forEach(x=>{ if (x.parent===id) x.parent=parent; });
        state.transactions.forEach(x=>{ if (x.service===id) x.service=''; });
      }
      pruneRecordLinks(state);
    },'Запись удалена');
    if (ok) {
      if (kind==='idea') ideaDrafts.delete(id);
      dialog.close();
      if (kind==='project' && route().id===id) go('projects'); else render();
    }
  }
});

document.addEventListener('change',async event=>{
  const input=event.target;
  const filter=input.dataset.filter || (input.closest('.board-popover') ? input.name : '');
  if (filter) {
    if (!input.checkValidity()) return;
    if (filter==='month') {
      viewState.chosenMonth=input.value;
      viewState.chartAnchor=viewState.chosenMonth;
    }
    if (filter==='financeProject') {
      viewState.financeProject=input.value==='all' ? undefined : input.value;
      viewState.financeService=null;
      viewState.financeKind='';
    }
    if (filter==='project') viewState.projectFilter=input.value;
    if (filter==='taskProject') {
      viewState.taskFilter=input.value;
      viewState.taskOwner='';
      viewState.taskTag='';
    }
    if (filter==='taskType') viewState.taskType=input.value;
    if (filter==='taskPriority') viewState.taskPriority=input.value;
    if (filter==='taskTag') viewState.taskTag=input.value;
    if (['hideCompleted','compactCards','taskCardDescription','taskCardTags','taskCardDue'].includes(filter)) viewState[filter]=input.checked;
    if (filter==='taskSearch' || filter==='ideaSearch') return;
    if (filter==='scenario') viewState.scenario=input.value;
    if (filter==='modelStart') {
      viewState.modelStart=input.value;
      refreshForecast(input.form);
      return;
    }
    render();
    main.querySelector(`[data-filter="${filter}"], .board-popover [name="${filter}"]`)?.focus({preventScroll:true});
  } else if (input.name==='project' && input.form?.dataset.kind==='transaction') {
    const services=input.form.elements.service;
    services.innerHTML=options(serviceOptions(input.value),'','Без сервиса');
  } else if (input.form?.dataset.kind==='task' && input.name==='project') {
    $('.task-modal-project').textContent=projectTitle(input.value);
  }
});

document.addEventListener('input',event=>{
  if (event.target.id==='command-query') {
    updateCommand(event.target.value);
    return;
  }
  if (event.target.dataset.filter==='taskSearch') {
    viewState.taskSearch=event.target.value;
    const {page,id}=route();
    const project=page==='project' ? id : undefined;
    $('#task-results').innerHTML=taskResults(taskScope(project),project);
    return;
  }
  if (event.target.dataset.filter==='ideaSearch') {
    viewState.ideaSearch=event.target.value;
    const caret=event.target.selectionStart;
    render();
    const input=main.querySelector('[data-filter="ideaSearch"]');
    input.focus({preventScroll:true});
    input.setSelectionRange(caret,caret);
    return;
  }
  const form=event.target.form;
  if (form?.id==='idea-create' || form?.id==='idea-editor') {
    event.target.setCustomValidity('');
    const row=event.target.closest('[data-custom-field]');
    if (row) {
      const name=row.querySelector('[data-custom-name]');
      const value=row.querySelector('[data-custom-value]').value.trim();
      name.required=Boolean(value);
      name.setCustomValidity(value && !name.value.trim() ? 'Укажи название поля.' : '');
    }
    refreshIdeaDraft(form);
    return;
  }
  if (form?.id==='model-form' && event.target.name) {
    refreshForecast(form);
    $('#model-status').textContent='Допущения изменены. Сохрани, чтобы они были доступны после обновления.';
  }
});

document.addEventListener('submit',async event=>{
  const form=event.target;
  if (!canWork() && ['idea-create','idea-editor','column-form','edit-form','model-form'].includes(form.id)) { event.preventDefault(); return; }
  if (form.dataset.module) {
    event.preventDefault();
    if (!saving) moduleSubmit(form);
    return;
  }
  if (form.id==='idea-create' || form.id==='idea-editor') {
    event.preventDefault();
    if (saving) return;
    if (form.id==='idea-editor') {
      await saveIdea(form);
      return;
    }
    const values=readIdeaForm(form);
    if (!values.title) {
      form.elements.title.setCustomValidity('Укажи название идеи.');
      form.elements.title.reportValidity();
      return;
    }
    const id=form.dataset.createId ??= uid();
    if (await persist(state=>{ state.ideas.push({...values,id,stage:'new'}); },'Идея записана')) {
      dialog.close();
      showIdea(id);
    }
    return;
  }
  if (form.id==='column-form') {
    event.preventDefault();
    if (!saving) await saveColumn(form);
    return;
  }
  if (form.id!=='edit-form' && form.id!=='model-form') return;
  event.preventDefault();
  if (saving) return;
  const values=formRecordValues(form);
  const {kind,id,project}=form.dataset;
  if (form.id==='model-form') {
    const current=viewState.scenario;
    const assumptions=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,Number(value)]));
    const start=viewState.modelStart;
    if (await persist(state=>{ state.models[project] ??= {}; state.models[project][current]={...assumptions,start}; },'Сценарий сохранён')) render();
    return;
  }
  if (('name' in values && !values.name) || ('title' in values && !values.title)) { report(new Error('Укажи название.')); return; }
  const error=kind==='project' && validateProject(values);
  if (error) { report(new Error(error)); return; }
  if (kind==='transaction') values.amount=Number(values.amount);
  if (kind==='task') {
    values.title=values.title.replace(/\s+/g,' ');
    values.tags=[...new Set(values.tags.split(',').map(tag=>tag.trim()).filter(Boolean))];
    const issue=validateLinks(values,id);
    if (issue) { form.querySelector('[data-task-tab=fields]').click(); return report(Error(issue)); }
    values.subtasks=readTaskSubtasks(form);
    if (form.plan) {
      const {id,indices,choices,fields,review}=form.plan;
      for (const key of review.fields) values[key]=fields[key].after;
      if (values.subtasks.length+indices.length>50) return report(Error('В задаче может быть до 50 подзадач.'));
      for (const i of indices) values.subtasks.push({id:id+':'+i,title:choices[i],done:false});
    }
  }
  if (kind==='service') {
    if (values.url && !/^https?:\/\//i.test(values.url)) { report(new Error('Ссылка должна начинаться с https:// или http://.')); return; }
    values.project=project;
  }
  const key=collections[kind], recordId=id || (form.dataset.createId ??= uid());
  const ok=await persist(state=>{
    const existing = state[key].find(x=>x.id===id);
    if (kind==='task' && !existing) values.number=state.nextTaskNumber++;
    if (kind==='task' && existing) {
      const {stage,...details}=values;
      Object.assign(existing,details);
      setTaskStage(state,id,stage);
      return;
    }
    upsert(state,key,{...existing,...values,id:recordId});
  },form.plan?'План принят · подзадачи добавлены':!id && (kind==='project' ||
    kind==='task' && route().tab==='start' && route().id===project)?null:undefined,[],null,form.plan?.review);
  if (ok) {
    dialog.close();
    if (kind==='project' && !id) go('project/'+recordId);
    else {
      if (kind==='service') viewState.selectedService=recordId;
      render();
      if (kind==='task' && !id) main.querySelector('.project-setup .studio-welcome-hero .primary')?.focus();
    }
  }
});

export { closeBoardPanel };
