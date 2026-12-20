import { agentsPanel, bindAgents } from './agents.js';
import { button, esc, options } from './ui.js';
import { confirmStudioPurge, openStudioDirectory, roleNames, selectedStudioLink, studioEndpoint, updateDirectoryStudio } from './studio-directory.js';
import { teamInvitationsPanel } from './invitations.js';

export { roleNames };
const assignable={admin:roleNames.admin,member:roleNames.member,viewer:roleNames.viewer};
export let studioAccess={role:null,archived:false,hiddenModules:[],moduleOrder:[],members:[]};
export const canManageStudio = () => ['creator','admin'].includes(studioAccess.role);
export const canWork = () => Boolean(studioAccess.role && studioAccess.role!=='viewer' && !studioAccess.archived);
export let workspaceRevision;
let accessRequest=0;
let accessWrites=0;

export async function requestAccess(change) {
  if (!change && accessWrites) return false;
  const sequence=++accessRequest;
  if (change) accessWrites++;
  try {
    const response=await fetch(studioEndpoint('/api/access')+(change?'':'&sync=1'),{signal:AbortSignal.timeout(30000),cache:'no-store',...(change ? {
      method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(change),
    } : {})});
    let result=await response.json().catch(()=>null);
    if (!result || (response.ok && !Object.hasOwn(result,'role'))) throw new Error('Не удалось проверить доступ к студии.');
    if (!change && response.status===401 && result.code==='sign_in_required') result={role:null};
    else if (!response.ok) throw new Error(result.message || 'Не удалось проверить доступ к студии.');
    if (change) document.dispatchEvent(new Event('studio-committed'));
    if (sequence!==accessRequest) return false;
    workspaceRevision=result.workspaceRevision;
    delete result.workspaceRevision;
    const next={members:[],hiddenModules:[],moduleOrder:[],...result};
    const role=next.role ?? 'none';
    const root=document.documentElement;
    if (root.dataset.studioRole!==role) root.dataset.studioRole=role;
    const changed=JSON.stringify(studioAccess)!==JSON.stringify(next);
    if (changed) {
      studioAccess=next;
      updateDirectoryStudio(studioAccess);
    }
    return changed;
  } finally {
    if (change) accessWrites--;
  }
}

export async function loadStudioAccess() {
  try { await requestAccess(); }
  catch (error) { studioAccess={...studioAccess,error:error.message}; }
}

export function lockStudioForm(form) {
  if (canWork() || !form || form.matches('#personal-profile,#studio-join,[data-studio-create-form],[data-sign-out]')) return;
  for (const control of form.querySelectorAll('input,textarea,select,button[type="submit"]')) {
    if (control.closest('#profile-team')) continue;
    if (control.matches('textarea,input:not([type=checkbox],[type=radio],[type=file],[type=color])')) control.readOnly=true;
    else control.disabled=true;
  }
}

export function teamPanel() {
  if (studioAccess.archived) return `<section class="studio-team-section"><h2>Студия удалена</h2><p class="meta">Восстанови студию, чтобы снова открыть рабочие данные и вернуть доступ участникам.</p>
    <div class="actions">${button('Все студии','','data-studio-directory','quiet')}${button('Восстановить студию','','data-team-action="restore"','primary')}</div>
    ${studioAccess.role==='creator'?`<div class="studio-team-purge">${button('Удалить безвозвратно','','data-team-action="purge"','quiet danger')}</div>`:''}
    <p class="studio-team-message" role="status" hidden></p></section>`;
  const tabs={members:'Участники',...(document.documentElement.dataset.hosting==='vercel'?{invite:'Приглашения'}:{}),agents:'Агенты',studio:'Студия'};
  return `<div class="team-tabs" role="group" aria-label="Управление командой">${Object.entries(tabs).map(([id,label])=>
    `<button type="button" data-team-tab="${id}" aria-pressed="${id==='members'}">${label}</button>`).join('')}</div>
  <section class="studio-team-section" data-team-pane="studio" hidden><h2>Значок и название студии</h2><div class="studio-team-name">
    <label><span class="sr-only">Значок студии</span><input data-team-icon maxlength="24" placeholder="${esc([...(studioAccess.name || '')][0]?.toUpperCase())}" value="${esc(studioAccess.icon)}" aria-describedby="studio-icon-help"></label>
    <label><span class="sr-only">Название студии</span><input type="text" data-team-name maxlength="80" value="${esc(studioAccess.name)}"></label>
    ${button('Сохранить','','data-team-action="rename"')}
  </div><p class="meta" id="studio-icon-help">Введи эмодзи или букву. Очисти поле, чтобы вернуть первую букву названия.</p></section><section class="studio-team-section" data-team-pane="members">
    <div class="studio-team-heading"><h2>Участники студии</h2><button type="button" class="team-copy" data-team-action="copy" title="Скопировать адрес студии для участников"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M16 5a2 2 0 0 0-2-2H6a3 3 0 0 0-3 3v8a2 2 0 0 0 2 2"/></svg>Скопировать адрес</button></div>
    <p class="meta">${document.documentElement.dataset.hosting==='vercel'
      ? 'Укажи почту для входа в Yatam или основную подтверждённую почту GitHub.'
      : 'Выдай роль по email аккаунта. После входа эта студия появится в списке «По приглашению». Для текущего хостинга добавь тот же адрес в закрытый список доступа к сайту.'}</p>
    <div class="studio-team-add">
      <label>Email<input type="email" data-team-email maxlength="254" placeholder="name@example.com"></label>
      <label>Роль<select data-team-role>${options(assignable,'member')}</select></label>
      ${button('Дать доступ','','data-team-action="grant"','team-submit')}
    </div>
    <ul class="studio-member-list">${studioAccess.members.map(member=>`<li><div><strong>${esc(member.guest?member.name || 'Гость':member.email)}</strong>${member.self?'<small>Ты</small>':member.guest?'<small>По ссылке</small>':''}</div>
      ${member.self || member.role==='creator' ? `<span class="pill">${roleNames[member.role]}</span>` :
        `<select data-team-member="${esc(member.email)}" aria-label="Роль · ${esc(member.guest?member.name || 'Гость':member.email)}">${options(assignable,member.role)}</select>
         ${button('Убрать доступ','',`data-team-action="revoke" data-email="${esc(member.email)}"`,'quiet')}`}</li>`).join('')}</ul>
    <h3>Права доступа</h3><dl class="studio-role-guide">
      <div><dt>Создатель</dt><dd>Полный доступ к студии и её настройкам.</dd></div>
      <div><dt>Администратор</dt><dd>Управляет участниками, модулями и настройками.</dd></div>
      <div><dt>Участник</dt><dd>Редактирует данные доступных разделов.</dd></div>
      <div><dt>Просмотр</dt><dd>Читает данные и пользуется поиском.</dd></div>
    </dl>
  </section>
  ${document.documentElement.dataset.hosting==='vercel'?teamInvitationsPanel():''}
  ${agentsPanel()}
  ${studioAccess.role==='creator'?`<section class="studio-team-section archive-zone" data-team-pane="studio" hidden><h2>Архив</h2><p class="meta">Архивную студию можно восстановить из списка «Все студии».</p>
    ${button('Перенести в архив','','data-team-action="archive"','danger')}</section>`:''}
  <p class="studio-team-message" role="status" hidden></p>`;
}

