import { getStudioAccess } from './studio-access.mjs';
import { githubRepository } from '../ui/core/github-repository.js';

const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const failure=(message,status)=>json({message},status);
const unavailable='Публичный репозиторий не найден. Проверь адрес и видимость на GitHub.';
const freshFor=5*60*1000;
const refreshInterval=60*1000;
const keepFor=24*60*60*1000;
const inFlight=new Map();
const clip=(value,length)=>typeof value==='string'?value.slice(0,length):'';
const parseTimestamp=value=>typeof value==='string' && Number.isFinite(Date.parse(value)) ? value : '';

class GitHubResponseError extends Error {
  constructor(status) {
    super(status===404?unavailable:
      [403,429].includes(status)?'GitHub ограничил частоту запросов. Попробуй чуть позже.':'GitHub временно недоступен.');
    this.status=status===404?404:503;
  }
}

async function githubGet(repository,path,network) {
  const response=await network('https://api.github.com/repos/'+repository+path,{
    headers:{Accept:'application/vnd.github+json','User-Agent':'Studio'},
    redirect:'error',signal:AbortSignal.timeout(6000),
  });
  if (response.status===409 && path.startsWith('/commits?')) return [];
  if (response.status===422 && /^\/commits\/[a-f0-9]{7,40}$/i.test(path)) throw new GitHubResponseError(404);
  if (!response.ok) throw new GitHubResponseError(response.status);
  return response.json();
}

async function publicRepository(repository,network) {
  const repo=await githubGet(repository,'',network);
  const canonical=githubRepository(repo?.full_name);
  if (!canonical || repo.private!==false) throw new GitHubResponseError(404);
  return {repository:canonical,branch:clip(repo.default_branch,180)};
}

function parseCommits(commits) {
  return commits.flatMap(item=>/^[a-f0-9]{40,64}$/i.test(item?.sha) ? [{
    sha:item.sha,message:clip(item.commit?.message,200).split('\n',1)[0],
    author:clip(item.author?.login || item.commit?.author?.name,80),
    date:parseTimestamp(item.commit?.author?.date || item.commit?.committer?.date),
  }] : []);
}

function parsePullRequests(items) {
  return items.filter(item=>Number.isSafeInteger(item?.number) && item.number>0).map(item=>({
    number:item.number,title:clip(item.title,200),author:clip(item.user?.login,80),
    date:parseTimestamp(item.updated_at),
    status:item.merged_at?'merged':item.state==='closed'?'closed':item.draft?'draft':'open',
  }));
}

// GitHub reports commit statuses and Deployments independently. Never infer
// a public production URL from a green build or from an arbitrary status link.
function vercelUrl(value,consoleLink=false) {
  try {
    const url=new URL(value);
    if (url.protocol!=='https:' || url.username || url.password || url.port) return null;
    if (consoleLink?url.hostname!=='vercel.com':!url.hostname.endsWith('.vercel.app')) return null;
    return url.origin+(consoleLink?url.pathname:'');
  } catch { return null; }
}

function deployment(repository,sha,network) {
  const key='deploy:'+repository+'/'+sha;
  if (!inFlight.has(key)) inFlight.set(key,readDeployment(repository,sha,network).finally(()=>inFlight.delete(key)));
  return inFlight.get(key);
}

async function readDeployment(repository,sha,network) {
  const read=path=>githubGet(repository,path,network).catch(()=>null);
  const [combined,deployments]=await Promise.all([
    read('/commits/'+sha+'/status'),read('/deployments?sha='+sha+'&per_page=10')
  ]);
  const statuses=Array.isArray(combined?.statuses)?combined.statuses:[];
  const entry=statuses.find(s=>s && /^vercel(?:$|[ :–-])/i.test(s.context) && vercelUrl(s.target_url,true));
  const deploy=Array.isArray(deployments) && deployments.find(d=>d?.sha===sha && Number.isSafeInteger(d.id) &&
    (d.performed_via_github_app?.slug==='vercel' || d.creator?.login==='vercel[bot]'));
  const current=deploy && (await read('/deployments/'+deploy.id+'/statuses?per_page=1'))?.[0];
  const raw=current?.state || entry?.state;
  const state=['success','failure','error','pending','queued','in_progress','inactive'].includes(raw)?raw:'unknown';
  const site=current?.state==='success'?vercelUrl(current.environment_url):null;
  const environment=deploy && current?clip(current.environment || deploy.environment,64):'';
  return {sha,state,environment,site,details:vercelUrl(current?.log_url,true) || vercelUrl(entry?.target_url,true)};
}

