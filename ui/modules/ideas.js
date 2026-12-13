import { canWork } from '../core/studio-access.js';
import { viewState } from '../workspace/state.js';
import { data, lookup, persist, saving } from '../core/store.js';
import { button, dialog, empty, esc, heading, firstRecord } from '../core/ui.js';
import { navigate, render } from '../core/navigation.js';
import { availableLinkRules, configuredLinkRules, formRecordValues, lockLinkedFields, resolvedRecord, storedRecord } from '../core/relations.js';
import { recordLinksPanel } from '../core/relation-panel.js';
import { isModuleEnabled } from '../core/modules.js';

const workflow = {new:'Новая',testing:'На проверке',ready:'К запуску',converted:'Проект'};

const ideaSections = {new:'Новые',testing:workflow.testing,ready:workflow.ready,later:'Отложенные',converted:'В проектах'};

const canMoveTo = stage => stage!=='converted' && Object.hasOwn(workflow,stage);
export function ideaStage(idea) {
  if (data.recordLinks?.some(link=>link.from.module==='ideas' && link.from.id===idea.id &&
    link.to.module==='projects' && storedRecord(link.to.module,link.to.id))) return 'converted';
  return canMoveTo(idea.stage) || idea.stage==='later' ? idea.stage : 'new';
}

const ideaDrafts=new Map();
const openChecks=new Set();

document.addEventListener('toggle',event=>{
  const check=event.target;
  if (!check.isConnected || !check.matches('#idea-editor .idea-check')) return;
  const id=check.closest('form').dataset.id;
  if (check.open) openChecks.add(id);
  else openChecks.delete(id);
},true);

function ideasPage(context,{id}) {
  if (!data.ideas.length) return heading('Банк идей','') + firstRecord({
    title:'Здесь будут идеи команды',description:'Идею можно записать одним названием. Описание, свои поля и план проверки легко добавить позже.',
    label:'Записать идею',action:canWork() && 'idea-create',example:'Запись на консультацию',
    details:[['Статус','На проверке'],['Как проверить','Спросить у пяти клиентов']],
  });
  const search=viewState.ideaSearch.trim().toLocaleLowerCase('ru-RU');
  const items=data.ideas.map(idea=>resolvedRecord('ideas',idea))
    .filter(i=>!search || (i.title+' '+ideaSearchText(i)).toLocaleLowerCase('ru-RU').includes(search)).reverse();
  const groups=Map.groupBy(items,ideaStage);
  const first=Object.keys(ideaSections).find(stage=>groups.has(stage));
  const chosen=items.find(idea=>idea.id===(id || viewState.selectedIdea)) || groups.get(first)?.[0];
  return heading('Банк идей','',button('＋ Новая идея','idea-create','','primary')) +
    `<div class="idea-split">
      <section class="idea-index" aria-label="Список идей"><label class="idea-search"><span class="sr-only">Поиск идей</span><input type="search" data-filter="ideaSearch" placeholder="Поиск идей" value="${esc(viewState.ideaSearch)}"></label>
      ${items.length ? Object.entries(ideaSections).filter(([id])=>groups.has(id)).map(([id,label])=>`<section class="idea-list-group" aria-labelledby="idea-group-${id}">
        <h2 id="idea-group-${id}"><span class="idea-row-dot" data-stage="${id}" aria-hidden="true"></span>${id==='converted' && !isModuleEnabled('projects')?'Связанные идеи':label}<span class="idea-group-count">${groups.get(id).length}</span></h2>
        ${groups.get(id).map(idea=>`<button class="idea-index-row" type="button" data-action="idea-select" data-id="${esc(idea.id)}" aria-pressed="${chosen.id===idea.id}"><strong>${esc(idea.title)}</strong>
          ${idea.audience || ideaDrafts.has(idea.id) ? `<small>${[idea.audience,ideaDrafts.has(idea.id)?'Черновик':''].filter(Boolean).map(esc).join(' · ')}</small>` : ''}</button>`).join('')}
      </section>`).join('') : empty(search?'По этому запросу ничего не нашлось.':'Здесь появятся ваши идеи.')}
      </section>
      ${chosen ? ideaCard(chosen,ideaStage(chosen)) : '<section class="card idea-sheet"><p class="empty">Попробуй другое название или очисти поиск.</p></section>'}
    </div>`;
}

