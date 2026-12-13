import { releaseLine } from './release.js';
import { githubRepository } from '../core/github-repository.js';
import { lookup, persist } from '../core/store.js';
import { canWork } from '../core/studio-access.js';
import { studioEndpoint } from '../core/studio-directory.js';
import { badge, button, card, empty, esc } from '../core/ui.js';

const dates=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric'});
const updated=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const statuses={open:['Открыт','green'],draft:['Черновик',''],merged:['Слит','purple'],closed:['Закрыт','red']};
const githubUrl=repository=>'https://github.com/'+repository;
const external=(href,label,className='')=>`<a class="${className}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;

function repositoryForm(project,repository) {
  return `<form class="github-repository-form" data-module="projects" data-project="${esc(project.id)}">
    <label>Публичный репозиторий
      <input name="repository" required maxlength="180" value="${esc(repository)}" placeholder="владелец/репозиторий" spellcheck="false" autocapitalize="off">
    </label>
    <label class="github-grant"><input name="mcp" type="checkbox" ${project.githubMcp?'checked':''}>Разрешить чтение через MCP</label>
    <p class="meta">Участники смогут выбрать в навыках названия PR, сообщения коммитов и статус Vercel. Код и ключи не передаются.</p>
    <div class="github-controls">
      <button type="submit" class="button ${repository?'':'primary'}">${repository?'Сохранить':'Привязать'}</button>
      ${repository?button('Отвязать','projects:github-unlink','','quiet'):''}
    </div>
    <p class="meta github-feedback" role="status" hidden></p>
  </form>`;
}

export function projectGitHub(project) {
  const repository=githubRepository(lookup('projects',project.id)?.githubRepository);
  if (!repository) return card('Репозиторий',
    canWork()?repositoryForm(project,''):empty('К этому проекту пока не привязан репозиторий.'),'','github-setup');
  return `<section class="card github-connection">
    <div class="github-connection-head">
      <div><h2>${external(githubUrl(repository),repository)}</h2><p class="meta" data-github-meta>Публичный репозиторий</p></div>
      ${button('Обновить','projects:github-refresh','','quiet')}
    </div>
    <p class="meta">MCP · ${project.githubMcp?'Только чтение':'Выключен'}</p>
    ${canWork()?`<details class="github-settings"><summary>Настроить привязку</summary>${repositoryForm(project,repository)}</details>`:''}
  </section>
  <div data-github-activity="${esc(project.id)}" role="region" aria-label="Активность GitHub" aria-busy="true">
    <p class="empty" role="status">Загружаю активность GitHub…</p>
  </div>`;
}

const endpoint=id=>studioEndpoint('/api/project-github')+'&project='+encodeURIComponent(id);

async function request(url,body) {
  const response=await fetch(url,body?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  }:{cache:'no-store'});
  const result=await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(result.message || 'Не удалось получить данные из GitHub.');
  return result;
}

function activityRow(url,key,title,author,date,badgeHtml='') {
  return `<li class="github-activity-row">
    <div class="github-activity-main">${external(url,title,'github-activity-title')}
      <div class="github-activity-meta"><code>${esc(key)}</code>${author?`<span>${esc(author)}</span>`:''}
        ${date?`<time datetime="${esc(date)}">${esc(dates.format(new Date(date)))}</time>`:''}
      </div>
    </div>${badgeHtml}
  </li>`;
}

function activityPanel(result) {
  const repo=githubUrl(result.repository);
  const list=(items,message)=>items.length?`<ul class="github-activity-list">${items.join('')}</ul>`:empty(message);
  const commits=result.commits.map(item=>activityRow(repo+'/commit/'+item.sha,item.sha.slice(0,7),
    item.message || 'Коммит без сообщения',item.author,item.date));
  const pulls=result.pulls.map(item=>activityRow(repo+'/pull/'+item.number,'#'+item.number,
    item.title,item.author,item.date,badge(...statuses[item.status])));
  return `${releaseLine(result.deployment,result.repository)}<div class="github-activity-grid">
    ${card('Последние коммиты',list(commits,'В основной ветке пока нет коммитов.'),
      external(repo+'/commits/','Все коммиты','github-list-link'),'github-feed')}
    ${card('Пулл-реквесты',list(pulls,'У репозитория пока нет пулл-реквестов.'),
      external(repo+'/pulls','Все PR','github-list-link'),'github-feed')}
  </div>`;
}

async function loadActivity(root,force=false) {
  const target=root.querySelector('[data-github-activity]');
  if (!target || target.dataset.loading) return;
  const refresh=root.querySelector('[data-action="projects:github-refresh"]');
  target.dataset.loading='true';
  target.setAttribute('aria-busy','true');
  refresh.setAttribute('aria-disabled','true');
  refresh.textContent='Обновляю…';
  try {
    const result=await request(endpoint(target.dataset.githubActivity)+(force?'&refresh=1':''));
    if (!target.isConnected) return;
    root.querySelector('[data-github-meta]').textContent=[
      result.branch && 'Ветка '+result.branch,
      (result.stale?'Последние доступные данные':'Обновлено')+' '+updated.format(new Date(result.updatedAt)),
    ].filter(Boolean).join(' · ');
    target.innerHTML=activityPanel(result);
  } catch (error) {
    if (target.isConnected) target.innerHTML=`<p class="empty" role="status">${esc(error.message || 'Активность GitHub недоступна.')}</p>`;
  } finally {
    delete target.dataset.loading;
    target.setAttribute('aria-busy','false');
    refresh.removeAttribute('aria-disabled');
    refresh.textContent='Обновить';
  }
}

export async function saveGitHub(context,form,unlink=false) {
  if (!form || !canWork() || form.hasAttribute('aria-busy')) return;
  const projectId=form.dataset.project;
  const feedback=form.querySelector('.github-feedback');
  feedback.hidden=false;
  feedback.textContent=unlink?'Сохраняю…':'Проверяю репозиторий…';
  form.setAttribute('aria-busy','true');
  try {
    const previous=lookup('projects',projectId)?.githubRepository;
    const value=form.elements.repository.value.trim();
    const allow=form.elements.mcp.checked;
    const repository=unlink?'':previous && value===previous && !allow?previous:(await request(endpoint(projectId),{repository:value})).repository;
    if (!form.isConnected || form.hasAttribute('data-studio-paused') || !lookup('projects',projectId) || !canWork()) return;
    const saved=await persist(state=>{
      const project=state.projects.find(item=>item.id===projectId);
      if (repository && allow) {
        if (!project.githubMcp || project.githubRepository!==repository) project.githubMcp=crypto.randomUUID();
      } else delete project.githubMcp;
      if (repository) project.githubRepository=repository;
      else delete project.githubRepository;
    },!repository?'Репозиторий отвязан':previous===repository?'Настройки GitHub сохранены':'Репозиторий привязан',['projects']);
    if (saved && form.isConnected) context.refresh();
    else feedback.textContent='Привязка не сохранилась. Попробуй ещё раз.';
  } catch (error) {
    feedback.textContent=error.message || 'Не удалось проверить репозиторий.';
  } finally {
    form.removeAttribute('aria-busy');
  }
}

export const mountGitHub=root=>loadActivity(root);
export const refreshGitHub=context=>loadActivity(context.root,true);
export const unlinkGitHub=(context,control)=>saveGitHub(context,control.closest('form'),true);