function withProduction(entry,env) {
  const release=entry.deployment;
  if (!release || env.VERCEL_ENV!=='production' || release.sha!==env.VERCEL_GIT_COMMIT_SHA ||
      entry.repository.toLowerCase()!==(env.VERCEL_GIT_REPO_OWNER+'/'+env.VERCEL_GIT_REPO_SLUG).toLowerCase()) return entry;
  const site=vercelUrl('https://'+env.VERCEL_URL) || vercelUrl('https://'+env.VERCEL_PROJECT_PRODUCTION_URL);
  return site?{...entry,deployment:{...release,state:'success',environment:'Production',site}}:entry;
}

async function refreshActivity(db,repository,key,network,verified) {
  const result=verified ?? await publicRepository(repository,network);
  const [commits,pulls]=await Promise.all([
    githubGet(result.repository,'/commits?per_page=8',network),
    githubGet(result.repository,'/pulls?state=all&sort=updated&direction=desc&per_page=8',network),
  ]);
  if (!Array.isArray(commits) || !Array.isArray(pulls)) throw new GitHubResponseError(502);
  const entry={...result,commits:parseCommits(commits.slice(0,8)),pulls:parsePullRequests(pulls.slice(0,8)),updatedAt:Date.now()};
  if (entry.commits.length) entry.deployment=await deployment(result.repository,entry.commits[0].sha,network);
  await db.prepare(`INSERT INTO studio_github_cache (repository,payload,updated_at) VALUES (?,?,?)
    ON CONFLICT(repository) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at
    WHERE excluded.updated_at >= studio_github_cache.updated_at`).bind(key,JSON.stringify(entry),entry.updatedAt).run();
  return entry;
}

async function activity(db,repository,force,network,env={},verified=null) {
  const key='release/'+repository.toLowerCase();
  const row=await db.prepare('SELECT payload,updated_at FROM studio_github_cache WHERE repository=?').bind(key).first();
  const age=row?Date.now()-row.updated_at:Infinity;
  if (age < (force?refreshInterval:freshFor)) return json(withProduction(JSON.parse(row.payload),env));
  if (!inFlight.has(key)) {
    inFlight.set(key,refreshActivity(db,repository,key,network,verified).finally(()=>inFlight.delete(key)));
  }
  try { return json(withProduction(await inFlight.get(key),env)); }
  catch (error) {
    if (error.status===404) {
      if (row) await db.prepare('DELETE FROM studio_github_cache WHERE repository=? AND updated_at=?').bind(key,row.updated_at).run();
      return failure(error.message,404);
    }
    if (row && age<=keepFor) return json({...JSON.parse(row.payload),stale:true});
    return failure(error instanceof GitHubResponseError?error.message:'GitHub временно недоступен.',503);
  }
}

async function reference(db,repo,ref,network,env) {
  const match=/^(pull|commit)\/(\d{1,9}|[a-f0-9]{7,40})$/i.exec(ref);
  if (!match || !(match[1]==='pull'?/^[1-9]\d{0,8}$/:/^[a-f0-9]{7,40}$/i).test(match[2])) return failure('Проверь ссылку GitHub.',400);
  const key='release/'+repo.toLowerCase()+'/'+ref;
  const cached=await db.prepare('SELECT payload,updated_at FROM studio_github_cache WHERE repository=?').bind(key).first();
  if (cached && Date.now()-cached.updated_at<freshFor) return json(withProduction(JSON.parse(cached.payload),env));
  async function read() {
    const {repository}=await publicRepository(repo,network);
    const pull=match[1]==='pull';
    const item=await githubGet(repository,(pull?'/pulls/':'/commits/')+match[2],network);
    const sha=pull?item.head?.sha:item.sha;
    if (!/^[a-f0-9]{40,64}$/i.test(sha)) throw new GitHubResponseError(404);
    const releaseSha=item.merged_at && /^[a-f0-9]{40,64}$/i.test(item.merge_commit_sha)?item.merge_commit_sha:sha;
    const [runs,release]=await Promise.all([
      githubGet(repository,'/commits/'+sha+'/check-runs?per_page=100',network).catch(()=>null),
      deployment(repository,releaseSha,network)
    ]);
    const checks=Array.isArray(runs?.check_runs)?runs.check_runs:[];
    const state=checks.some(c=>['failure','cancelled','timed_out','action_required','startup_failure'].includes(c?.conclusion))?'failed':
      checks.some(c=>['queued','in_progress','pending','requested','waiting'].includes(c?.status))?'running':
      checks.length && checks.every(c=>c?.status==='completed' && ['success','skipped','neutral'].includes(c.conclusion)) && checks.some(c=>c.conclusion==='success') &&
        runs.total_count===checks.length?'passed':'unknown';
    const result={repository,deployment:release,state,status:pull?parsePullRequests([item])[0]?.status:'commit',updatedAt:Date.now()};
    await db.prepare('INSERT OR REPLACE INTO studio_github_cache(repository,payload,updated_at) VALUES(?,?,?)')
      .bind(key,JSON.stringify(result),result.updatedAt).run();
    return result;
  }
  if (!inFlight.has(key)) inFlight.set(key,read().finally(()=>inFlight.delete(key)));
  try { return json(withProduction(await inFlight.get(key),env)); }
  catch (e) {
    if (e.status===404) return failure('Репозиторий, коммит или запрос на слияние не найден.',404);
    return failure(e instanceof GitHubResponseError?e.message:'Не удалось проверить ссылку GitHub.',503);
  }
}

