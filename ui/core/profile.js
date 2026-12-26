import { railIcon } from './rail.js';
import { loadConnections } from './connections.js';
import { agentsPanel } from './agents.js';
import { $, esc, main, options } from './ui.js';
import { appearanceControls, avatarContent, avatarControls, encodeAvatar, profileAppearance } from './appearance.js';
import { applyTheme } from './themes.js';
import { canWork, canManageStudio, roleNames, studioAccess, teamPanel } from './studio-access.js';
import { selectedStudioId } from './studio-directory.js';
import { moduleSettingsPanel } from './module-settings.js';
import { enabledModules } from './modules.js';
import { bindDeviceSettings, deviceSettings } from './guest-devices.js';

import {language,applyLanguage} from '../locale.js';
const defaults={language,name:'',role:'',bio:'',accent:'violet',startPage:'',reduceMotion:false,searchShortcut:true,widgets:['date','clock']};

let profile={...defaults};
let githubProfile;
let revision=0;
let ready=false;
let loading=false;
let pendingSave=Promise.resolve();
const appearanceFor=value=>profileAppearance({...value,githubId:githubProfile?.id});

async function request(method, body) {
  const response=await fetch('/api/profile',{
    method, cache:'no-store',
    ...(body ? {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {}),
  });
  const result=await response.json().catch(()=>null);
  if (!result || (response.ok && (!Object.hasOwn(result,'profile') || !Number.isSafeInteger(result.revision)))) throw new Error('Не удалось подтвердить данные профиля. Попробуй ещё раз.');
  if (!response.ok) throw new Error(result.message || 'Не удалось открыть личный кабинет.');
  if (method==='GET') githubProfile=result.github;
  profile={...defaults,...result.profile};
  revision=result.revision;
  if (method==='GET') applyLanguage(result.profile?.language);
  ready=true;
  if (method==='PUT') document.dispatchEvent(new Event('profile-saved'));
}

export async function loadProfile() {
  if (loading) return;
  loading=true;
  try { await request('GET'); }
  finally { loading=false; }
}

export function homePage(modules) {
  const saved=profile.startPage;
  return saved==='profile' || modules.some(module=>module.id===saved) ? saved : modules[0]?.id || 'profile';
}

export const searchShortcutEnabled = () => profile.searchShortcut;

export const overviewLayout = () => profile.overviewLayout ?? [];
export const hiddenOverview = () => profile.hiddenOverview ?? [];
export const personalWidgets = () => [...profile.widgets];

export function saveProfile(changes) {
  const result=pendingSave.then(async()=>{
    if (!ready) await loadProfile();
    if (!ready) throw new Error('Профиль ещё загружается. Попробуй снова.');
    await request('PUT',{revision,profile:{...profile,...changes}});
  });
  pendingSave=result.catch(()=>{});
  return result;
}

export function renderProfileRail(active, searchable) {
  const control=$('#profile-shortcut');
  control.toggleAttribute('aria-current',active);
  if (active) control.setAttribute('aria-current','page');
  const name=profile.name || 'Личный кабинет';
  const appearance=appearanceFor(profile);
  control.title=[name,profile.role].filter(Boolean).join(' · ');
  control.setAttribute('aria-label','Личный кабинет'+(profile.name ? ' · '+profile.name : ''));
  control.innerHTML=`<span class="profile-avatar" style="--avatar-color:${appearance.avatarColor}" aria-hidden="true">${avatarContent(appearance)}</span>
    <span class="profile-shortcut-copy"><strong>${esc(name)}</strong><small>${esc(profile.role || 'Мой профиль')}</small></span>`;
  document.documentElement.toggleAttribute('data-reduce-motion',profile.reduceMotion);
  applyTheme(appearance.theme);
  const command=$('.command-trigger');
  command.hidden=!searchable;
  command.title=profile.searchShortcut?'Поиск (Ctrl / ⌘ + K)':'Поиск';
  if (profile.searchShortcut) command.setAttribute('aria-keyshortcuts','Control+k Meta+k');
  else command.removeAttribute('aria-keyshortcuts');
}

function startPageOptions(modules,selected) {
  const pages=Object.fromEntries(modules.map(module=>[module.id,module.title]));
  pages.profile='Личный кабинет';
  if (selected && !Object.hasOwn(pages,selected)) pages[selected]='Отключённый раздел';
  return options(pages,selected,'Первый доступный раздел');
}

export function profilePage(modules,requestedPanel,fromSetup,setupProject) {
  const signOut=document.documentElement.dataset.hosting==='vercel' ?
    `<form action="/api/auth/logout" method="post" data-sign-out><button class="button quiet" type="submit">Выйти</button></form>` : '';
  const header=`<header class="profile-header"><div class="actions"><h1>Личный кабинет</h1>${studioAccess.role?`<span class="pill">${roleNames[studioAccess.role]}</span>`:''}</div>${signOut}</header>`;
  const back=setupProject?`<button type="button" class="text-btn profile-setup-back" data-route="project/${esc(setupProject.id)}/start">К проекту</button>`:
    fromSetup?'<button type="button" class="text-btn profile-setup-back" data-route="setup">К настройке студии</button>':
    !selectedStudioId?'<button type="button" class="text-btn profile-setup-back" data-studio-directory>Все студии</button>':'';
  if (!ready) return `<section class="profile-screen">${back}${header}<section class="card profile-unavailable"><p>Не удалось загрузить личный кабинет.</p><button class="button" type="button" id="profile-retry">Повторить</button><p class="profile-error" role="alert" hidden></p></section></section>`;
  const appearance=appearanceFor(profile);
  const allowed=['details','appearance','settings','connections'];
  if (canWork()) allowed.push('agents');
  if (canManageStudio()) allowed.push('modules','team');
  const activePanel=studioAccess.archived?'team':allowed.includes(requestedPanel)?requestedPanel:'details';
  const hidden=panel=>panel===activePanel?'':'hidden';
  const tab=(id,label,icon)=>`<button type="button" class="profile-nav-button" data-profile-panel="${id}" aria-controls="profile-${id}" aria-pressed="${id===activePanel}">${railIcon(icon || id)}${label}</button>`;
  return `<section class="profile-screen">${back}${header}<form id="personal-profile">
    <div class="profile-layout">
      <nav class="profile-nav" aria-label="Разделы личного кабинета">
        ${studioAccess.archived?'':tab('details','Профиль','')+tab('appearance','Оформление','palette')+tab('settings','Настройки','settings')}
        ${studioAccess.archived?'':tab('connections','Подключения','plug')}
        ${canWork()?tab('agents','Мои агенты',''):''}
        ${canManageStudio()?tab('team','Команда',''):''}
        ${canManageStudio() && !studioAccess.archived?tab('modules','Модули','overview'):''}
      </nav>
      <div class="profile-editor">
      <div class="profile-identity" data-cover="${appearance.cover}" style="--cover-color:${appearance.coverColor}" aria-label="Предпросмотр карточки">
          <div class="profile-avatar profile-avatar-large" id="profile-preview-avatar" style="--avatar-color:${appearance.avatarColor}" aria-hidden="true">${avatarContent(appearance)}</div>
          <div><h2 id="profile-preview-name">${esc(profile.name || 'Твоё имя')}</h2>
          <p id="profile-preview-role" class="meta" ${profile.role?'':'hidden'}>${esc(profile.role)}</p>
          <p id="profile-preview-bio" class="profile-bio" ${profile.bio?'':'hidden'}>${esc(profile.bio)}</p></div>
      </div>
      <section class="profile-panel" id="profile-details" aria-label="Профиль" ${hidden('details')}>
        <div class="profile-fields">
          ${avatarControls(appearance)}
          <label class="profile-setting">Имя<input name="name" autocomplete="name" maxlength="60" placeholder="Как к тебе обращаться" value="${esc(profile.name)}"></label>
          ${githubProfile?.name && githubProfile.name!==profile.name ? '<div class="profile-github-name"><button class="text-btn" type="button" data-github-name>Взять имя из GitHub</button></div>' : ''}
          <label class="profile-setting">Роль<input name="role" autocomplete="organization-title" maxlength="80" placeholder="Например, разработчик" value="${esc(profile.role)}"></label>
          <label class="profile-setting profile-text-setting">О себе<textarea name="bio" maxlength="280" rows="2" placeholder="Чем ты занимаешься в студии?">${esc(profile.bio)}</textarea></label>
        </div>
      </section>
      <section class="profile-panel" id="profile-appearance" aria-label="Оформление" ${hidden('appearance')}>${appearanceControls(appearance)}</section>
      <section class="profile-panel" id="profile-settings" aria-labelledby="profile-settings-title" ${hidden('settings')}>
        <h2 id="profile-settings-title">Настройки пространства</h2>
        <label class="profile-setting">Язык интерфейса<select name="language"><option lang="ru" value="ru" ${profile.language==='ru'?'selected':''}>Русский</option><option lang="en" value="en" ${profile.language==='en'?'selected':''}>English</option></select></label>
        <label class="profile-setting">Стартовая страница<select name="startPage">${startPageOptions(modules,profile.startPage)}</select></label>
        <label class="profile-setting profile-toggle"><span>Горячая клавиша поиска <small>Ctrl / ⌘ + K</small></span><input type="checkbox" role="switch" name="searchShortcut" ${profile.searchShortcut?'checked':''}></label>
        <label class="profile-setting profile-toggle"><span>Уменьшить анимацию</span><input type="checkbox" role="switch" name="reduceMotion" ${profile.reduceMotion?'checked':''}></label>
        ${studioAccess.role && document.documentElement.hasAttribute('data-guest-session')?deviceSettings():''}
      </section>
      <section id="profile-connections" class="profile-panel" aria-label="Подключения" ${hidden('connections')}></section>
      ${canWork()?`<section class="profile-panel" id="profile-agents" aria-label="Мои агенты" ${hidden('agents')}>${agentsPanel(true)}</section>`:''}
      ${canManageStudio()?`<section class="profile-panel" id="profile-team" aria-label="Команда" ${hidden('team')}>${teamPanel()}</section>`:''}
      ${canManageStudio() && !studioAccess.archived?`<section class="profile-panel" id="profile-modules" aria-label="Модули" ${hidden('modules')}>${moduleSettingsPanel()}</section>`:''}
      <div class="profile-footer"><p class="profile-message" role="status"></p><p class="profile-error" role="alert" hidden></p><button type="submit" class="button primary">Сохранить</button></div>
      </div>
    </div>
  </form>
  <footer class="meta">Yatam · <a href="https://github.com/Ermakovartem97/Yatam/tree/main" target="_blank" rel="noopener">Исходный код</a> · <a href="https://github.com/Ermakovartem97/Yatam/blob/main/LICENSE" rel="license noopener" target="_blank">AGPL-3.0-only</a></footer></section>`;
}

function readForm(form) {
  const fields=new FormData(form);
  return {
    language:fields.get('language'),name:fields.get('name').trim(),role:fields.get('role').trim(),bio:fields.get('bio').trim(),
    avatar:fields.get('avatar'),avatarPhoto:fields.get('avatarPhoto'),avatarColor:fields.get('avatarColor'),
    cover:fields.get('cover'),coverColor:fields.get('coverColor'),theme:fields.get('theme'),startPage:fields.get('startPage'),
    reduceMotion:fields.has('reduceMotion'),searchShortcut:fields.has('searchShortcut'),
  };
}

function showError(form,error) {
  const message=form.querySelector('.profile-error');
  message.textContent=error.message;
  message.hidden=false;
}

function updateProfilePreview(form) {
  const draft=readForm(form);
  for (const picker of form.querySelectorAll('[data-color-picker]')) {
    const key=picker.dataset.colorPicker;
    if (form.elements[key].validity.valid) picker.value=draft[key];
    else draft[key]=picker.value;
  }
  const value=appearanceFor(draft);
  form.querySelector('#profile-preview-name').textContent=value.name || 'Твоё имя';
  const avatar=form.querySelector('#profile-preview-avatar');
  const content=avatarContent(value);
  if (avatar.innerHTML!==content) avatar.innerHTML=content;
  avatar.style.setProperty('--avatar-color',value.avatarColor);
  const identity=form.querySelector('.profile-identity');
  identity.dataset.cover=value.cover;
  identity.style.setProperty('--cover-color',value.coverColor);
  for (const swatch of form.querySelectorAll('.cover-swatch')) swatch.style.setProperty('--cover-color',value.coverColor);
  for (const key of ['role','bio']) {
    const preview=form.querySelector('#profile-preview-'+key);
    preview.textContent=value[key];
    preview.hidden=!value[key];
  }
  form.dataset.studioDraft='';
  form.querySelector('.profile-message').textContent='Есть несохранённые изменения';
  form.querySelector('.profile-error').hidden=true;
}

function setPhoto(form,photo) {
  form.elements.avatarPhoto.value=photo;
  const option=form.querySelector('.avatar-personal');
  option.hidden=!photo;
  if (photo) option.querySelector('img').src=photo;
  else option.querySelector('img').removeAttribute('src');
  form.querySelector('[data-avatar-remove]').hidden=!photo;
  const selection=photo ? 'photo' : form.elements.avatar.value==='photo' ? 'initials' : form.elements.avatar.value;
  form.elements.avatar.value=selection;
  updateProfilePreview(form);
}

function showProfilePanel(form,panel) {
  const setup=location.hash.match(/\/setup(?:\/[^/]+)?$/)?.[0] || '';
  const hash='#profile'+(panel==='details' && !setup?'':'/'+panel)+setup;
  if (location.hash!==hash) history.pushState(null,'',hash);
  const connections=form.querySelector('#profile-connections');
  if (panel==='connections') void loadConnections(connections);
  else connections.replaceChildren();
  if (panel==='agents') form.querySelector('[data-agents=personal]').dispatchEvent(new Event('panel-open',{bubbles:true}));
  if (panel==='settings') {
    const select=form.elements.startPage;
    select.innerHTML=startPageOptions(enabledModules(),select.value);
  }
  for (const control of form.querySelectorAll('[data-profile-panel]')) {
    const selected=control.dataset.profilePanel===panel;
    control.setAttribute('aria-pressed',String(selected));
    if (selected) control.scrollIntoView({block:'nearest',inline:'nearest'});
    form.querySelector('#'+control.getAttribute('aria-controls')).hidden=!selected;
  }
}

export function bindProfile({refresh,renderRail}) {
  bindDeviceSettings(main);
  main.addEventListener('input',event=>{
    const input=event.target;
    const form=input.form;
    if (form?.id!=='personal-profile' || input.matches('[data-avatar-file]') || input.closest('#profile-team,#profile-modules,#profile-agents,#profile-connections')) return;
    if (input.dataset.colorPicker) form.elements[input.dataset.colorPicker].value=input.value.toUpperCase();
    updateProfilePreview(form);
  });

  main.addEventListener('change',async event=>{
    const input=event.target;
    if (!input.matches('[data-avatar-file]') || !input.files.length) return;
    const form=input.form;
    if (form.getAttribute('aria-busy')==='true') return;
    const submit=form.querySelector('button[type="submit"]');
    input.disabled=submit.disabled=true;
    form.setAttribute('aria-busy','true');
    try { setPhoto(form,await encodeAvatar(input.files[0])); }
    catch (error) { showError(form,error); }
    finally {
      input.value='';
      input.disabled=submit.disabled=false;
      form.removeAttribute('aria-busy');
    }
  });

  main.addEventListener('invalid',event=>{
    const field=event.target;
    if (field.matches('#profile-appearance .appearance-hex')) showProfilePanel(field.form,'appearance');
  },true);

  main.addEventListener('submit',async event=>{
    const form=event.target;
    if (form.id!=='personal-profile') return;
    event.preventDefault();
    if (form.getAttribute('aria-busy')==='true') return;
    const value=readForm(form);
    const submit=form.querySelector('button[type="submit"]');
    form.setAttribute('aria-busy','true');
    submit.disabled=true;
    form.querySelector('.profile-error').hidden=true;
    form.querySelector('.profile-message').textContent='Сохранение…';
    try {
      await saveProfile(value);
      renderRail();
      const clean=JSON.stringify(readForm(form))===JSON.stringify(value);
      if (clean) {
        delete form.dataset.studioDraft;
        applyLanguage(profile.language);
      }
      form.querySelector('.profile-message').textContent=clean ? 'Сохранено' : 'Есть несохранённые изменения';
    } catch (error) {
      form.querySelector('.profile-message').textContent='';
      showError(form,error);
    } finally {
      form.removeAttribute('aria-busy');
      submit.disabled=false;
    }
  });

  main.addEventListener('click',async event=>{
    const githubName=event.target.closest('[data-github-name]');
    if (githubName && githubProfile?.name) {
      githubName.form.elements.name.value=githubProfile.name;
      updateProfilePreview(githubName.form);
      githubName.form.elements.name.focus();
      return;
    }
    const removeAvatar=event.target.closest('[data-avatar-remove]');
    if (removeAvatar) {
      const form=removeAvatar.form;
      if (form.getAttribute('aria-busy')==='true') return;
      setPhoto(form,'');
      form.querySelector('[data-avatar-file]').focus();
      return;
    }
    const tab=event.target.closest('[data-profile-panel]');
    if (tab) {
      showProfilePanel(tab.form,tab.dataset.profilePanel);
      return;
    }
    const retry=event.target.closest('#profile-retry');
    if (!retry || loading) return;
    retry.disabled=true;
    try { await loadProfile(); refresh(); }
    catch (error) { showError(retry.parentElement,error); }
    finally { retry.disabled=false; }
  });
}
