import { aiRequest } from './agents.js';
import { $, button, dialog, main } from './ui.js';
import { canManageStudio, canWork, requestAccess, studioAccess, workspaceRevision } from './studio-access.js';
import { clearWorkspace, data, revision, saving, syncWorkspace } from './store.js';
import { findModule } from './modules.js';
import { modules } from '../workspace/modules.js';
import { ideaDrafts } from '../modules/ideas.js';
import { moduleSettingsPanel } from './module-settings.js';

const editorKinds={project:'projects',service:'projects',task:'tasks',transaction:'finance'};
const editorForms={'flow-editor':'flows','skill-editor':'skills','document-editor':'documents','idea-editor':'ideas','idea-create':'ideas','model-form':'finance','column-form':'tasks'};
const workModules=form=>form ? (form.dataset.linkModules?.split(' ') ??
  [editorForms[form.id] ?? editorKinds[form.dataset.kind] ?? form.dataset.module].filter(Boolean)) : [];
const editor=form=>Boolean(form && workModules(form).length);
const dirty=form=>Boolean(form?.hasAttribute('data-studio-draft') || form?.id==='idea-editor' && ideaDrafts.has(form.dataset.id));
const disabled=ids=>ids.some(id=>studioAccess.hiddenModules.includes(id));

function routeModules() {
  const [page,,section]=location.hash.slice(1).split('/');
  const primary=findModule(page || $('#nav .nav-btn[aria-current]')?.dataset.route);
  const secondary=page==='project' && section && modules.find(module=>Object.hasOwn(module.projectSections ?? {},section));
  return [primary?.id,secondary?.id].filter(Boolean);
}

const paused=new WeakMap();
function pauseForm(form,blocked) {
  if (!form) return;
  const original=paused.get(form);
  if (!blocked) {
    if (!original) return;
    for (const [control,property,value] of original) control[property]=value;
    paused.delete(form);
    delete form.dataset.studioPaused;
    return;
  }
  if (original) return;
  const controls=[...form.querySelectorAll('input,textarea,select,button')]
    .filter(control=>!control.matches('[data-action="close"],[data-copy-draft]'));
  paused.set(form,controls.map(control=>{
    const property=control.matches('textarea,input:not([type=checkbox],[type=radio],[type=file],[type=color],[type=range])')
      ? 'readOnly' : 'disabled';
    const value=control[property];
    control[property]=true;
    return [control,property,value];
  }));
  form.dataset.studioPaused='';
}

const pausedText='Редактирование приостановлено. Черновик остался в этой вкладке. Можно скопировать его или продолжить после восстановления доступа.';
const conflictText='Данные изменились в другой сессии. Скопируй черновик перед обновлением страницы.';
const copyButton=()=>button('Скопировать черновик','','data-copy-draft','quiet');