export function bindStudioTeam(main,render) {
  main.addEventListener('click',event=>{
    const tab=event.target.closest('[data-team-tab]');
    if (!tab) return;
    const root=tab.closest('#profile-team');
    for (const item of root.querySelectorAll('[data-team-tab]')) item.setAttribute('aria-pressed',String(item===tab));
    for (const pane of root.querySelectorAll('[data-team-pane]')) {
      pane.hidden=pane.dataset.teamPane!==tab.dataset.teamTab;
      if (!pane.hidden) pane.dispatchEvent(new Event('panel-open',{bubbles:true}));
    }
  });
  bindAgents(main);
  let busy=false;
  async function save(change,control) {
    if (busy) return;
    const panel=control.closest('#profile-team');
    busy=true;
    panel.setAttribute('aria-busy','true');
    for (const field of panel.querySelectorAll('input,select,button')) field.disabled=true;
    try {
      await requestAccess(change);
      if (change.action==='archive') { openStudioDirectory(); return; }
      if (change.action==='restore') { location.reload(); return; }
      panel.innerHTML=teamPanel();
      if (change.action==='rename') render();
      const current=document.querySelector('#profile-team');
      const message=current?.querySelector('.studio-team-message');
      if (message) { message.textContent='Изменения сохранены'; message.hidden=false; }
      if (change.action==='rename') current?.querySelector('[data-team-tab=studio]')?.click();
      current?.querySelector(change.action==='rename'?'[data-team-name]':'[data-team-email]')?.focus({preventScroll:true});
    } catch (error) {
      const message=panel.querySelector('.studio-team-message');
      message.textContent=error.message;
      if (change.action==='rename') message.scrollIntoView({block:'nearest'});
      message.hidden=false;
      if (control.dataset.teamMember) control.value=studioAccess.members.find(member=>member.email===change.email)?.role ?? 'viewer';
    } finally {
      busy=false;
      panel.removeAttribute('aria-busy');
      for (const field of panel.querySelectorAll('input,select,button')) field.disabled=false;
    }
  }

  main.addEventListener('click',async event=>{
    const control=event.target.closest('[data-team-action]');
    if (!control || !canManageStudio()) return;
    const action=control.dataset.teamAction;
    if (action==='archive' && !confirm('Перенести студию в архив? Команда потеряет доступ до восстановления.')) return;
    if (action==='copy') {
      const message=control.closest('#profile-team').querySelector('.studio-team-message');
      try { await navigator.clipboard.writeText(selectedStudioLink()); message.textContent='Ссылка скопирована'; }
      catch { message.textContent='Скопируй адрес студии из строки браузера.'; }
      message.hidden=false;
    } else if (action==='grant') {
      const panel=control.closest('#profile-team');
      const input=panel.querySelector('[data-team-email]');
      if (!input.value.trim()) { input.focus(); return; }
      if (input.reportValidity()) save({action,email:input.value,role:panel.querySelector('[data-team-role]').value},control);
    } else if (action==='rename') {
      const input=control.closest('#profile-team').querySelector('[data-team-name]');
      if (input.value.trim()) save({action,name:input.value,icon:control.closest('#profile-team').querySelector('[data-team-icon]').value.trim()},control);
      else input.focus();
    } else if (action==='purge') confirmStudioPurge(studioAccess);
    else save({action,email:control.dataset.email},control);
  });
  main.addEventListener('keydown',event=>{
    if (event.key!=='Enter' || !event.target.matches('[data-team-email],[data-team-name],[data-team-icon]')) return;
    event.preventDefault();
    const action=event.target.matches('[data-team-name],[data-team-icon]')?'rename':'grant';
    event.target.closest('#profile-team').querySelector(`[data-team-action="${action}"]`).click();
  });
  main.addEventListener('change',event=>{
    const control=event.target;
    if (control.dataset.teamMember) save({action:'grant',email:control.dataset.teamMember,role:control.value},control);
  });
}
