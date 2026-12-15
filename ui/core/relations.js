import { modules } from '../workspace/modules.js';
import { enabledModules } from './modules.js';
import { defaultLinkRules } from './relation-data.js';
import { data } from './store.js';

const linksRules = (state=data) => state?.linkRules ?? defaultLinkRules;
const recordModule = id => modules.find(module=>module.id===id && module.records);
export const linkModules = () => enabledModules().filter(module=>module.records);
const sameRecord = (record,module,id) => record.module===module && record.id===id;
const recordsIn = (module,state) => module.records.list?.(state) ?? state[module.records.collection] ?? [];
export function storedRecord(module,id,state=data) {
  const definition=recordModule(module);
  return definition && recordsIn(definition,state).find(record=>record.id===id);
}

function recordFields(module,state=data,source=false) {
  const {fields,title,sourceFields}=module.records;
  return {...fields,...(source ? sourceFields?.(state) : {}),...(source || !title ? {} : {
    [title]:{...fields[title],required:true},
  })};
}

export function prepareRecordLinks(state) {
  for (const module of modules) {
    if (!module.records?.migrate) continue;
    for (const record of recordsIn(module,state)) {
      const link=module.records.migrate(record,state);
      if (link && !state.recordLinks?.some(existing=>existing.rule===link.rule &&
        sameRecord(existing.from,link.from.module,link.from.id) && sameRecord(existing.to,link.to.module,link.to.id))) {
        (state.recordLinks ??= []).push(link);
      }
    }
  }
}

export function pruneRecordLinks(state) {
  if (state.recordLinks) state.recordLinks=state.recordLinks.filter(({from,to})=>
    storedRecord(from.module,from.id,state) && storedRecord(to.module,to.id,state));
}

function relatedRecords(module,id,state=data) {
  return (state?.recordLinks ?? []).filter(({from,to})=>sameRecord(from,module,id) || sameRecord(to,module,id))
    .map(link=>{
      const outgoing=sameRecord(link.from,module,id);
      const endpoint=outgoing ? link.to : link.from;
      const peer=recordModule(endpoint.module);
      return {link,outgoing,peer,record:storedRecord(endpoint.module,endpoint.id,state)};
    });
}

function readField(module,record,key,state) {
  const fields=recordFields(module,state,true);
  const field=Object.hasOwn(fields,key) && fields[key];
  return field ? field.read ? field.read(record) : record[key] : undefined;
}

function mappedValues(source,record,target,rule,state=data) {
  const values={};
  const targets=recordFields(target,state);
  for (const pair of rule.fields) {
    if (!Object.hasOwn(targets,pair.to) || !targets[pair.to].map) continue;
    const raw=readField(source,record,pair.from,state);
    if (typeof raw!=='string') continue;
    values[pair.to]=raw.slice(0,targets[pair.to].type==='textarea'?1000:180);
  }
  return values;
}

function liveRecordFields(module,id,state=data,trail=new Set()) {
  const values={};
  const target=recordModule(module);
  const key=JSON.stringify([module,id]);
  if (!target || trail.has(key)) return values;
  const nextTrail=new Set([...trail,key]);
  for (const {link,outgoing,peer,record} of relatedRecords(module,id,state)) {
    if (outgoing || !peer || !record) continue;
    const rule=linksRules(state).find(item=>item.id===link.rule && item.from===peer.id && item.to===module);
    if (!rule) continue;
    const source={...record,...liveRecordFields(peer.id,record.id,state,nextTrail)};
    const fields=mappedValues(peer,source,target,rule,state);
    const config=recordFields(target,state);
    for (const pair of rule.fields) {
      if (pair.mode==='live' && Object.hasOwn(fields,pair.to) && !config[pair.to].required) values[pair.to]=fields[pair.to];
    }
  }
  return values;
}

export const resolvedRecord = (module,record,state=data) =>
  record?.id ? {...record,...liveRecordFields(module,record.id,state)} : record;

export function freezeLinkedValues(state,affected) {
  const snapshots=(state.recordLinks ?? []).filter(affected).map(({to})=>[
    storedRecord(to.module,to.id,state),liveRecordFields(to.module,to.id,state),
  ]);
  for (const [record,values] of snapshots) if (record) Object.assign(record,values);
}

export function lockLinkedFields(form,module,id) {
  const values=liveRecordFields(module,id);
  for (const [key,value] of Object.entries(values)) {
    const control=form.elements.namedItem(key);
    if (!control) continue;
    control.value=value;
    control.readOnly=true;
    control.dataset.liveField='';
    control.title='Это поле заполняется автоматически';
  }
}

export function formRecordValues(form) {
  const entries=[...new FormData(form)].filter(([name])=>!form.elements.namedItem(name)?.hasAttribute('data-live-field'));
  return Object.fromEntries(entries.map(([name,value])=>[name,value.trim()]));
}