export async function projectGitHubRoute(request,url,db,email,network=fetch,initialCreator='',env={}) {
  if (!['GET','POST'].includes(request.method)) return failure('Метод недоступен.',405);
  const studio=url.searchParams.get('studio'), projectId=url.searchParams.get('project');
  const access=studio && projectId && await getStudioAccess(db,studio,email,initialCreator);
  if (!access?.role || access.archived || access.hiddenModules.includes('projects')) return failure('Проекты этой студии недоступны.',403);
  const readProject=()=>db.prepare(`SELECT project.key AS project_index,
    json_extract(project.value,'$.githubRepository') AS repository FROM workspace_modules workspace
    LEFT JOIN json_each(workspace.payload,'$.projects') project
      ON CASE WHEN project.type='object' THEN json_extract(project.value,'$.id') END=?
    WHERE workspace.studio_id=? LIMIT 1`).bind(projectId,studio).first();
  // The initial demo workspace is generated in the browser until its first save.
  const row=await readProject();
  if (row && row.project_index===null) return failure('Проект не найден.',404);
  if (request.method==='GET') {
    const repository=githubRepository(row?.repository);
    if (!repository) return failure('К проекту пока не привязан репозиторий.',404);
    const ref=url.searchParams.get('ref');
    if (ref!==null && access.hiddenModules.includes('tasks')) return failure('Задачи отключены.',403);
    const result=await (ref!==null ? reference(db,repository,ref,network,env) :
      activity(db,repository,url.searchParams.get('refresh')==='1',network,env));
    if (!result.ok) return result;
    // The network read may be shared, but every caller needs a current grant.
    const [current,project]=await Promise.all([getStudioAccess(db,studio,email,initialCreator),readProject()]);
    if (!current?.role || current.archived || current.hiddenModules.includes('projects') ||
        (ref!==null && current.hiddenModules.includes('tasks'))) return failure('Доступ к разделу изменился.',403);
    if (githubRepository(project?.repository)!==repository) return failure('Репозиторий проекта изменился.',409);
    return result;
  }
  if (access.role==='viewer' || request.headers.get('origin')!==url.origin) return failure('У тебя нет доступа к настройке репозитория.',403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return failure('Ожидался JSON.',415);
  let input;
  try {
    const body=await request.text();
    if (body.length>1024) return failure('Адрес репозитория слишком длинный.',413);
    input=JSON.parse(body);
  } catch { return failure('Неверный формат данных.',400); }
  const repository=githubRepository(input?.repository);
  if (!repository) return failure('Укажи https://github.com/владелец/репозиторий или имя в формате владелец/репозиторий.',400);
  try { return json(await publicRepository(repository,network)); }
  catch (error) { return failure(error instanceof GitHubResponseError?error.message:'GitHub временно недоступен.',error.status ?? 503); }
}

// A new grant identifier is generated on each explicit re-link. Skills pin both
// the identifier and the canonical repository, never a project name alone.
export const repoGrantSql=`SELECT json_extract(p.value,'$.id') AS id,
  json_extract(p.value,'$.githubRepository') AS repository,
  json_extract(p.value,'$.githubMcp') AS grant_id
  FROM workspace_modules w,json_each(w.payload,'$.projects') p WHERE w.studio_id=?
  AND p.type='object' AND json_extract(p.value,'$.githubMcp') IS NOT NULL`;

export async function repoGrants(ctx) {
  if (ctx.access.hiddenModules.includes('projects')) return [];
  const {results}=await ctx.db.prepare(repoGrantSql).bind(ctx.access.id).all();
  return results.filter(r=>/^[a-f0-9-]{36}$/.test(r.grant_id) && r.repository && githubRepository(r.repository)===r.repository)
    .map(r=>({...r,key:'github:'+r.grant_id+':'+r.repository}));
}

export async function repositorySnapshot(ctx,grant) {
  const {db,env}=ctx;
  const network=env.network ?? fetch;
  // Do not return old data from a repository that has since gone private.
  const current=await publicRepository(grant.repository,network);
  if (current.repository!==grant.repository) return null;
  const response=await activity(db,current.repository,false,network,{},current);
  if (!response.ok) return null;
  const {repository,branch,commits,pulls,deployment:release,stale}=await response.json();
  if (stale) return null;
  return {repository,branch,commits:commits.slice(0,4).map(({sha,message})=>({sha,message})),
    pulls:pulls.slice(0,4).map(({number,title,status})=>({number,title,status})),
    vercel:release?{sha:release.sha,state:release.state,environment:release.environment}:null};
}
