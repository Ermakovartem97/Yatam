import { bindRail } from './core/rail.js';
import { enabledModules } from './core/modules.js';
import { configureWorkspace, syncWorkspace, report, data } from './core/store.js';
import { refreshRail, render } from './core/navigation.js';
import { bindProfile, loadProfile } from './core/profile.js';
import { bindWidgets, renderWidgets } from './core/widgets.js';
import { bindStudioTeam, loadStudioAccess, studioAccess } from './core/studio-access.js';
import { bindStudioDirectory, currentStudio, selectedStudioId } from './core/studio-directory.js';
import { main } from './core/ui.js';
import { demo } from './workspace/demo.js';
import { assignTaskNumbers } from './modules/tasks.js';
import { prepareRecordLinks } from './core/relations.js';
import { bindModuleSettings } from './core/module-settings.js';
import { bindStudioSync, confirmDraftNavigation } from './core/studio-sync.js';
import { bindInvitations, loadInvitationInbox } from './core/invitations.js';

import './workspace/actions.js';

import './core/command.js';

export async function startWorkspace(directory,invitations) {
  document.querySelector('.skip-main').onclick=()=>main.focus();
  bindRail();
  bindProfile({refresh:()=>{ render(); renderWidgets(); },renderRail:refreshRail});
  bindStudioTeam(main,refreshRail);
  bindModuleSettings(main,refreshRail);
  bindInvitations();
  const personal=Promise.allSettled([loadProfile(),invitations]);
  await directory;
  bindStudioDirectory();
  const seed=selectedStudioId==='main' && document.documentElement.dataset.hosting!=='vercel' ? demo :
    ()=>({projects:[],ideas:[],tasks:[],transactions:[],services:[],models:{},demo:false});
  configureWorkspace(seed,state=>{ assignTaskNumbers(state); prepareRecordLinks(state); });
  const allowed=()=>Boolean(studioAccess.role && !studioAccess.archived);
  if (selectedStudioId) {
    const access=loadStudioAccess();
    // Only overlap reads for an active studio listed for this account.
    const studio=currentStudio();
    const parallel=studio && !studio.archived;
    if (!parallel) await access;
    if (parallel || allowed()) {
      try { await syncWorkspace(allowed,access); }
      catch (error) {
        await access;
        if (allowed()) report(error);
      }
    }
  }
  await personal;
  if (allowed()) {
    const linked=new Set(data?.recordLinks?.flatMap(link=>[link.from.module,link.to.module]));
    await Promise.allSettled(enabledModules().filter(module=>linked.has(module.id) && module.loadIndex)
      .map(module=>module.loadIndex()));
  }
  bindWidgets();
  bindStudioSync(selectedStudioId,{render,refreshRail,renderWidgets});
  window.addEventListener('hashchange',async event=>{
    if (!confirmDraftNavigation(event)) return;
    if (location.hash.startsWith('#invite/')) await loadInvitationInbox();
    render({resetScroll:true});
  });
  render();
}