function ideaWorkflow(idea,stage) {
  const paused=stage==='later';
  const linked=stage==='converted';
  const previous=canMoveTo(idea.previousStage) ? idea.previousStage : 'new';
  const active=paused ? previous : stage;
  const position=Object.keys(workflow).indexOf(active);
  const projects=isModuleEnabled('projects');
  const projectRule=configuredLinkRules('ideas').find(rule=>rule.to==='projects');
  const hint = {
    new:projectRule ? 'На этапе «К запуску» появится действие «'+projectRule.name+'».' : 'Нажми нужный этап.',
    testing:'Запиши результат проверки, прежде чем запускать идею.',
    ready:availableLinkRules('ideas',idea.id).length?'Доступные действия — в блоке «Связи».':'Идея готова к запуску.',
    later:`Вернётся на этап «${workflow[previous]}».`,
    converted:projects?'Идея связана с проектом.':'Связь с проектом сохранена. Модуль «Проекты» выключен.',
  }[stage];
  const action=paused ? button('Вернуть в работу','idea-stage',`data-stage="${previous}"`,'quiet') : '';
  return `<section class="idea-flow" aria-labelledby="idea-flow-title">
    <div class="idea-flow-heading"><h3 id="idea-flow-title" ${paused?'tabindex="-1" data-idea-stage-focus':''}>${paused?'Отложена':'Этап идеи'}</h3>
      ${paused || linked ? '' : button('Отложить','idea-stage','data-stage="later"','idea-pause')}</div>
    <ol class="idea-flow-steps" aria-label="Этапы идеи">${Object.entries(workflow).filter(([id])=>id!=='converted' || projects && (projectRule || linked)).map(([id,label],index)=>{
      const state=id===active ? paused?'paused':'current' : index<position?'past':'next';
      const contents=`<span class="idea-step-dot" aria-hidden="true">${state==='past'?'✓':id==='converted'?'↗':''}</span><span>${label}</span>`;
      return `<li data-state="${state}">${!paused && !linked && id!==active && id!=='converted'
        ? `<button type="button" class="idea-step" data-action="idea-stage" data-stage="${id}" aria-label="Перевести на этап «${label}»">${contents}</button>`
        : `<span class="idea-step" ${state==='current'?'aria-current="step" tabindex="-1" data-idea-stage-focus':''}>${contents}</span>`}</li>`;
    }).join('')}</ol>
    <div class="idea-flow-next">${hint?`<p>${esc(hint)}</p>`:''}${action}</div>
  </section>`;
}

function ideaCard(idea,stage) {
  const draft=ideaDrafts.get(idea.id);
  const values=resolvedRecord('ideas',{...idea,...draft});
  const attrs=`data-id="${esc(idea.id)}"`;
  const checkNote=values.outcome ? 'Есть результат' : values.test ? 'Есть эксперимент' : values.criterion ? 'Есть критерий' : '';
  return `<article class="card idea-sheet" aria-label="Детали идеи">
    <form id="idea-editor" data-id="${esc(idea.id)}">
      <header class="idea-editor-header">
        <h2 class="sr-only">${esc(idea.title)}</h2>
        <label class="idea-editor-title"><span class="sr-only">Название идеи</span><input name="title" maxlength="180" value="${esc(values.title)}" required></label>
        ${ideaWorkflow(idea,stage)}
        ${recordLinksPanel('ideas',idea.id)}
      </header>
      <div class="idea-editor-fields">
        <label class="idea-description">Описание<textarea name="description" rows="2" maxlength="1000" placeholder="Что ты хочешь сделать и зачем?">${esc(values.description)}</textarea></label>
        ${ideaDetails(values)}
        <details class="idea-check" ${openChecks.has(idea.id)?'open':''}><summary><span>Проверка идеи</span>${checkNote?`<small>${checkNote}</small>`:''}</summary><div>
          <label>Эксперимент<textarea name="test" rows="2" maxlength="1000" placeholder="Что сделаем, чтобы проверить гипотезу?">${esc(values.test)}</textarea></label>
          <label>Критерий успеха<textarea name="criterion" rows="2" maxlength="1000" placeholder="Как поймём, что сработало?">${esc(values.criterion)}</textarea></label>
          <label>Результат проверки<textarea name="outcome" rows="2" maxlength="1000" placeholder="Что получилось и какой вывод?">${esc(values.outcome)}</textarea></label>
        </div></details>
      </div>
      <footer class="idea-editor-footer">${button('Удалить','delete-prompt',`data-kind="idea" ${attrs}`,'danger')}
        <div class="actions"><span id="idea-draft-status" class="meta" role="status">${draft?'Есть несохранённые изменения':''}</span><button id="idea-save" type="submit" class="button" ${draft?'':'disabled'}>Сохранить</button></div>
      </footer>
    </form></article>`;
}

