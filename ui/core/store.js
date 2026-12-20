import { singleRecordChange } from './record-change.js';
import { upload, requestError } from './transfer.js';
import { singleTaskChange } from './task-change.js';
import { $, dialog, status } from './ui.js';
import { canWork, studioAccess } from './studio-access.js';
import { studioEndpoint } from './studio-directory.js';
import { changedWorkspaceModules } from './workspace-scope.js';

let data;

let revision = 0;
let storedData, makeSeed, prepareData;

let saving = false;

let toastTimer;

const lookup = (key,id) => data[key].find(item => item.id === id);

function showToast(message) {
  clearTimeout(toastTimer);
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(()=>toast.hidden=true,5500);
}

function report(error) {
  const message = error?.message || 'Не удалось сохранить изменение.';
  const alert = dialog.open && dialog.querySelector('.dialog-error');
  if (alert) {
    alert.hidden = false;
    alert.textContent = message;
  } else showToast(message);
}

async function request(method,body,view='') {
  const endpoint=studioEndpoint('/api/workspace')+view;
  const read=async url=>{
    const response=await (method==='PUT'?upload(url,JSON.stringify(body)):fetch(url,{cache:'no-store',signal:AbortSignal.timeout(30000)}))
      .catch(error=>{
        if (error instanceof TypeError || error.name==='TimeoutError')
          throw Object.assign(Error('Нет ответа от студии. Проверь соединение и повтори попытку.'),{network:true});
        throw error;
      });
    const result=await response.json().catch(()=>null);
    if (!response.ok) throw requestError(response,result);
    if (!Number.isSafeInteger(result?.revision)) throw Object.assign(Error('Не удалось подтвердить состояние студии.'),{network:true});
    return result;
  };
  if (method==='PUT') return read(endpoint);
  for (let attempt=0;attempt<3;attempt++) {
    const base=await read(endpoint+'&view=page&compact=1'+(data?'&since='+revision:''));
    if (!base.paged) return base;
    const tasks=[];
    try {
      let page;
      do {
        page=await read(endpoint+'&view=page&revision='+base.revision+'&offset='+tasks.length);
        if (page.revision!==base.revision || !Array.isArray(page.tasks) || page.more && !page.tasks.length)
          throw Error('Не удалось проверить страницу задач.');
        tasks.push(...page.tasks);
      } while (page.more);
      base.data.tasks=tasks;
      return base;
    } catch (error) {
      if (error.code!=='page_changed') throw error;
    }
  }
  throw Error('Доска меняется. Повтори загрузку.');
}

function compareTask(original,draft,current) {
  const message=dialog.querySelector('.dialog-error');
  if (!message || !draft || draft.id!==current.id) return;
  const names={title:'Название',description:'Описание',owner:'Исполнитель',stage:'Статус',due:'Срок',
    priority:'Приоритет',type:'Тип',tags:'Метки',subtasks:'Шаги',project:'Проект',assigneeId:'Участник'};
  const show=(key,value)=>{
    if (key==='subtasks' && Array.isArray(value)) return value.map(t=>(t.done?'✓ ':'○ ')+t.title).join('\n');
    if (key==='project') return data.projects.find(p=>p.id===value)?.name || 'Без проекта';
    if (key==='stage') return data.taskColumns?.find(c=>c.id===value)?.title ||
      ({todo:'К выполнению',doing:'В работе',done:'Готово'})[value] || value;
    if (value==null || value==='') return '—';
    return typeof value==='string'?value:JSON.stringify(value);
  };
  const table=document.createElement('table');
  table.className='task-comparison';
  function row(values) {
    const line=table.insertRow();
    for (const text of values) line.insertCell().textContent=text;
  }
  row(['Поле','Было','Твой черновик','В студии']);
  for (const key of new Set([...Object.keys(current),...Object.keys(draft)])) {
    if (JSON.stringify(current[key])===JSON.stringify(draft[key])) continue;
    if (key==='assigneeId' && current.owner!==draft.owner) continue;
    row([names[key] || key,...[original,draft,current].map(t=>show(key,t?.[key]))]);
  }
  if (table.rows.length>1) message.append(table);
  message.scrollIntoView({block:'nearest'});
}

