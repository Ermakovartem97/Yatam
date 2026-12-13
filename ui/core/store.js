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

async function request(method, body,view='') {
  const endpoint=studioEndpoint('/api/workspace')+view+(method==='GET' && data?'&since='+revision:'');
  const response = await fetch(endpoint,{
    method, cache:'no-store',
    ...(body ? {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {}),
  }).catch(()=>{ throw new Error('Нет связи со студией. Проверь подключение и повтори сохранение.'); });
  const result = await response.json().catch(()=>null);
  if (!result || (response.ok && (!Number.isSafeInteger(result.revision) ||
    (method==='GET' && !result.unchanged && !Object.hasOwn(result,'data'))))) {
    throw new Error('Не удалось подтвердить состояние студии. Обнови страницу и проверь данные.');
  }
  if (!response.ok) throw Object.assign(new Error(result.message || 'Не удалось связаться с хранилищем.'),{
    code:result.code, status:response.status,
  });
  return result;
}

async function persist(change, message='Изменения сохранены', required=[],moveId=null) {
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
  status.textContent = 'Сохранение…';
  const submitters=[...document.querySelectorAll('button[type="submit"]:not(:disabled)')];
  submitters.forEach(button=>button.disabled=true);
  try {
    const task=singleTaskChange(storedData ?? (!data.demo?data:null),payload,scope,moveId);
    const result=task ? await request('PUT',{revision,...task},'&view=task')
      : await request('PUT',{revision,data:payload,scope});
    if (!studioAccess.role || studioAccess.archived) return false;
    revision = result.revision;
    storedData=result.data ?? structuredClone(payload);
    data=result.data?structuredClone(storedData):updated;
    if (result.data) prepareData(data);
    status.textContent = 'Сохранено';
    showToast(message);
    document.dispatchEvent(new Event('studio-committed'));
    return true;
  } catch (error) {
    status.textContent = 'Ошибка сохранения';
    report(error);
    if (error.status===403 || error.status===409 || error.status===410) {
      document.dispatchEvent(new CustomEvent('studio-write-rejected',{detail:error.code}));
    }
    return false;
  } finally {
    saving = false;
    submitters.forEach(button=>button.disabled=false);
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

export async function syncWorkspace(canApply=()=>true) {
  if (saving) return;
  const started=revision;
  const workspace=await request('GET');
  if (workspace.unchanged || saving || revision!==started || !canApply()) return false;
  revision=workspace.revision;
  storedData=workspace.data;
  data=storedData ? structuredClone(storedData) : makeSeed();
  prepareData(data);
  status.textContent=data.demo ? 'Демоданные' : 'Общее пространство';
  return true;
}

export function clearWorkspace() {
  data=undefined;
  storedData=undefined;
  revision=0;
  status.textContent='';
}

export { data, lookup, persist, report, saving, upsert };
