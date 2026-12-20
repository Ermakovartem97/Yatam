const session=fetch('/api/auth/session',{cache:'no-store'})
  .then(response=>response.json()).catch(()=>null);
const params=new URLSearchParams(location.search);
// Start loading the workspace in parallel for direct studio links.
const workspace=params.has('studio') ? import('./app.js') : null;
const {showHostedEntry}=await import('./core/hosted-entry.js');
if (!await showHostedEntry(await session)) {
  const {startWorkspace}=await (workspace ?? import('./app.js'));
  document.documentElement.classList.remove('hosted-login');
  await startWorkspace();
}
