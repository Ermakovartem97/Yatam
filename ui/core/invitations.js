import { button, esc, options } from './ui.js';
import { currentStudio, roleNames, studioEndpoint } from './studio-directory.js';
import { studioLinkHash } from './studio-links.js';

const pendingKey='studio.invitation';
const roles={member:'Участник',viewer:'Просмотр',admin:'Администратор'};
const expiry=new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'});
let inbox=[], inspected=null, inspectError='';
const tokenInLocation=()=>{
  const link=studioLinkHash(location.hash);
  return link?.type==='invite'?link.token:undefined;
};
const hosted=()=>document.documentElement.dataset.hosting==='vercel';

export function carryInvitation(authenticated) {
  try {
    const token=tokenInLocation();
    if (!authenticated && token) sessionStorage.setItem(pendingKey,token);
    if (!authenticated) return;
    const pending=sessionStorage.getItem(pendingKey);
    const restored='#invite/'+pending;
    if (!location.hash && studioLinkHash(restored)) history.replaceState(null,'',restored);
    sessionStorage.removeItem(pendingKey);
  } catch { /* The original invitation still works when opened after signing in. */ }
}

async function request(action,fields={},byStudio=false) {
  const path=byStudio && !action ? studioEndpoint('/api/invitations') : '/api/invitations';
  const response=await fetch(path,{cache:'no-store',...(action?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...fields}),
  }:{})}).catch(()=>{ throw new Error('Нет связи с Yatam. Попробуй ещё раз.'); });
  const body=await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(body.message || 'Не удалось загрузить приглашения.');
  return body;
}

export async function renderGuestInvitation() {
  const token=tokenInLocation();
  if (!token) return '';
  try {
    const {invitation}=await request('guest-inspect',{token});
    return `<form class="hosted-email-form" id="guest-invitation">
      <p class="sub">Тебя пригласили в «${esc(invitation.name)}». Твоя роль — ${esc(roles[invitation.role])}.</p>
      <label>Твоё имя<input name="name" autocomplete="name" maxlength="60" required></label>
      <div class="actions"><button type="submit" class="button primary">Подключиться к студии</button></div>
      <p class="meta">Вход сохранится в этом браузере. Ссылку для другого устройства можно создать в настройках профиля.</p>
      <p class="meta hosted-email-feedback" role="status" hidden></p>
    </form>`;
  } catch (error) {
    return `<p class="sub" role="status">${esc(error.message || 'Не удалось открыть приглашение.')}</p>`;
  }
}

export function bindGuestInvitation(form) {
  if (!form) return;
  const submit=form.querySelector('button[type="submit"]');
  const status=form.querySelector('[role="status"]');
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled=true;
    status.hidden=true;
    try {
      const {studioId}=await request('guest-accept',{token:tokenInLocation(),name:form.elements.name.value});
      try { sessionStorage.removeItem(pendingKey); } catch { /* Storage is optional. */ }
      location.replace('/?studio='+encodeURIComponent(studioId));
    } catch (error) {
      status.textContent=error.message || 'Не удалось подключиться к студии.';
      status.hidden=false;
      submit.disabled=false;
    }
  });
}

export async function loadInvitationInbox() {
  if (!hosted()) return;
  const token=tokenInLocation();
  inspected=null;
  inspectError='';
  if (token) {
    try { ({invitation:inspected}=await request('inspect',{token})); }
    catch (error) { inspectError=error.message; }
    return;
  }
  try { ({invitations:inbox}=await request()); }
  catch { /* Studio access and profile remain available. */ }
}

export function inviteInbox() {
  if (!inbox.length) return '';
  return inbox.map(invite=>`<button class="studio-switch-item" type="button" data-invite-accept="${esc(invite.id)}">
    <span>${esc(invite.name)}<small> · ${esc(roleNames[invite.role])}</small></span><small>Принять</small></button>`).join('');
}

export function invitationScreen() {
  return `<section class="studio-welcome"><div class="card studio-invitation-card">
    <h1>Приглашение в студию</h1>
    ${inspected?`<p class="sub">Тебя пригласили в «${esc(inspected.name)}». Твоя роль — ${esc(roleNames[inspected.role])}.</p>
      ${button('Принять приглашение','','data-invite-accept=""','primary')}`:
      `<p class="sub">${esc(inspectError || 'Проверь ссылку на приглашение.')}</p>`}
    ${button('Все студии','','data-studio-directory','quiet')}
    <p class="meta" data-invite-feedback role="status" hidden></p>
  </div></section>`;
}

