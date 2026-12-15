import { button, dialog, esc, field, heading, options, uid } from './ui.js';
import { data, persist, report } from './store.js';
import { canManageStudio, canWork } from './studio-access.js';
import { navigate, render } from './navigation.js';
import { availableLinkRules, formRecordValues, freezeLinkedValues, linkModules, linksRules, mappedValues, recordFields, recordModule,
  relatedRecords, resolvedRecord, storedRecord } from './relations.js';
import { validRelationData } from './relation-data.js';

const moduleTitle = id => recordModule(id)?.title ?? id;
const labels = fields => Object.fromEntries(Object.entries(fields).map(([id,field])=>[id,field.label]));
const inputsFor = module => Object.fromEntries(Object.entries(recordFields(module)).filter(([,field])=>field.map));

export function recordLinksPanel(module,id) {
  const records=relatedRecords(module,id);
  const actions=canWork() ? availableLinkRules(module,id) : [];
  if (!records.length && !actions.length) return '';
  return `<section class="record-links" aria-label="Связи записи"><h3>Связи</h3><div class="record-link-items">
    ${records.map(({endpoint,peer,record,available})=>{
      if (!record || !available) return `<span class="record-link-muted">${esc(moduleTitle(endpoint.module))} · запись недоступна</span>`;
      const title=record[peer.records.title] || peer.title;
      return button(peer.title+' · '+title,'',`data-record-open="${esc(peer.id)}" data-record-id="${esc(record.id)}"`,'quiet');
    }).join('')}
    ${actions.map(rule=>button(rule.name,'',`data-record-create="${esc(rule.id)}" data-record-id="${esc(id)}"`,'quiet')).join('')}</div></section>`;
}

export function moduleLinksPage(module) {
  const active=new Set(linkModules().map(item=>item.id));
  const canAdd=active.has(module.id) && linkModules().some(item=>item.id!==module.id && item.records.insert);
  const back=button('Все модули','','data-route="profile/modules"','quiet');
  const open=active.has(module.id) ? button('Открыть модуль','',`data-route="${esc(module.id)}"`,'quiet') : '';
  const groups=[['from','Из этого модуля','to'],['to','В этот модуль','from']];
  return heading('Связи · '+module.title,'',back+open) +
    `<div class="card module-links-settings">${groups.map(([side,title,peer])=>{
      const rules=linksRules().filter(rule=>rule[side]===module.id);
      return `<section class="link-settings">
        <div class="studio-team-heading"><h2>${title}</h2>${side==='from' && canAdd ?
          button('Добавить связь','',`data-link-edit="" data-link-source="${esc(module.id)}"`,'primary') : ''}</div>
        <div class="link-rule-list">${rules.map(rule=>{
          const enabled=active.has(rule.from) && active.has(rule.to);
          return `<div class="link-rule"><div><strong>${esc(rule.name)}</strong><small>${esc(moduleTitle(rule[peer]))}</small></div>
            <span class="link-rule-state">${enabled ? `Полей: ${rule.fields.length}` : 'Модуль выключен'}</span>
            ${button('Изменить','',`data-link-edit="${esc(rule.id)}"`,'quiet')}</div>`;
        }).join('') || '<p class="meta">Связей пока нет.</p>'}</div></section>`;
    }).join('')}</div>`;
}

function mappingRow(from,to,pair={}) {
  if (pair.from && !Object.hasOwn(from,pair.from)) from={...from,[pair.from]:'Недоступное поле · '+pair.from};
  if (pair.to && !Object.hasOwn(to,pair.to)) to={...to,[pair.to]:'Недоступное поле · '+pair.to};
  return `<div class="link-field-row">
    <label>Из поля<select data-link-from-field required>${options(from,pair.from,'Выбрать поле')}</select></label>
    <label>В поле<select data-link-to-field required>${options(to,pair.to,'Выбрать поле')}</select></label>
    <label>Значение<select data-link-mode>${options({copy:'Копировать',live:'Подтягивать'},pair.mode||'copy')}</select></label>
    <button type="button" class="button quiet" data-link-remove-row aria-label="Удалить сопоставление">×</button></div>`;
}

function linkEditors(form) {
  const source=recordModule(form.elements.from.value);
  const target=recordModule(form.elements.to.value);
  if (!source || !target || source===target) return;
  return [labels(recordFields(source,data,true)),labels(inputsFor(target))];
}

