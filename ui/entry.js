const session=fetch('/api/auth/session',{cache:'no-store'})
  .then(response=>response.json()).catch(()=>null);
const params=new URLSearchParams(location.search);
// Start loading the workspace in parallel for direct studio links.
const workspace=params.has('studio') ? import('./app.js') : null;
const {showHostedEntry}=await import('./core/hosted-entry.js');
if (!await showHostedEntry(await session)) {
  // Directory and invitations are already dependencies of the sign-in screen.
  const app=workspace ?? import('./app.js');
  const {loadStudioDirectory}=await import('./core/studio-directory.js');
  const {loadInvitationInbox}=await import('./core/invitations.js');
  const directory=loadStudioDirectory();
  const invitations=loadInvitationInbox();
  const {startWorkspace}=await app;
  document.documentElement.classList.remove('hosted-login');
  await startWorkspace(directory,invitations);
}
