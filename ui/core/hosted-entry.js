import { esc, main } from './ui.js';
import { bindGuestInvitation, carryInvitation, renderGuestInvitation } from './invitations.js';
import { showDeviceEntry } from './guest-devices.js';
import { authLayout } from './auth-layout.js';
import { studioLinkHash } from './studio-links.js';

function linkEntry() {
  return `<details class="hosted-link-entry">
    <summary>Войти по ссылке</summary>
    <form class="hosted-email-form" id="link-login">
      <p class="meta">Вставь приглашение в студию или ссылку с устройства, где ты уже вошёл.</p>
      <label>Ссылка<input name="link" type="url" autocomplete="off" spellcheck="false" maxlength="512" placeholder="https://…" required></label>
      <button type="submit" class="button">Открыть ссылку</button>
      <p class="meta hosted-email-feedback" role="status" hidden></p>
    </form>
  </details>`;
}

function bindLinkEntry(form) {
  form?.addEventListener('submit',event=>{
    event.preventDefault();
    const url=URL.parse(form.elements.link.value.trim());
    const allowed=url && !url.username && !url.password && (url.origin===location.origin ||
      url.origin==='https://studio-ermakov.vercel.app');
    const link=allowed && studioLinkHash(url.hash);
    if (link) {
      location.assign((link.type==='device'?'/?device=1':'/')+url.hash);
      return;
    }
    const feedback=form.querySelector('[role="status"]');
    feedback.textContent='Проверь, что скопировал полную ссылку от Yatam.';
    feedback.hidden=false;
  });
}

function emailForm() {
  return `<form class="hosted-email-form" id="email-login">
    <div data-email-address><label>Электронная почта<input name="email" type="email" autocomplete="email" maxlength="254" placeholder="name@example.com" required></label></div>
    <div data-email-code hidden><label>Код из письма<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" maxlength="8" placeholder="8 цифр" disabled required></label></div>
    <p class="meta hosted-email-feedback" role="status" hidden></p>
    <button type="submit" class="button primary">Получить код</button>
    <button type="button" class="text-btn" data-email-reset hidden>Сменить почту или запросить новый код</button>
  </form>`;
}

function bindEmailForm(form) {
  if (!form) return;
  const {email,code}=form.elements;
  const submit=form.querySelector('button[type="submit"]');
  const reset=form.querySelector('[data-email-reset]');
  const status=form.querySelector('[role="status"]');
  const heading=main.querySelector('#auth-title');
  const initialHeading=heading.textContent;
  const intro=main.querySelector('[data-auth-intro]');
  const initialIntro=intro?.textContent;
  let challenge='';
  function showCode(show) {
    form.querySelector('[data-email-address]').hidden=show;
    form.querySelector('[data-email-code]').hidden=!show;
    email.disabled=show;
    code.disabled=!show;
    reset.hidden=!show;
    heading.textContent=show?'Проверь почту':initialHeading;
    if (intro) intro.textContent=show?`Код отправлен на ${email.value.trim()}. Он действует 10 минут.`:initialIntro;
    submit.textContent=show?'Войти':'Получить код';
    (show?code:email).focus();
  }
  reset.addEventListener('click',()=>{
    challenge='';
    code.value='';
    status.hidden=true;
    showCode(false);
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled=reset.disabled=true;
    email.readOnly=code.readOnly=true;
    status.hidden=false;
    delete status.dataset.error;
    status.textContent=challenge?'Проверяю код…':'Отправляю письмо…';
    try {
      const body=challenge?{action:'verify',challenge,code:code.value}:{action:'send',email:email.value};
      const response=await fetch('/api/auth/email',{
        method:'POST',headers:{'Content-Type':'application/json','X-Yatam-Language':document.documentElement.lang},body:JSON.stringify(body),
      });
      const result=await response.json().catch(()=>null);
      if (!result || (response.ok && !result.authenticated && !result.challenge)) throw new Error('Не удалось войти.');
      if (!response.ok) throw new Error(result.message || 'Не удалось войти.');
      if (result.authenticated) { location.reload(); return; }
      challenge=result.challenge;
      status.hidden=true;
      showCode(true);
    } catch (error) {
      status.dataset.error='';
      status.textContent=error instanceof TypeError?'Нет связи с Yatam. Попробуй ещё раз.':error.message;
    } finally { submit.disabled=reset.disabled=false; email.readOnly=code.readOnly=false; }
  });
}

export async function showHostedEntry(access) {
  if (access?.provider!=='github') return false;
  document.documentElement.dataset.hosting='vercel';
  document.documentElement.toggleAttribute('data-guest-session',Boolean(access.guest));
  if (!access.authenticated) {
    // Pasting a link into an open login tab can change only the URL fragment.
    window.addEventListener('hashchange',()=>{
      if (studioLinkHash(location.hash)) location.reload();
    });
  }
  if (showDeviceEntry(access,()=>carryInvitation(true))) return true;
  carryInvitation(access.authenticated);
  if (access.authenticated) return false;
  const params=new URLSearchParams(location.search);
  if (!location.hash && !params.has('login') && !params.has('studio') && !params.has('device') && !access.unavailable) {
    location.replace('/about.html');
    return true;
  }
  const login=params.get('login');
  const studio=params.get('studio');
  const messages={
    account:'Этот email уже привязан к другому аккаунту GitHub. Войди с исходным аккаунтом.',
    invalid:'Вход не завершился. Проверь основной email в GitHub и попробуй снова.',
  };
  const ready=access.ready && !access.unavailable;
  const loginError=Object.hasOwn(messages,login)?messages[login]:'';
  const message=access.unavailable?'Сервер временно недоступен. Попробуй чуть позже.':access.ready?
    (access.emailLogin?'Введи адрес, и мы пришлём одноразовый код.':'Открой свою студию через GitHub или по ссылке.') :
    'Владелец ещё настраивает развёртывание.';
  document.documentElement.classList.add('hosted-login');
  const target='/api/auth/login'+(studio?'?studio='+encodeURIComponent(studio):'');
  const invitation=ready && await renderGuestInvitation();
  main.innerHTML=authLayout(invitation?'Приглашение в студию':'Войти в Yatam',`
    ${invitation || `<p class="sub" data-auth-intro>${esc(message)}</p>`}
    ${loginError?`<p class="auth-notice" role="status">${esc(loginError)}</p>`:''}
    ${ready?`${access.emailLogin && !invitation?emailForm():''}
      ${access.emailLogin && !invitation?'<div class="auth-divider">или</div>':''}
      <a class="button auth-github ${access.emailLogin || invitation?'':'primary'}" href="${esc(target)}">Войти через GitHub</a>
      ${access.emailLogin && invitation?`<details class="hosted-link-entry"><summary>Войти по email</summary>${emailForm()}</details>`:''}
      ${invitation?'<a class="text-btn auth-return" href="/?login=1">Другие способы входа</a>':linkEntry()}`:''}`);
  bindLinkEntry(main.querySelector('#link-login'));
  bindEmailForm(main.querySelector('#email-login'));
  bindGuestInvitation(main.querySelector('#guest-invitation'));
  return true;
}