export function bindStudioSync(studioId,{render,refreshRail,renderWidgets}) {
  if (!studioId) return;
  const banner=$('#studio-sync-note');
  const channel=typeof BroadcastChannel==='function' ? new BroadcastChannel('studio:'+studioId) : null;
  let checkingFlows=false, disconnected=!navigator.onLine;
  const connectionText='Не удалось обновить студию. Данные могут устареть. Повторим проверку автоматически.';
  let busy=false, again=false, redraw=false, conflict=false;
  const inlineDraft=()=>[...main.querySelectorAll('form')].find(form=>editor(form) && dirty(form));
  const personalDraft=()=>main.querySelector('#personal-profile[data-studio-draft]');
  const openForm=()=>dialog.open && dialog.querySelector('form');
  const activeArrangement='#profile-modules:is([aria-busy="true"],[data-reordering])';
  const holdRender=()=>Boolean(openForm() || inlineDraft() || personalDraft() || saving || $('.overview-settings') || $(activeArrangement) || $('[data-assistant][open], .agent-fields, [data-key-editor]'));

  function notices(blockedPage,blockedDialog) {
    const copy=inlineDraft();
    const message=blockedPage?pausedText:conflict?conflictText:disconnected?connectionText:'';
    banner.toggleAttribute('data-workspace-conflict',conflict);
    banner.hidden=!message;
    if (banner.dataset.message!==message || Boolean(banner.querySelector('button'))!==Boolean(message && copy)) {
      banner.dataset.message=message;
      banner.innerHTML=message?`<span>${message}</span>${copy?copyButton():''}`:'';
    }
    const form=openForm(), existing=dialog.querySelector('.studio-dialog-note');
    if (!form || !editor(form) || !blockedDialog && !conflict) {
      existing?.remove();
      return;
    }
    const note=existing ?? document.createElement('div');
    note.className='studio-dialog-note';
    note.setAttribute('role','status');
    const text=blockedDialog?pausedText:form.hasAttribute('data-task-conflict')
      ? 'Скопируй черновик, закрой карточку и открой задачу заново после обновления доски.'
      : conflictText;
    if (note.dataset.message!==text) {
      note.dataset.message=text;
      note.innerHTML=`<span>${text}</span>${copyButton()}`;
    }
    if (!existing) {
      const body=form.querySelector('.task-modal-body') ?? form;
      body.prepend(note);
      if (body!==form) body.scrollTop=0;
    }
  }

  async function check() {
    if (busy) { again=true; return; }
    if (saving) return;
    busy=true;
    try {
      const previous=studioAccess;
      const changed=await requestAccess();
      if (disconnected && navigator.onLine && holdRender()) disconnected=false;
      const accessLost=!studioAccess.role || studioAccess.archived;
      if (!accessLost && studioAccess.flowDue && !checkingFlows && !document.hidden) {
        checkingFlows=true;
        void aiRequest('flows',{action:'check'}).then(()=>{
          if (main.querySelector('.flow-space') && !main.querySelector('#flow-editor') && !holdRender()) render();
        }).catch(()=>{}).finally(()=>{ checkingFlows=false; });
      }
      const privilegesChanged=previous.role!==studioAccess.role || previous.archived!==studioAccess.archived;
      const visibilityChanged=JSON.stringify(previous.hiddenModules)!==JSON.stringify(studioAccess.hiddenModules);
      if (accessLost) {
        if (data || changed) {
          if (dialog.open && !dialog.querySelector('#studio-create')) { dialog.close(); dialog.replaceChildren(); }
          clearWorkspace();
          ideaDrafts.clear();
          conflict=false;
          notices(false,false);
          render();
        }
        return;
      }

      if (changed) refreshRail();
      if (privilegesChanged && (!canWork() || !canManageStudio()) &&
        (location.hash.startsWith('#profile') || location.hash.startsWith('#module-settings'))) render();
      if ((visibilityChanged || privilegesChanged) && $('.overview-settings')) render();
      if (visibilityChanged || privilegesChanged) {
        $('dialog[data-assistant][open]')?.close();
        $('.task-modal:has([data-assistant]:not([hidden])) [data-task-tab=main]')?.click();
      }
      if (visibilityChanged && dialog.open && !openForm()) dialog.close();
      // Refresh windows onto the new configuration without touching a different form or personal settings.
      if (changed) {
        const settings=$('#profile-modules');
        if (settings && !settings.matches(activeArrangement)) settings.innerHTML=moduleSettingsPanel();
      }
      const inline=inlineDraft();
      const blockedPage=Boolean(inline && (!canWork() || disabled([...routeModules(),...workModules(inline)])));
      const modal=openForm();
      const blockedDialog=editor(modal) && (!canWork() || disabled(workModules(modal)));
      pauseForm(inline,blockedPage);
      if (editor(modal)) pauseForm(modal,blockedDialog);
      notices(blockedPage,blockedDialog);
      redraw ||= visibilityChanged || privilegesChanged;
      if (holdRender()) return;
      const fresh=(!data || conflict || workspaceRevision!==revision) && await syncWorkspace(()=>!holdRender());
      if (fresh) conflict=false;
      if (fresh || disconnected) {
        disconnected=false;
        notices(false,false);
      }
      if ((fresh || redraw) && !holdRender()) {
        redraw=false;
        render();
        if (fresh || visibilityChanged || privilegesChanged) renderWidgets();
      }
    } catch (error) {
      if (error instanceof TypeError || error.name==='TimeoutError' || error.status>=500 || error.network) offline();
    }
    finally {
      busy=false;
      if (again) { again=false; void check(); }
    }
  }

  function offline() {
    disconnected=true;
    notices(paused.has(inlineDraft()),paused.has(openForm()));
  }

  function mark(event) {
    const form=event.target.form;
    if (editor(form)) {
      form.dataset.studioDraft='';
    }
  }
  document.addEventListener('input',mark,true);
  document.addEventListener('change',mark,true);
  document.addEventListener('submit',event=>{
    if (event.target.matches('[data-studio-paused],[data-task-conflict]')) { event.preventDefault(); event.stopImmediatePropagation(); }
  },true);
  document.addEventListener('click',async event=>{
    const copy=event.target.closest('[data-copy-draft]');
    if (!copy) return;
    const form=copy.closest('form') ?? inlineDraft();
    if (!form) return;
    const values=[...form.elements].filter(control=>
      control.name && control.type!=='password' && control.matches('select,textarea,input:not([type=hidden],[type=file])') &&
      (!control.matches('[type=checkbox],[type=radio]') || control.checked))
      .map(control=>[(control.labels?.[0]?.textContent || control.name).trim(),control.value]);
    for (const row of form.querySelectorAll('[data-custom-field]')) {
      values.push([row.querySelector('[data-custom-name]').value,row.querySelector('[data-custom-value]').value]);
    }
    try {
      await navigator.clipboard.writeText(values.filter(([,value])=>value).map(([label,value])=>label+': '+value).join('\n\n'));
      copy.textContent='Черновик скопирован';
    } catch { copy.textContent='Выдели и скопируй текст в полях'; }
  });
  window.addEventListener('beforeunload',event=>{
    const protect=saving || conflict || dialog.querySelector('[data-unconfirmed]') || document.querySelector('[data-studio-paused],#document-editor[data-studio-draft],#skill-editor[data-studio-draft],#flow-editor[data-studio-draft]');
    if (!protect || !(inlineDraft() || dirty(openForm()))) return;
    event.preventDefault();
    event.returnValue='';
  });
  function guardDraft(event) {
    if (saving) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    const form=openForm();
    if (!dirty(form) || (!conflict && !paused.has(form) && !form.hasAttribute('data-unconfirmed'))) return;
    if (window.confirm('Изменения не сохранены. Закрыть карточку и потерять черновик?')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  dialog.addEventListener('cancel',guardDraft);
  dialog.addEventListener('click',event=>{
    if (event.target.closest('[data-action="close"]')) guardDraft(event);
  },true);
  dialog.addEventListener('close',()=>{ if (redraw || conflict) void check(); });
  document.addEventListener('studio-write-rejected',event=>{
    if (event.detail==='workspace_conflict') conflict=true;
    setTimeout(check,0);
  });
  document.addEventListener('studio-committed',()=>{
    conflict=false;
    channel?.postMessage('changed');
  });
  if (channel) channel.onmessage=()=>void check();
  // Returning to a tab often fires both events. Only writes need a queued recheck.
  const refreshIfIdle=()=>{ if (!document.hidden && !busy) void check(); };
  document.addEventListener('visibilitychange',refreshIfIdle);
  window.addEventListener('focus',refreshIfIdle);
  window.addEventListener('offline',offline);
  window.addEventListener('online',()=>void check());
  setInterval(refreshIfIdle,5000);
}

export function confirmDraftNavigation(event) {
  if ($('#personal-profile[data-studio-draft]') && !window.confirm('В профиле есть несохранённые изменения. Покинуть страницу?')) {
    history.replaceState(null,'',event.oldURL);
    return false;
  }
  const modal=dialog.open && dialog.querySelector('form');
  if (editor(modal)) {
    if (dirty(modal) && !window.confirm('В редакторе есть несохранённый текст. Закрыть его и перейти без сохранения?')) {
      history.replaceState(null,'',event.oldURL);
      return false;
    }
    dialog.close();
  }
  const form=$('#studio-sync-note[data-workspace-conflict]') ?
    [...main.querySelectorAll('form')].find(item=>editor(item) && dirty(item)) : main.querySelector('form[data-studio-paused],#model-form[data-studio-draft],#document-editor[data-studio-draft],#skill-editor[data-studio-draft],#flow-editor[data-studio-draft]');
  if (!dirty(form) || window.confirm('Черновик находится в открытом редакторе. Закрыть редактор?')) return true;
  history.replaceState(null,'',event.oldURL);
  return false;
}
