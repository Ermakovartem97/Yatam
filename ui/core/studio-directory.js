import { restoreButton, openBackup } from './backup.js';
import { $, button, dialog, esc } from './ui.js';
import { inviteInbox, loadInvitationInbox } from './invitations.js';
import { studioLinkHash } from './studio-links.js';

export const roleNames={creator:'Создатель',admin:'Администратор',member:'Участник',viewer:'Просмотр'};
export let selectedStudioId='';
let directoryError='';
let studios=[];
let studioSwitcherMarkup='';
const lastStudioKey='studio.last-workspace';

async function requestDirectory(studio) {
  const response=await fetch('/api/studios',{cache:'no-store',...(studio?{
    method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(studio),
  }:{})});
  const result=await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(result.message || 'Не удалось загрузить список студий.');
  return result;
}

export const currentStudio = () => studios.find(studio=>studio.id===selectedStudioId);
export const studioEndpoint = path => `${path}?studio=${encodeURIComponent(selectedStudioId)}`;

function studioUrl(id,hash='') {
  const target=new URL(location.href);
  if (id) target.searchParams.set('studio',id);
  else target.searchParams.delete('studio');
  target.hash=hash;
  return target;
}

export const selectedStudioLink = () => studioUrl(selectedStudioId).href;
export function openStudioDirectory(section='') {
  const hash=section==='join'?'start/join':'start';
  document.querySelector('#studio-switcher').open=false;
  const target=studioUrl('',hash);
  if (target.href===location.href) $('#studio-invite-link')?.focus();
  else location.assign(target);
}

function canLeaveStudio() {
  const draft=$('#idea-save:not(:disabled),#personal-profile[data-studio-draft],#model-form[data-studio-draft]');
  return !draft || window.confirm('Есть несохранённые изменения. Продолжить?');
}

export async function loadStudioDirectory() {
  const url=new URL(location.href);
  const requested=url.searchParams.get('studio');
  try {
    ({studios}=await requestDirectory());
    let remembered;
    try { remembered=localStorage.getItem(lastStudioKey); } catch { /* Optional preference. */ }
    if (location.hash.startsWith('#invite/') || ['#start','#start/join'].includes(location.hash) || document.documentElement.dataset.hosting==='vercel' &&
      !requested && !location.hash && !studios.some(studio=>studio.id===remembered && !studio.archived)) {
      history.replaceState(null,'',studioUrl('',location.hash || 'start'));
      return;
    }
    selectedStudioId=requested ?? studios.find(studio=>studio.id===remembered && !studio.archived)?.id
      ?? studios.find(studio=>!studio.archived)?.id ?? '';
    if (currentStudio()) {
      try { localStorage.setItem(lastStudioKey,selectedStudioId); } catch { /* The URL retains the selection. */ }
      if (!requested) history.replaceState(null,'',studioUrl(selectedStudioId,location.hash));
    }
  } catch (error) { directoryError=error.message; }
}

export function updateDirectoryStudio(access) {
  const entry=currentStudio();
  if (!entry || !access.name) return;
  Object.assign(entry,{name:access.name,role:access.role,archived:access.archived});
  renderStudioSwitcher();
}

function studioOption(entry) {
  return `<button class="studio-switch-item" type="button" data-studio-switch="${esc(entry.id)}"
    ${entry.id===selectedStudioId?'aria-current="true"':''}><span>${esc(entry.name)}</span><small>${entry.archived?'Удалена':roleNames[entry.role]}</small></button>`;
}

export function confirmStudioPurge(studio) {
  if (dialog.open || studio?.role!=='creator' || !studio.archived) return;
  dialog.innerHTML=`<form class="dialog-inner" aria-describedby="studio-purge-description">
    <h2 id="dialog-title">Удалить студию безвозвратно?</h2>
    <p id="studio-purge-description" class="sub">Проекты, задачи, идеи, финансы и доступы будут удалены. Восстановить студию через Yatam будет невозможно.</p>
    <label>Для подтверждения введи «${esc(studio.name)}»<input name="confirmName" required maxlength="80" autocomplete="off" spellcheck="false"></label>
    <p class="dialog-error" role="alert" hidden></p>
    <div class="dialog-actions"><div></div><div class="actions">${button('Отмена','close')}<button class="button danger" type="submit">Удалить безвозвратно</button></div></div>
  </form>`;
  const form=dialog.querySelector('form');
  const input=form.elements.confirmName;
  const submit=form.querySelector('[type=submit]');
  const cancel=form.querySelector('[data-action=close]');
  const message=form.querySelector('[role=alert]');
  form.addEventListener('keydown',event=>{
    if (event.key==='Escape' && submit.disabled) event.preventDefault();
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (submit.disabled) return;
    const confirmName=input.value;
    if (confirmName!==studio.name) {
      message.textContent='Введи точное название студии.';
      message.hidden=false;
      input.focus();
      return;
    }
    message.hidden=true;
    submit.disabled=cancel.disabled=input.readOnly=true;
    try {
      const response=await fetch(`/api/access?studio=${encodeURIComponent(studio.id)}`,{
        method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'purge',confirmName}),
      });
      if (!response.ok) {
        const result=await response.json().catch(()=>({}));
        throw new Error(result.message || 'Не удалось удалить студию.');
      }
    } catch (error) {
      message.textContent=error instanceof TypeError?'Нет связи с Yatam. Попробуй ещё раз.':error.message;
      message.hidden=false;
      submit.disabled=cancel.disabled=input.readOnly=false;
      input.focus();
      return;
    }
    if (selectedStudioId) openStudioDirectory();
    else location.reload();
  });
  dialog.showModal();
  input.focus();
}

