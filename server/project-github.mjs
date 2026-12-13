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
    signal:AbortSignal.timeout(6000),
  });
  if (response.status===409 && path.startsWith('/commits?')) return [];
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

async function refreshActivity(db,repository,key,network) {
  const result=await publicRepository(repository,network);
  const [commits,pulls]=await Promise.all([
    githubGet(result.repository,'/commits?per_page=8',network),
    githubGet(result.repository,'/pulls?state=all&sort=updated&direction=desc&per_page=8',network),
  ]);
  if (!Array.isArray(commits) || !Array.isArray(pulls)) throw new GitHubResponseError(502);
  const entry={...result,commits:parseCommits(commits.slice(0,8)),pulls:parsePullRequests(pulls.slice(0,8)),updatedAt:Date.now()};
  await db.prepare(`INSERT INTO studio_github_cache (repository,payload,updated_at) VALUES (?,?,?)
    ON CONFLICT(repository) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at
    WHERE excluded.updated_at >= studio_github_cache.updated_at`).bind(key,JSON.stringify(entry),entry.updatedAt).run();
  return entry;
}

async function activity(db,repository,force,network) {
  const key=repository.toLowerCase();
  const row=await db.prepare('SELECT payload,updated_at FROM studio_github_cache WHERE repository=?').bind(key).first();
  const age=row?Date.now()-row.updated_at:Infinity;
  if (age < (force?refreshInterval:freshFor)) return json(JSON.parse(row.payload));
  if (!inFlight.has(key)) {
    inFlight.set(key,refreshActivity(db,repository,key,network).finally(()=>inFlight.delete(key)));
  }
  try { return json(await inFlight.get(key)); }
  catch (error) {
    if (error.status===404) {
      if (row) await db.prepare('DELETE FROM studio_github_cache WHERE repository=? AND updated_at=?').bind(key,row.updated_at).run();
      return failure(error.message,404);
    }
    if (row && age<=keepFor) return json({...JSON.parse(row.payload),stale:true});
    return failure(error instanceof GitHubResponseError?error.message:'GitHub временно недоступен.',503);
  }
}

async function reference(db,repo,ref,network) {
  const match=/^(pull|commit)\/(\d{1,9}|[a-f0-9]{7,40})$/i.exec(ref);
  if (!match || !(match[1]==='pull'?/^[1-9]\d{0,8}$/:/^[a-f0-9]{7,40}$/i).test(match[2])) return failure('Проверь ссылку GitHub.',400);
  const key=repo.toLowerCase()+'/'+ref;
  const cached=await db.prepare('SELECT payload,updated_at FROM studio_github_cache WHERE repository=?').bind(key).first();
  if (cached && Date.now()-cached.updated_at<freshFor) return json(JSON.parse(cached.payload));
  async function read() {
    const {repository}=await publicRepository(repo,network);
    const pull=match[1]==='pull';
    const item=await githubGet(repository,(pull?'/pulls/':'/commits/')+match[2],network);
    const sha=pull?item.head?.sha:item.sha;
    if (!/^[a-f0-9]{40,64}$/i.test(sha)) throw new GitHubResponseError(404);
    const runs=await githubGet(repository,'/commits/'+sha+'/check-runs?per_page=100',network).catch(()=>null);
    const checks=runs?.check_runs ?? [];
    const state=checks.some(c=>['failure','cancelled','timed_out','action_required','startup_failure'].includes(c.conclusion))?'failed':
      checks.some(c=>c.status!=='completed')?'running':
      checks.length && checks.every(c=>['success','skipped','neutral'].includes(c.conclusion)) && checks.some(c=>c.conclusion==='success') &&
        runs.total_count<=checks.length?'passed':'unknown';
    const result={repository,state,status:pull?parsePullRequests([item])[0]?.status:'commit',updatedAt:Date.now()};
    await db.prepare('INSERT OR REPLACE INTO studio_github_cache(repository,payload,updated_at) VALUES(?,?,?)')
      .bind(key,JSON.stringify(result),result.updatedAt).run();
    return result;
  }
  if (!inFlight.has(key)) inFlight.set(key,read().finally(()=>inFlight.delete(key)));
  try { return json(await inFlight.get(key)); }
  catch (e) { return failure('Не удалось проверить ссылку GitHub.',e.status || 503); }
}

export async function projectGitHubRoute(request,url,db,email,network=fetch,initialCreator='') {
  if (!['GET','POST'].includes(request.method)) return failure('Метод недоступен.',405);
  const studio=url.searchParams.get('studio'), projectId=url.searchParams.get('project');
  const access=studio && projectId && await getStudioAccess(db,studio,email,initialCreator);
  if (!access?.role || access.archived || access.hiddenModules.includes('projects')) return failure('Проекты этой студии недоступны.',403);
  const row=await db.prepare(`SELECT project.key AS project_index,
    json_extract(project.value,'$.githubRepository') AS repository FROM workspace_modules workspace
    LEFT JOIN json_each(workspace.payload,'$.projects') project
      ON CASE WHEN project.type='object' THEN json_extract(project.value,'$.id') END=?
    WHERE workspace.studio_id=? LIMIT 1`).bind(projectId,studio).first();
  // The initial demo workspace is generated in the browser until its first save.
  if (row && row.project_index===null) return failure('Проект не найден.',404);
  if (request.method==='GET') {
    const repository=githubRepository(row?.repository);
    if (repository && url.searchParams.has('ref')) {
      if (access.hiddenModules.includes('tasks')) return failure('Задачи отключены.',403);
      return reference(db,repository,url.searchParams.get('ref'),network);
    }
    return repository ? activity(db,repository,url.searchParams.get('refresh')==='1',network) :
      failure('К проекту пока не привязан репозиторий.',404);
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