function ideaFieldsFor(idea) {
  return idea.customFields ?? [];
}

function ideaSearchText(idea) {
  return [idea.audience,idea.description,idea.test,...ideaFieldsFor(idea).flatMap(field=>[field.name,field.value])].join(' ');
}

function customFieldRow(field) {
  return `<div class="idea-custom-row" data-custom-field="${esc(field.id)}">
    <label><span class="sr-only">Название поля</span><input data-custom-name type="text" maxlength="80" placeholder="Название поля" value="${esc(field.name)}" ${field.value?'required':''}></label>
    <label class="idea-property-value"><span class="sr-only">Значение поля</span><textarea data-custom-value rows="1" maxlength="1000" placeholder="Значение">${esc(field.value)}</textarea></label>
    <button class="idea-custom-remove" type="button" data-action="idea-field-remove" aria-label="Удалить поле" title="Удалить поле">×</button>
  </div>`;
}

function ideaDetails(idea) {
  return `<section class="idea-details" aria-label="Детали">
    <header><h3>Детали</h3>${button('＋ Добавить поле','idea-field-add','','idea-add-field')}</header>
    <label class="idea-property-row"><span>Для кого</span><input name="audience" maxlength="180" value="${esc(idea.audience)}" placeholder="Кому пригодится идея?"></label>
    <div class="idea-custom-list">${ideaFieldsFor(idea).map(customFieldRow).join('')}</div>
  </section>`;
}

function openIdeaCreate() {
  if (dialog.open) dialog.close();
  dialog.innerHTML=`<form id="idea-create" class="dialog-inner idea-create-form">
    <h2 id="dialog-title">Новая идея</h2>
    <p class="meta">Заполни то, что уже знаешь. Для сохранения достаточно названия.</p>
    <div class="idea-create-main">
      <label>Название<input name="title" maxlength="180" required placeholder="Как назвать идею?"></label>
      <label>Описание<textarea name="description" rows="4" maxlength="1000" placeholder="Что ты хочешь сделать и зачем?"></textarea></label>
      ${ideaDetails({})}
      <details class="idea-check">
        <summary><span>Проверка идеи</span></summary>
        <div>
          <label>Как проверить<textarea name="test" rows="2" maxlength="1000" placeholder="Первый эксперимент"></textarea></label>
          <label>Критерий успеха<textarea name="criterion" rows="2" maxlength="1000" placeholder="Как поймём, что сработало?"></textarea></label>
        </div>
      </details>
    </div>
    <p class="dialog-error" role="alert" hidden></p>
    <div class="dialog-actions idea-create-actions">${button('Отмена','close')}<button class="button primary" type="submit">Сохранить идею</button></div>
  </form>`;
  dialog.showModal();
  dialog.querySelector('[name="title"]').focus();
}

function showIdea(id) {
  const idea=lookup('ideas',id);
  if (!idea) return;
  viewState.selectedIdea=id;
  viewState.ideaSearch='';
  navigate('ideas/'+id);
}

function readIdeaForm(form) {
  const values=formRecordValues(form);
  values.customFields=Array.from(form.querySelectorAll('[data-custom-field]'),row=>({
    id:row.dataset.customField,
    name:row.querySelector('[data-custom-name]').value.trim(),
    value:row.querySelector('[data-custom-value]').value.trim(),
  })).filter(field=>field.name || field.value);
  return values;
}

