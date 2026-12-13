import { bindRail } from './core/rail.js';
import { enabledModules } from './core/modules.js';
import { configureWorkspace, syncWorkspace, report, data } from './core/store.js';
import { refreshRail, render } from './core/navigation.js';
import { bindProfile, loadProfile } from './core/profile.js';
import { bindWidgets, renderWidgets } from './core/widgets.js';
import { bindStudioTeam, loadStudioAccess, studioAccess } from './core/studio-access.js';
import { bindStudioDirectory, loadStudioDirectory, selectedStudioId } from './core/studio-directory.js';
import { main } from './core/ui.js';
import { demo } from './workspace/demo.js';
import { assignTaskNumbers } from './modules/tasks.js';
import { bindRecordLinks } from './core/relation-panel.js';
import { prepareRecordLinks } from './core/relations.js';
import { bindModuleSettings } from './core/module-settings.js';
import { bindStudioSync, confirmDraftNavigation } from './core/studio-sync.js';
import { showHostedEntry } from './core/hosted-entry.js';
import { bindInvitations, loadInvitationInbox } from './core/invitations.js';

import './workspace/actions.js';

import './core/command.js';

if (!await showHostedEntry()) {
  document.querySelector('.skip-main').onclick=()=>main.focus();
  bindRail();
  bindProfile({refresh:()=>{ render(); renderWidgets(); },renderRail:refreshRail});
  bindStudioTeam(main,refreshRail);
  bindModuleSettings(main,refreshRail);
  bindRecordLinks();
  bindInvitations();
  await Promise.allSettled([loadStudioDirectory(),loadProfile(),loadInvitationInbox()]);
  bindStudioDirectory();
  if (selectedStudioId) await loadStudioAccess();
  const seed=selectedStudioId==='main' && document.documentElement.dataset.hosting!=='vercel' ? demo :
    ()=>({projects:[],ideas:[],tasks:[],transactions:[],services:[],models:{},demo:false});
  configureWorkspace(seed,state=>{ assignTaskNumbers(state); prepareRecordLinks(state); });
  if (studioAccess.role && !studioAccess.archived) {
    await syncWorkspace().catch(report);
    const linked=new Set(data?.recordLinks?.flatMap(link=>[link.from.module,link.to.module]));
    await Promise.allSettled(enabledModules().filter(module=>linked.has(module.id) && module.loadIndex)
      .map(module=>module.loadIndex()));
  }
  bindWidgets();
  bindStudioSync(selectedStudioId,{render,refreshRail,renderWidgets});
  window.addEventListener('hashchange',async event=>{
    if (!confirmDraftNavigation(event)) return;
    if (location.hash.startsWith('#invite/')) await loadInvitationInbox();
    render();
  });
  render();
}