export function studioStartScreen() {
  if (directoryError) return `<section class="page-head"><div><h1>Твои студии</h1><p class="sub">${esc(directoryError)}</p></div></section>`;
  const invited=studios.filter(studio=>studio.role!=='creator' && !studio.archived);
  const owned=studios.filter(studio=>studio.role==='creator' && !studio.archived);
  const archived=studios.filter(studio=>studio.role==='creator' && studio.archived);
  const inbox=inviteInbox();
  const hosted=document.documentElement.dataset.hosting==='vercel';
  const guest=document.documentElement.hasAttribute('data-guest-session');
  const hasStudios=owned.length || invited.length || archived.length;
  return `<section class="studio-welcome">
    <header class="studio-welcome-hero">
      <h1>${hasStudios?'Твои студии':'Добро пожаловать в Yatam'}</h1>
      <p>${guest?'Открой свою командную студию или прими ещё одно приглашение.':
        'Создай рабочее пространство для команды или открой студию, в которую тебя пригласили.'}</p>
    </header>
    <div class="studio-welcome-grid${guest?' studio-welcome-guest':''}">
      ${guest?'':`<article class="studio-entry-card">
        <div class="studio-entry-mark" aria-hidden="true">＋</div>
        <h2>Создать свою студию</h2><p class="sub">Начни с названия. Команду и модули можно настроить позже.</p>
        <form id="studio-create-inline" class="studio-entry-form" data-studio-create-form>
          <label>Название студии<input name="name" required maxlength="80" placeholder="Например, Север" autocomplete="off"></label>
          <p class="auth-notice" data-create-error role="alert" hidden></p>
          <button type="submit" class="button primary">Создать студию</button>
        </form></article>`}
      <article class="studio-entry-card">
        <div class="studio-entry-mark studio-entry-mark-link" aria-hidden="true"><i></i><i></i></div>
        <h2>Присоединиться к студии</h2>
        ${hosted?`<p class="sub">Вставь ссылку от команды, чтобы открыть приглашение.</p>
          <form id="studio-join" class="studio-entry-form"><label>Ссылка-приглашение<input id="studio-invite-link" name="invitation" type="url" autocomplete="off" spellcheck="false" maxlength="512" required placeholder="https://…"></label>
          <p class="auth-notice" data-join-error role="alert" hidden></p><button type="submit" class="button">Открыть приглашение</button></form>`:
          '<p class="sub">Попроси создателя студии дать доступ на твой email.</p>'}
        ${hosted?'':button('Проверить приглашения','','data-studio-check','quiet')}
      </article>
    </div>
    ${guest?'':restoreButton()}
    ${inbox?`<section class="studio-welcome-owned"><h2>Новые приглашения</h2><div class="studio-welcome-list">${inbox}</div>
      <p class="auth-notice" data-invite-feedback role="status" hidden></p></section>`:''}
    ${owned.length?`<section class="studio-welcome-owned"><h2>Мои студии</h2><div class="studio-welcome-list">${owned.map(studioOption).join('')}</div></section>`:''}
    ${invited.length?`<section class="studio-welcome-owned"><h2>Студии команды</h2><div class="studio-welcome-list">${invited.map(studioOption).join('')}</div></section>`:''}
    ${archived.length?`<section class="studio-welcome-owned"><h2>Удалённые студии</h2><div class="studio-welcome-list">${archived.map(studio=>`<div class="studio-archive-row">
      ${studioOption(studio)}<button type="button" class="button quiet danger" data-studio-purge="${esc(studio.id)}" aria-label="Удалить безвозвратно: ${esc(studio.name)}">Удалить безвозвратно</button></div>`).join('')}</div></section>`:''}
  </section>`;
}