function ideaChanged(idea,values) {
  const {customFields,...textValues}=values;
  return Object.entries(textValues).some(([key,value])=>value!==(idea[key] || '')) ||
    JSON.stringify(customFields)!==JSON.stringify(ideaFieldsFor(idea));
}

function refreshIdeaDraft(form) {
  if (form.id!=='idea-editor') return;
  const idea=lookup('ideas',form.dataset.id);
  const values=readIdeaForm(form);
  const changed=ideaChanged(idea,values);
  if (changed) ideaDrafts.set(idea.id,values);
  else ideaDrafts.delete(idea.id);
  form.querySelector('#idea-draft-status').textContent=changed ? 'Есть несохранённые изменения' : '';
  form.querySelector('#idea-save').disabled=saving || !changed;
}

async function saveIdea(form,target) {
  if (saving || !form?.reportValidity()) return false;
  const id=form.dataset.id, idea=lookup('ideas',id);
  if (!idea) return false;
  if (target && (ideaStage(idea)==='converted' || !(target==='later' || canMoveTo(target)))) return false;
  const values=readIdeaForm(form);
  if (!values.title) {
    form.elements.title.setCustomValidity('Укажи название идеи.');
    form.elements.title.reportValidity();
    return false;
  }
  const stage=target || idea.stage;
  const moved=stage!==idea.stage;
  if (!moved && !ideaChanged(idea,values)) return true;
  const draft=ideaDrafts.get(id);
  const saved=await persist(state=>{
    const record=state.ideas.find(item=>item.id===id);
    if (moved && stage==='later') record.previousStage=ideaStage(record);
    Object.assign(record,values,{stage});
  },moved?'Идея · '+(stage==='later'?'Отложена':workflow[stage]):'Идея сохранена');
  if (!saved) return false;
  if (ideaDrafts.get(id)===draft) ideaDrafts.delete(id);
  if (moved) {
    viewState.selectedIdea=id;
  }
  render();
  return true;
}

export { customFieldRow, ideaDrafts, openIdeaCreate, readIdeaForm, refreshIdeaDraft, saveIdea, showIdea };

export default {
  id:'ideas', title:'Банк идей', icon:'✧', render:ideasPage,
  records:{
    collection:'ideas', title:'title', route:record=>'ideas/'+record.id,
    fields:{
      title:{label:'Название',map:true},
      description:{label:'Описание',type:'textarea',map:true},
      audience:{label:'Для кого',map:true},
      test:{label:'Эксперимент',type:'textarea',map:true},
      criterion:{label:'Критерий успеха',type:'textarea',map:true},
      outcome:{label:'Результат проверки',type:'textarea',map:true},
    },
    sourceFields(state) {
      const names=new Set(state.ideas.flatMap(idea=>ideaFieldsFor(idea).map(field=>field.name)).filter(Boolean));
      return Object.fromEntries([...names].map(name=>['custom:'+name,{
        label:'Своё поле · '+name,read:record=>ideaFieldsFor(record).find(field=>field.name===name)?.value,
      }]));
    },
    insert(state,record) { state.ideas.push({...record,stage:'new'}); },
    beforeLink:saveIdea,
    canCreateRelated: (idea,rule)=>rule.to!=='projects' || ideaStage(idea)==='ready',
    migrate(record,state) {
      const project=record.project;
      delete record.project;
      if (project && state.projects.some(item=>item.id===project)) return {
        rule:'legacy-idea-project',from:{module:'ideas',id:record.id},to:{module:'projects',id:project},
      };
    },
  },
  afterRender(root) {
    const form=root.querySelector('#idea-editor');
    if (form) lockLinkedFields(form,'ideas',form.dataset.id);
  },
  create:{label:'Идею',action:'idea-create'},
  search:()=>data.ideas.map(idea=>resolvedRecord('ideas',idea))
    .map(idea=>({kind:'idea',id:idea.id,label:idea.title,detail:'Идея',context:ideaSearchText(idea)})),
};