function updateLinkFields(form,pairs=[]) {
  const editors=linkEditors(form);
  const guide=form.querySelector('.link-mappings');
  guide.hidden=!editors;
  guide.querySelector('.link-field-rows').innerHTML=editors ? pairs.map(pair=>mappingRow(...editors,pair)).join('') : '';
  guide.querySelectorAll('.link-field-row').forEach(updateMappingMode);
}

function updateMappingMode(row) {
  const target=recordModule(row.closest('form').elements.to.value);
  const field=row.querySelector('[data-link-to-field]').value;
  const mode=row.querySelector('[data-link-mode]');
  const live=mode.querySelector('option[value="live"]');
  live.disabled=Boolean(target && inputsFor(target)[field]?.required);
  if (live.disabled && mode.value==='live') mode.value='copy';
}

function openRule(id,source) {
  const rule=linksRules().find(item=>item.id===id);
  const modules=linkModules();
  const from=Object.fromEntries(modules.map(module=>[module.id,module.title]));
  const to=Object.fromEntries(modules.filter(module=>module.records.insert).map(module=>[module.id,module.title]));
  if (rule) {
    from[rule.from]=moduleTitle(rule.from);
    to[rule.to]=moduleTitle(rule.to);
  }
  dialog.innerHTML=`<form id="link-rule-form" class="dialog-inner relation-dialog" data-rule="${esc(id)}">
    <h2 id="dialog-title">${rule?'Изменить связь':'Новая связь'}</h2>
    <label>Название действия<input name="name" maxlength="70" required placeholder="Например, создать проект" value="${esc(rule?.name)}"></label>
    <div class="link-module-pair"><label>Из модуля<select name="from" required disabled>${options(from,rule?.from ?? source,'Выбрать модуль')}</select></label>
      <label>В модуль<select name="to" required ${rule?'disabled':''}>${options(Object.fromEntries(Object.entries(to)
        .filter(([id])=>id!==(rule?.from ?? source))),rule?.to,'Выбрать модуль')}</select></label></div>
    <section class="link-mappings" hidden><div class="studio-team-heading"><h3>Сопоставление полей</h3>${button('Добавить поле','','data-link-add-row','quiet')}</div>
      <div class="link-field-rows"></div><p class="meta">«Копировать» заполняет поле при создании. «Подтягивать» показывает текущее значение исходной записи. Название можно скопировать и затем редактировать.</p></section>
    <p class="dialog-error" role="alert" hidden></p>
    <div class="dialog-actions"><div>${rule?button('Удалить правило','','data-link-delete','danger'):''}</div>
      <div class="actions">${button('Отмена','close')}<button class="button primary" type="submit">Сохранить связь</button></div></div></form>`;
  updateLinkFields(dialog.querySelector('form'),rule?.fields);
  dialog.showModal();
}

function openRecord(module,record) {
  if (dialog.open) dialog.close();
  if (module.records.open) module.records.open(record);
  else navigate(module.records.route?.(record) ?? module.id);
}

function openLinkedRecord(rule,source,record) {
  const target=recordModule(rule.to);
  const fields=recordFields(target);
  const values=mappedValues(source,resolvedRecord(source.id,record),target,rule);
  const live=new Set(rule.fields.filter(pair=>pair.mode==='live' && !fields[pair.to]?.required).map(pair=>pair.to));
  if (dialog.open) dialog.close();
  dialog.innerHTML=`<form id="linked-record-form" class="dialog-inner relation-dialog" data-rule="${esc(rule.id)}" data-source="${esc(record.id)}" data-link-modules="${esc(rule.from+' '+rule.to)}">
    <h2 id="dialog-title">${esc(rule.name)}</h2>
    <p class="meta">${esc(source.title)} · ${esc(resolvedRecord(source.id,record)[source.records.title])}</p>
    <div class="form-grid">${Object.entries(fields).map(([key,config])=>live.has(key) && Object.hasOwn(values,key)
      ? `<label class="full">${esc(config.label)} <small class="meta">Из связанной записи</small><textarea rows="2" readonly>${esc(values[key])}</textarea></label>`
      : field(esc(config.label),esc(key),values[key] ?? config.default ?? '',{...config,
        choices:typeof config.choices==='function' ? config.choices(data) : config.choices,wide:config.wide ?? config.type==='textarea'})).join('')}</div>
    <p class="dialog-error" role="alert" hidden></p>
    <div class="dialog-actions"><div></div><div class="actions">${button('Отмена','close')}<button class="button primary" type="submit">Создать</button></div></div></form>`;
  dialog.showModal();
  dialog.querySelector('input:not([readonly])')?.focus();
}

