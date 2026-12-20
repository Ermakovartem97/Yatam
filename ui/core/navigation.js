import { syncBell } from '../modules/inbox.js';
import { changeBoard } from '../workspace/board-position.js';
import { railIcon, railLinks } from './rail.js';
import { loadConnections } from './connections.js';
import { data, persist } from './store.js';
import { $, badge, button, card, empty, esc, heading, main } from './ui.js';
import { enabledModules, findModule, projectSections } from './modules.js';
import { homePage, profilePage, renderProfileRail } from './profile.js';
import { viewState } from '../workspace/state.js';
import { closeBoardPanel } from '../workspace/actions.js';
import { canManageStudio, canWork, lockStudioForm, studioAccess } from './studio-access.js';
import { currentStudio, selectedStudioId, studioStartScreen } from './studio-directory.js';
import { invitationScreen } from './invitations.js';
import { isEmptyStudio, studioSetupScreen } from './studio-setup.js';

const studioHome = modules => selectedStudioId && canManageStudio() && isEmptyStudio(data) ? 'setup' : homePage(modules);

export function route() {
  if (studioAccess.archived && studioAccess.role==='creator') return {page:'profile'};
  const [page,id,requested,projectId] = location.hash.slice(1).split('/');
  if (page==='module-settings') return {page:'profile',id:'modules'};
  const tab=page==='project' && requested ? (Object.hasOwn(projectSections(),requested)?requested:'map') : undefined;
  return {page:page || studioHome(enabledModules()),id,tab,projectId,fromSetup:page==='profile' && requested==='setup'};
}

export function contextFor(module) {
  return {
    root:main, navigate, refresh:render,
    ui:{badge,button,card,empty,esc,heading},
    read:()=>structuredClone(data.extensions?.[module.id] ?? null),
    async save(value) {
      // Commit extension data with the same revision check as core records.
      const copy=JSON.parse(JSON.stringify(value));
      const saved=await persist(draft=>{
        draft.extensions ??= {};
        draft.extensions[module.id]=copy;
      });
      if (saved) render();
      return saved;
    },
  };
}

export function moduleAction(action, control) {
  const mark=action.indexOf(':');
  if (mark<1) return false;
  const module=enabledModules().find(item=>item.id===action.slice(0,mark));
  const key=action.slice(mark+1);
  if (!module?.actions || !Object.hasOwn(module.actions,key)) return false;
  module.actions[key](contextFor(module),control);
  return true;
}

export function moduleSubmit(form) {
  const module=enabledModules().find(item=>item.id===form.dataset.module);
  if (!module?.submit) return false;
  module.submit(contextFor(module),form);
  return true;
}