export function teamInvitationsPanel() {
  return `<section class="studio-team-section" data-invite-manager data-team-pane="invite" hidden><h2>Пригласить в студию</h2>
      <div class="studio-team-add studio-invite-actions">
        <div><h3>Одноразовая ссылка</h3><p class="meta">Ссылка действует 7 дней для одного человека. Доступ к студии сохранится после входа.</p></div>
        <label>Роль<select data-invite-link-role>${options({member:roles.member,viewer:roles.viewer},'member')}</select></label>
        ${button('Создать ссылку','','data-invite-create="link"','team-submit')}
      </div>
      <div class="studio-invite-message" data-invite-output hidden>
        <label>Текст приглашения<textarea rows="5" readonly data-invite-message></textarea></label>
        ${button('Скопировать текст','','data-invite-copy','quiet')}
      </div>
      <div class="studio-team-add studio-invite-github">
        <label>Ник GitHub<input type="text" data-invite-login maxlength="40" placeholder="@username" autocomplete="off"></label>
        <label>Роль<select data-invite-role>${options(roles,'member')}</select></label>
        ${button('Пригласить','','data-invite-create="github"','team-submit')}
      </div>
      <p class="meta" data-invite-feedback role="status" hidden></p>
      <h3 class="studio-invite-list-title">Активные приглашения</h3>
      <ul class="studio-member-list" data-invite-list></ul>
    </section>`;
}

async function refreshManager(panel) {
  const list=panel.querySelector('[data-invite-list]');
  try {
    const {invitations}=await request(undefined,{},true);
    list.innerHTML=invitations.map(invite=>`<li><div><strong>${invite.login?'@'+esc(invite.login):'Одноразовая ссылка'}</strong>
      <small>${esc(roles[invite.role])} · до ${esc(expiry.format(invite.expiresAt))}</small></div>
      ${button('Отозвать','',`data-invite-revoke="${esc(invite.id)}" aria-label="Отозвать приглашение: ${esc(invite.login?'@'+invite.login:expiry.format(invite.expiresAt))}"`,'quiet')}</li>`).join('')
      || '<li><span class="meta">Активных приглашений пока нет.</span></li>';
  } catch (error) { list.innerHTML=`<li><span class="meta">${esc(error.message)}</span></li>`; }
}

function feedback(control,message) {
  const output=control.closest('[data-invite-manager],.studio-invitation-card,.studio-welcome,.studio-switcher')
    ?.querySelector('[data-invite-feedback]');
  if (output) { output.textContent=message; output.hidden=false; }
}

export function bindInvitations() {
  document.addEventListener('panel-open',event=>{
    const panel=event.target;
    if (panel.matches('[data-invite-manager]')) void refreshManager(panel);
  },true);
  document.addEventListener('click',async event=>{
    const control=event.target.closest('button');
    if (!control) return;
    const {inviteAccept,inviteCreate,inviteCopy,inviteRevoke}=control.dataset;
    if (inviteAccept===undefined && !inviteCreate && inviteCopy===undefined && !inviteRevoke) return;
    const panel=control.closest('[data-invite-manager]');
    control.disabled=true;
    try {
      if (inviteAccept!==undefined) {
        const {studioId}=await request('accept',inviteAccept?{id:inviteAccept}:{token:tokenInLocation()});
        location.assign('/?studio='+encodeURIComponent(studioId));
        return;
      }
      if (inviteCopy!==undefined) {
        const field=panel.querySelector('[data-invite-message]');
        try { await navigator.clipboard.writeText(field.value); feedback(control,'Текст скопирован'); }
        catch { field.select(); feedback(control,'Скопируй выделенный текст.'); }
        return;
      }
      if (inviteRevoke) {
        await request('revoke',{id:inviteRevoke});
        const output=panel.querySelector('[data-invite-output]');
        if (output.dataset.inviteId===inviteRevoke) {
          output.hidden=true;
          output.querySelector('textarea').value='';
          delete output.dataset.inviteId;
        }
        feedback(control,'Приглашение отозвано');
      } else {
        const loginField=panel.querySelector('[data-invite-login]');
        const login=inviteCreate==='github'?loginField.value.trim():'';
        const role=panel.querySelector(inviteCreate==='github'?'[data-invite-role]':'[data-invite-link-role]').value;
        if (inviteCreate==='github' && !login) { loginField.focus(); feedback(control,'Укажи ник GitHub.'); return; }
        const studio=new URL(location.href).searchParams.get('studio');
        const result=await request('create',{studio,login,role});
        if (result.token) {
          const output=panel.querySelector('[data-invite-output]');
          const name=currentStudio()?.name;
          const destination=name?`в студию «${name}» в Yatam`:'в студию в Yatam';
          output.querySelector('textarea').value=[
            `Привет! Приглашаю тебя ${destination}. Твоя роль — «${roles[role]}».`,
            'Чтобы присоединиться, открой ссылку и введи имя или войди в свой аккаунт Yatam:',
            location.origin+'/#invite/'+result.token,
            'Ссылка одноразовая и действует 7 дней.',
          ].join('\n\n');
          output.dataset.inviteId=result.id;
          output.hidden=false;
          output.querySelector('[data-invite-copy]').focus();
          feedback(control,'Скопируй сообщение и отправь тому, кого приглашаешь.');
        } else {
          loginField.value='';
          feedback(control,'Приглашение появится у @'+result.login+' после входа.');
        }
      }
      await refreshManager(panel);
    } catch (error) {
      feedback(control,error.message);
    } finally { control.disabled=false; }
  });
}