async function saveRule(form,remove) {
  const id=form.dataset.rule || uid();
  const rules=linksRules().filter(rule=>rule.id!==id);
  if (!remove) {
    const from=form.elements.from.value,to=form.elements.to.value;
    const fields=[...form.querySelectorAll('.link-field-row')].map(row=>({
      from:row.querySelector('[data-link-from-field]').value,
      to:row.querySelector('[data-link-to-field]').value,
      mode:row.querySelector('[data-link-mode]').value,
    }));
    rules.push({id,from,to,name:form.elements.name.value.trim(),fields});
    if (!validRelationData({linkRules:rules})) {
      report(new Error('Выбери разные модули, заполни название и используй каждое целевое поле один раз.')); return;
    }
  }
  if (await persist(state=>{
    freezeLinkedValues(state,link=>link.rule===id);
    state.linkRules=rules;
  },remove?'Правило удалено':'Связь настроена')) {
    dialog.close();
    render();
  }
}

export function bindRecordLinks() {
  document.addEventListener('click',async event=>{
    const control=event.target.closest('button');
    if (!control || !data) return;
    const {linkEdit,linkAddRow,linkRemoveRow,linkDelete,recordOpen,recordCreate,recordId}=control.dataset;
    if (linkEdit!==undefined && canManageStudio() && canWork()) openRule(linkEdit,control.dataset.linkSource);
    if (linkAddRow!==undefined) {
      const editors=linkEditors(control.form);
      if (editors) {
        const rows=control.form.querySelector('.link-field-rows');
        rows.insertAdjacentHTML('beforeend',mappingRow(...editors));
        rows.lastElementChild.querySelector('select').focus();
      }
    }
    if (linkRemoveRow!==undefined) control.closest('.link-field-row').remove();
    if (linkDelete!==undefined && canManageStudio()) await saveRule(control.form,true);
    if (recordOpen) {
      const module=linkModules().find(item=>item.id===recordOpen);
      const record=module && storedRecord(module.id,recordId);
      if (record) openRecord(module,record);
    }
    if (!recordCreate || !canWork()) return;
    const rule=linksRules().find(item=>item.id===recordCreate);
    if (!rule || !availableLinkRules(rule.from,recordId).includes(rule)) return;
    const source=recordModule(rule.from);
    if (!source.records.beforeLink || await source.records.beforeLink(control.form)) {
      openLinkedRecord(rule,source,storedRecord(rule.from,recordId));
    }
  });

  dialog.addEventListener('change',event=>{
    const control=event.target;
    if (control.form?.id!=='link-rule-form') return;
    if (['from','to'].includes(control.name)) updateLinkFields(control.form);
    if (control.matches('[data-link-to-field]')) updateMappingMode(control.closest('.link-field-row'));
  });
  dialog.addEventListener('submit',async event=>{
    const form=event.target;
    if (form.id==='link-rule-form') {
      event.preventDefault();
      if (canManageStudio() && canWork()) await saveRule(form,false);
    }
    if (form.id!=='linked-record-form') return;
    event.preventDefault();
    if (!canWork()) return;
    const {rule:ruleId,source:id}=form.dataset;
    const rule=linksRules().find(item=>item.id===ruleId);
    if (!rule || !availableLinkRules(rule.from,id).includes(rule)) {
      report(new Error('Связь изменилась. Открой действие заново.')); return;
    }
    const source=recordModule(rule.from), target=recordModule(rule.to);
    const record=resolvedRecord(source.id,storedRecord(source.id,id));
    const values={...mappedValues(source,record,target,rule),...formRecordValues(form),id:uid()};
    if (!values[target.records.title]?.trim()) { report(new Error('Укажи название записи.')); return; }
    const error=target.records.validate?.(values);
    if (error) { report(new Error(error)); return; }
    const link={rule:rule.id,from:{module:source.id,id},to:{module:target.id,id:values.id}};
    if (await persist(state=>{
      target.records.insert(state,values);
      (state.recordLinks ??= []).push(link);
    },'Связанная запись создана')) {
      if (target.records.open) render();
      openRecord(target,values);
    }
  });
}