export function refreshRail() {
  const enabled=data && !studioAccess.archived ? enabledModules() : [];
  const current=route();
  const active=findModule(current.page);
  $('.brand').dataset.route=selectedStudioId ? studioHome(enabled) : 'start';
  renderProfileRail(current.page==='profile',Boolean(data && enabled.length));
  const crumb=$('#crumb .crumb-root');
  if (crumb) crumb.textContent=studioAccess.name || currentStudio()?.name || 'Студия';
  $('.widget-strip').hidden=!studioAccess.role || studioAccess.archived;
  $('[data-action="quick"]').hidden=!canWork() || !data || !enabled.some(item=>item.create);
  const nav=$('#nav');
  const focused=nav.contains(document.activeElement) && document.activeElement.dataset.route;
  syncBell(enabled.some(item=>item.id==='inbox') && !['start','invite'].includes(current.page) ? selectedStudioId : '');
  nav.innerHTML=enabled.filter(item=>item.id!=='inbox').map(item=>{
    const count=item.count?.();
    return `<button class="nav-btn" title="${esc(item.title)}" data-route="${esc(item.id)}" ${active===item?'aria-current="page"':''}><span class="ico" aria-hidden="true">${railIcon(item.id,item.icon)}</span><span class="nav-title">${esc(item.title)}</span>${count===undefined?'':`<small>${esc(count)}</small>`}</button>`;
  }).join('') + railLinks(enabled,current);
  if (focused) nav.querySelector(`[data-route="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
  const selected=nav.querySelector('[aria-current="page"]');
  if (selected && nav.scrollWidth>nav.clientWidth) {
    nav.scrollLeft=selected.offsetLeft-nav.offsetLeft+(selected.offsetWidth-nav.clientWidth)/2;
  }
}

function revealActiveTab() {
  const tab=main.querySelector('.profile-nav-button[aria-pressed=true], :scope > .tabs [aria-current=page]');
  if (!tab) return;
  const strip=tab.parentElement;
  if (strip.scrollWidth<=strip.clientWidth) return;
  const left=tab.getBoundingClientRect().left-strip.getBoundingClientRect().left;
  if (left<0 || left+tab.offsetWidth>strip.clientWidth)
    strip.scrollLeft+=left-(strip.clientWidth-tab.offsetWidth)/2;
}
window.addEventListener('resize',revealActiveTab);

export function render({resetScroll=false}={}) {
  const current=route();
  const enabled=enabledModules();
  const module=findModule(current.page);
  const profileActive=current.page==='profile';
  const directory=!profileActive && (['start','invite'].includes(current.page) || !selectedStudioId);
  const setup=current.page==='setup' && Boolean(selectedStudioId && data && canManageStudio());
  const setupProject=current.fromSetup && current.projectId && enabled.some(item=>item.id==='projects')
    ? data?.projects.find(p=>p.id===current.projectId) : undefined;
  const active=data && !profileActive ? module ? enabled.includes(module) ? module : undefined : enabled[0] : undefined;
  const mapScroll=$('.service-map')?.scrollLeft || 0;
  // A project with only tasks should reopen on its board, not an empty service map.
  if (current.page==='project' && !current.tab && data && projectSections().tasks &&
      data.tasks.some(t=>t.project===current.id) && !data.services.some(s=>s.project===current.id) &&
      !data.projects.find(p=>p.id===current.id)?.githubRepository) {
    current.tab='tasks';
    history.replaceState(null,'','#project/'+current.id+'/tasks');
  }
  const restoreBoard=changeBoard(current,data && enabled.some(item=>item.id==='tasks') && !studioAccess.archived);

  // changeBoard has captured the outgoing board position. It restores the destination after layout.
  if (resetScroll) window.scrollTo({top:0,behavior:'instant'});
  refreshRail();
  if (setup && !location.hash) history.replaceState(null,'','#setup');
  document.documentElement.classList.toggle('studio-onboarding',directory);
  const title=setup ? 'Начало работы' : profileActive ? 'Личный кабинет' :
    active?.routeTitle?.(current) || module?.title || active?.title || 'Пространство';
  $('#crumb').innerHTML=directory?`<button class="studio-onboarding-brand" type="button" data-studio-directory>
    <span class="brand-mark" aria-hidden="true"><i></i><i></i></span>Yatam</button>`:
    `<span class="crumb-root">${esc(studioAccess.name || currentStudio()?.name || 'Студия')}</span><span class="crumb-separator" aria-hidden="true">/</span><strong title="${esc(title)}">${esc(title)}</strong>`;
  main.innerHTML=current.page==='invite' ? invitationScreen()
    : profileActive ? profilePage(enabled,current.id,current.fromSetup,setupProject)
    : !selectedStudioId || current.page==='start' ? studioStartScreen()
    : !studioAccess.role ? heading('Доступ к студии закрыт',studioAccess.error || 'Попроси создателя добавить email твоего аккаунта.',
      button('Все студии','','data-studio-directory','quiet'))
    : studioAccess.archived && studioAccess.role!=='creator' ? heading('Студия удалена','Восстановить её может создатель.',
      button('Все студии','','data-studio-directory','quiet'))
    : !data ? heading('Пространство недоступно','Не удалось загрузить данные студии.')
    : setup ? studioSetupScreen({
      name:studioAccess.name || currentStudio()?.name,
      project:data.projects[0],projectsEnabled:enabled.some(item=>item.id==='projects'),
      hosted:document.documentElement.dataset.hosting==='vercel',home:homePage(enabled),
    })
    : active ? active.render(contextFor(active),current)
    : module ? heading(module.title,'Модуль выключен в настройках этой студии.',
      canManageStudio()?'<button type="button" class="button" data-route="profile/modules">Настроить модули</button>':'')
    : heading('Рабочее пространство','В этой студии пока нет включённых модулей.',
      canManageStudio()?'<button type="button" class="button" data-route="profile/modules">Настроить модули</button>':'');

  const pageTitle=main.querySelector(':scope > .page-head h1, .profile-header h1');
  main.toggleAttribute('data-title-in-bar',Boolean(pageTitle && pageTitle.textContent===title));
  if (main.dataset.page!==current.page) {
    if (document.activeElement===document.body)
      main.querySelector('.studio-setup .studio-welcome-hero .primary')?.focus({preventScroll:true});
    main.dataset.page=current.page;
    if (main.querySelector('.page-head,.profile-header') && !document.documentElement.hasAttribute('data-reduce-motion') &&
        matchMedia('(prefers-reduced-motion:no-preference)').matches) {
      main.animate([{opacity:.72},{opacity:1}],{duration:150,easing:'ease-out'});
    }
  }

  revealActiveTab();
  const connections=main.querySelector('#profile-connections:not([hidden])');
  if (connections) void loadConnections(connections);
  main.querySelector('#profile-agents:not([hidden]) [data-agents]')?.dispatchEvent(new Event('panel-open',{bubbles:true}));
  if (data && !profileActive && !setup) for (const item of enabled) item.afterRender?.(main,current);
  main.querySelectorAll('form').forEach(lockStudioForm);
  if (current.page==='start' && current.id==='join') $('#studio-invite-link')?.focus();
  if (current.id==='team' && current.fromSetup) {
    const inviteTab=main.querySelector('[data-team-tab="invite"]');
    inviteTab?.click();
    main.querySelector(inviteTab?'[data-invite-link-role]':'[data-team-email]')?.focus();
  }
  const serviceMap=$('.service-map');
  if (serviceMap) serviceMap.scrollLeft=mapScroll;
  restoreBoard();
}

export function go(path) {
  if (location.hash === '#'+path) {
    if (!$('#document-editor[data-studio-draft],#skill-editor[data-studio-draft],#flow-editor[data-studio-draft]')) render();
  }
  else location.hash=path;
}

export function navigate(destination) {
  closeBoardPanel();
  if (destination.startsWith('ideas/') && route().page!=='ideas') viewState.ideaSearch='';
  if (location.hash !== '#'+destination) {
    viewState.financeService=null;
    viewState.financeKind='';
    viewState.financeView='result';
  }
  if (route().id !== destination.split('/')[1]) {
    viewState.selectedService='';
    viewState.scenario='base';
  }
  go(destination);
}