function renderStudioSwitcher() {
  const picker=$('#studio-switcher');
  const active=currentStudio();
  const activeName=active?.archived?'':active?.name;
  picker.querySelector('.studio-switcher-name').textContent=activeName || 'Выбрать студию';
  picker.querySelector('summary').setAttribute('aria-label',activeName ? 'Сменить студию · '+activeName : 'Сменить студию');
  const available=studios.filter(studio=>!studio.archived);
  const groups=[['Мои студии',available.filter(studio=>studio.role==='creator')],
    ['По приглашению',available.filter(studio=>studio.role!=='creator')]];
  const inbox=inviteInbox();
  const markup=groups.map(([label,entries])=>entries.length ? `<section>
    <h2>${label}</h2>${entries.map(studioOption).join('')}</section>`:'').join('') +
    (inbox?`<section><h2>Новые приглашения</h2>${inbox}<p class="meta" data-invite-feedback role="status" hidden></p></section>`:'');
  if (markup!==studioSwitcherMarkup) {
    picker.querySelector('.studio-switcher-list').innerHTML=markup;
    studioSwitcherMarkup=markup;
  }
}

export function bindStudioDirectory() {
  document.addEventListener('click',event=>{
    if (event.target.closest('[data-import-studio]') && canLeaveStudio()) openBackup();
  });
  const picker=$('#studio-switcher');
  renderStudioSwitcher();
  picker.addEventListener('toggle',async()=>{
    if (!picker.open) return;
    try {
      const [directory]=await Promise.all([requestDirectory(),loadInvitationInbox()]);
      studios=directory.studios;
      renderStudioSwitcher();
    }
    catch { /* Keep the studios already loaded. */ }
  });
  picker.addEventListener('keydown',event=>{
    if (event.key!=='Escape' || !picker.open) return;
    picker.open=false;
    picker.querySelector('summary').focus();
  });
  document.addEventListener('click',event=>{
    const directory=event.target.closest('[data-studio-directory]');
    if (directory) {
      if (canLeaveStudio()) openStudioDirectory(directory.dataset.studioDirectory);
      return;
    }
    if (event.target.closest('[data-studio-check]')) { location.reload(); return; }
    const purge=event.target.closest('[data-studio-purge]');
    if (purge) {
      confirmStudioPurge(studios.find(studio=>studio.id===purge.dataset.studioPurge));
      return;
    }
    const change=event.target.closest('[data-studio-switch]');
    if (change) {
      const id=change.dataset.studioSwitch;
      if (id===selectedStudioId) picker.open=false;
      else if (canLeaveStudio()) location.assign(studioUrl(id));
      return;
    }
    if (!picker.contains(event.target)) picker.open=false;
    if (!event.target.closest('[data-studio-create]') || dialog.open || !canLeaveStudio()) return;
    picker.open=false;
    picker.querySelector('summary').focus();
    dialog.innerHTML=`<form id="studio-create" class="dialog-inner" data-studio-create-form>
      <h2 id="dialog-title">Новая студия</h2><label>Название<input name="name" required maxlength="80" placeholder="Например, Север" autocomplete="off"></label>
      <p class="dialog-error" data-create-error role="alert" hidden></p><div class="dialog-actions"><div></div><div class="actions">${button('Отмена','close')}<button class="button primary" type="submit">Создать студию</button></div></div></form>`;
    dialog.showModal();
    dialog.querySelector('[name="name"]').focus();
  });
  document.addEventListener('submit',event=>{
    const form=event.target;
    if (form.matches('[data-sign-out]')) {
      if (!canLeaveStudio()) event.preventDefault();
      return;
    }
    if (form.id!=='studio-join') return;
    event.preventDefault();
    const value=form.elements.invitation.value.trim();
    const link=studioLinkHash(URL.parse(value,location.origin)?.hash);
    if (link?.type==='invite') location.assign(studioUrl('','invite/'+link.token));
    else {
      const error=form.querySelector('[data-join-error]');
      error.hidden=false;
      error.textContent='Вставь полную пригласительную ссылку.';
    }
  });
  document.addEventListener('submit',async event=>{
    const form=event.target;
    if (!form.matches('[data-studio-create-form]')) return;
    event.preventDefault();
    const submit=form.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    const errorField=form.querySelector('[data-create-error]');
    const name=form.elements.name;
    if (!name.value.trim()) {
      errorField.textContent='Укажи название студии.';
      errorField.hidden=false;
      name.focus();
      return;
    }
    errorField.hidden=true;
    submit.disabled=true;
    const label=submit.textContent;
    submit.textContent='Создаю студию…';
    form.dataset.id ||= crypto.randomUUID();
    try {
      const {studio}=await requestDirectory({id:form.dataset.id,name:form.elements.name.value});
      location.assign(studioUrl(studio.id));
    } catch (error) {
      errorField.textContent=error instanceof TypeError?'Нет связи. Проверь интернет и повтори создание. Название сохранено.':error.message;
      errorField.hidden=false;
      submit.disabled=false;
      if (form.isConnected) name.focus();
      submit.textContent=label;
    }
  });
}