// A failed response can follow a committed write. Only confirm a matching server snapshot.
async function confirmWrite(error,task,record,payload) {
  if (error.status && error.status<500 && error.code!=='workspace_conflict') throw error;
  const snapshot=await request('GET').catch(()=>null);
  const latest=snapshot?.data;
  if (!latest || snapshot.revision<=revision) throw error;
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  if (task && ['create','update'].includes(task.action)) {
    const saved=latest.tasks.find(t=>t.id===task.task.id);
    // Concurrent creates can receive different ticket numbers.
    if (saved && same(saved,task.action==='create'?{...task.task,number:saved.number}:task.task)) return snapshot;
  } else if (record && record.action!=='delete') {
    const saved=record.kind==='models'?latest.models[record.id]:latest[record.kind].find(r=>r.id===record.id);
    if (same(saved,record.value)) return snapshot;
  } else if (same(latest,payload)) return snapshot;
  throw error;
}

async function persist(change, message='Изменения сохранены', required=[],moveId=null,review=null) {
  if (!canWork()) { report(new Error('У тебя доступ только на просмотр.')); return false; }
  if (saving || !data) return false;
  const updated = structuredClone(data);
  change(updated);
  const scope=[...new Set([...required,...changedWorkspaceModules(data,updated)])];
  // Keep the stored representation of fields touched only by client-side preparation.
  const payload=storedData ? {...updated} : updated;
  if (storedData) for (const key of Object.keys(payload)) {
    if (JSON.stringify(data[key])!==JSON.stringify(payload[key])) continue;
    if (Object.hasOwn(storedData,key)) payload[key]=storedData[key];
    else delete payload[key];
  }
  saving = true;
  const editor=dialog.open && dialog.querySelector('form:not([inert])');
  if (editor) editor.inert=true;
  status.textContent = 'Сохранение…';
  const submitters=[...document.querySelectorAll('button[type="submit"]:not(:disabled)')];
  submitters.forEach(button=>button.disabled=true);
  try {
    const task=singleTaskChange(storedData ?? (!data.demo?data:null),payload,scope,moveId);
    const keepTasks=storedData && payload.tasks===storedData.tasks;
    const record=singleRecordChange(storedData,payload,scope);
    const full=()=>request('PUT',{revision,scope,keepTasks:Boolean(keepTasks),data:keepTasks?{...payload,tasks:undefined}:payload});
    let result;
    if (review && !task) throw Error('Сохрани остальные изменения отдельно и повторно проверь план.');
    const write=()=>{
      if (task) return request('PUT',{revision,...task,review},'&view=task');
      if (!record) return full();
      return request('PUT',{revision,...record},'&view=record').catch(error=>{
        if (error.code!=='document_required') throw error;
        return full();
      });
    };
    try { result=await write(); }
    catch (error) {
      if (review) throw error;
      result=await confirmWrite(error,task,record,payload);
    }
    if (!studioAccess.role || studioAccess.archived) return false;
    revision = result.revision;
    storedData=result.data ?? structuredClone(payload);
    data=result.data?structuredClone(storedData):updated;
    if (result.data) prepareData(data);
    status.textContent = 'Сохранено';
    if (message) showToast(message);
    document.dispatchEvent(new Event('studio-committed'));
    return true;
  } catch (error) {
    status.textContent = 'Ошибка сохранения';
    if (editor && (error.network || error.status>=500 || !error.status)) editor.dataset.unconfirmed='';
    report(error);
    if (error.current) {
      const match=t=>t.id===error.current.id;
      if (error.code==='workspace_conflict' && editor?.dataset.kind==='task' && editor.dataset.id===error.current.id)
        editor.dataset.taskConflict='';
      compareTask(data.tasks.find(match),payload.tasks.find(match),error.current);
    }
    if (error.status===403 || error.status===409 || error.status===410) {
      document.dispatchEvent(new CustomEvent('studio-write-rejected',{detail:error.code}));
    }
    return false;
  } finally {
    saving = false;
    if (editor) editor.inert=false;
    submitters.forEach(button=>button.disabled=button.matches('[data-task-conflict] .task-modal-footer button[type="submit"]'));
  }
}

function upsert(state,key,item) {
  const index = state[key].findIndex(x=>x.id===item.id);
  if (index < 0) state[key].push(item);
  else state[key][index] = item;
}

export function configureWorkspace(seed,prepare) {
  makeSeed=seed;
  prepareData=prepare;
}

export async function syncWorkspace(canApply=()=>true,accessReady) {
  if (saving) return;
  const started=revision;
  const workspace=await request('GET');
  if (accessReady) await accessReady;
  if (workspace.unchanged || saving || revision!==started || !canApply()) return false;
  revision=workspace.revision;
  storedData=workspace.data;
  data=storedData ? structuredClone(storedData) : makeSeed();
  prepareData(data);
  status.textContent=data.demo ? 'Демоданные' : '';
  return true;
}

export function clearWorkspace() {
  data=undefined;
  storedData=undefined;
  revision=0;
  status.textContent='';
}

export { revision, data, lookup, persist, report, saving, upsert };
