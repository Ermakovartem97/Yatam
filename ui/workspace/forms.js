import { data, lookup, saving } from '../core/store.js';
import { entryTabs, bindEntryTabs, button, dialog, esc, field, localToday, month } from '../core/ui.js';
import { openTaskDialog } from '../modules/tasks.js';
import { parentOptions, projectFields, projectOptions, projectTitle, roles, serviceOptions } from '../modules/projects.js';
import { viewState } from './state.js';
import { types } from '../modules/finance.js';
import { lockStudioForm } from '../core/studio-access.js';
import { lockLinkedFields } from '../core/relations.js';

const collections = {project:'projects',task:'tasks',idea:'ideas',transaction:'transactions',service:'services'};

const titles = {
  project:['Новый проект · достаточно названия','Изменить проект'],
  transaction:['Добавить операцию','Изменить операцию'],
  service:['Добавить сервис','Изменить сервис'],
};

function openDialog(kind,id,project='',stage='') {
  if (!data || saving) return;
  const item = id ? lookup(collections[kind],id) : {};
  if (!item) return;
  if (dialog.open) dialog.close();
  project = item.project ?? project;
  if (kind==='task') {
    openTaskDialog(item,project,stage);
    return;
  }
  const titleField = (name,val) => field('Название',name,val,{required:true,wide:true});
  const textArea = (label,name,value) => field(label,name,value,{type:'textarea',wide:true});
  const projectField=(key,placeholder)=>{
    const config=projectFields[key];
    return field(config.label,key,item[key] || config.default,{...config,placeholder,wide:config.wide ?? config.type==='textarea'});
  };
  const fields = {
    project:()=>`<div class="entry-title">${projectField('name','Название проекта')}</div>
      ${entryTabs('Проект','План и ссылки')}
      <section data-entry-pane="main" class="form-grid">
        ${projectField('description','Что должно получиться и для кого?')}
        ${projectField('owner','Имя или команда')}${projectField('stage')}
      </section>
      <section data-entry-pane="extra" class="form-grid" hidden>
        ${projectField('next','Например, согласовать макет')}
        ${projectField('due')}${projectField('trackerUrl','https://')}
      </section>`,
    transaction:()=>field('Проект','project',project,{choices:projectOptions(),placeholder:'Общее по студии'})
      + field('Тип','type',item.type || (viewState.financeView==='payout' ? 'payout' : 'expense'),{choices:types})
      + field('Дата','date',item.date || (viewState.chosenMonth===month() ? localToday : viewState.chosenMonth+'-01'),{type:'date',required:true})
      + field('Сумма, ₽','amount',item.amount,{type:'number',required:true,min:.01,max:1000000000,step:.01})
      + field('Сервис','service',item.service || '',{choices:serviceOptions(project),placeholder:'Без сервиса',wide:true})
      + textArea('Комментарий','note',item.note),
    service:()=>titleField('name',item.name)
      + field('Роль','role',item.role || 'other',{choices:roles})
      + field('Подключён к','parent',item.parent || '',{choices:parentOptions(project,id),placeholder:projectTitle(project)})
      + field('Ссылка на кабинет','url',item.url || '',{type:'url',wide:true})
      + textArea('Описание','note',item.note),
  }[kind]();
  dialog.innerHTML = `<form id="edit-form" class="dialog-inner" data-kind="${kind}" data-id="${esc(id)}" data-project="${esc(project)}">
    <h2 id="dialog-title">${titles[kind][id ? 1 : 0]}</h2><div class="${kind==='project'?'project-entry':'form-grid'}">${fields}</div><p class="dialog-error" role="alert" hidden></p>
    <div class="dialog-actions"><div>${id ? button('Удалить','delete-prompt',`data-kind="${kind}" data-id="${id}"`,'danger') : ''}</div>
    <div class="actions">${button('Отмена','close')}<button class="button primary" type="submit">${kind==='project' && !id?'Создать проект':'Сохранить'}</button></div></div></form>`;
  dialog.showModal();
  const form=dialog.querySelector('form');
  if (kind==='project') bindEntryTabs(form);
  if (kind==='project' && id) lockLinkedFields(form,'projects',id);
  lockStudioForm(form);
}

function confirmDialog(title,message,action,attrs='') {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<div class="dialog-inner"><h2 id="dialog-title">${esc(title)}</h2><p>${esc(message)}</p>
    <p class="dialog-error" role="alert" hidden></p><div class="dialog-actions"><div></div><div class="actions">${button('Отмена','close')}${button('Подтвердить',action,attrs,'primary')}</div></div></div>`;
  dialog.showModal();
  dialog.querySelector('[data-action="close"]').focus();
}

export { collections, confirmDialog, openDialog };
