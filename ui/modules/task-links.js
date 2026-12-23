import { releaseLine } from './release.js';
import { githubRepository } from '../core/github-repository.js';
import { data } from '../core/store.js';
import { esc,options } from '../core/ui.js';
import { isModuleEnabled } from '../core/modules.js';
import { studioEndpoint } from '../core/studio-directory.js';

const repository=id=>isModuleEnabled('projects') && githubRepository(data.projects.find(p=>p.id===id)?.githubRepository);
export function blocker(task) {
  const other=task.blockedBy && data.tasks.find(t=>t.id===task.blockedBy);
  if (!other) return null;
  return (data.taskColumns?.find(c=>c.id===other.stage)?.done ?? other.stage==='done')?null:other;
}

export function linkFields(task,project) {
  const blocked=Object.fromEntries(data.tasks.filter(t=>t.id!==task.id).map(t=>[t.id,t.title]));
  const repo=repository(project);
  return `<section class="task-detail-section" data-task-links><h3>Зависимости${isModuleEnabled('projects')?' и GitHub':''}</h3>
    <label>Для начала нужно завершить<select name="blockedBy">${options(blocked,task.blockedBy,'Нет зависимости')}</select></label>
    ${isModuleEnabled('projects')?`<div class="git-fields"><p class="meta" data-repository>${esc(repo || 'Привяжи публичный репозиторий в проекте.')}</p>
      <label>Пулл-реквест<input name="pullRef" placeholder="#42 или URL" maxlength="260" value="${esc(task.pullRef)}"></label>
      <label>Коммит<input name="commitRef" placeholder="SHA или URL" maxlength="300" value="${esc(task.commitRef)}"></label>
      <button type="button" class="button quiet" data-pick-git>Выбрать из GitHub</button>
      <div data-git-options aria-live="polite"></div></div>`:''}</section>`;
}

export function validateLinks(values,id) {
  const visited=new Set([id]);
  let next=values.blockedBy;
  while (next) {
    if (visited.has(next)) return 'Задачи не могут блокировать друг друга по кругу.';
    visited.add(next);
    next=data.tasks.find(t=>t.id===next)?.blockedBy;
  }
  if (!('pullRef' in values)) return;
  const repo=repository(values.project);
  for (const [field,path,pattern] of [['pullRef','pull',/^[1-9]\d{0,8}$/],['commitRef','commit',/^[a-f0-9]{7,40}$/i]]) {
    if (!values[field]) continue;
    if (!repo) return 'Для ссылок GitHub выбери проект с публичным репозиторием.';
    const prefix='https://github.com/'+repo+'/'+path+'/';
    const raw=values[field];
    const ref=raw.toLowerCase().startsWith(prefix.toLowerCase())?raw.slice(prefix.length).replace(/\/$/,''):raw.replace(/^#/,'');
    if (!pattern.test(ref)) return 'Проверь номер PR, SHA и репозиторий '+repo+'.';
    values[field]=ref;
  }
  const old=data.tasks.find(t=>t.id===id);
  if (old?.refRepo && old.refRepo!==repo && (old.pullRef && old.pullRef===values.pullRef || old.commitRef && old.commitRef===values.commitRef))
    return 'Изменился репозиторий. Удали прежние ссылки перед переносом.';
  values.refRepo=values.pullRef || values.commitRef?repo:'';
}

export function taskSignals(task) {
  const b=blocker(task),repo=task.refRepo && repository(task.project);
  const refs=[];
  if (repo && repo===task.refRepo) {
    if (/^[1-9]\d{0,8}$/.test(task.pullRef)) refs.push(['pull/'+task.pullRef,'PR #'+task.pullRef]);
    if (/^[a-f0-9]{7,40}$/i.test(task.commitRef)) refs.push(['commit/'+task.commitRef,task.commitRef.slice(0,7)]);
  }
  if (!b && !refs.length) return '';
  return `<div class="task-signals">${b?`<span title="${esc(b.title)}">Ждёт · ${esc(b.title)}</span>`:''}
    ${refs.map(([ref,label])=>`<a href="https://github.com/${esc(repo)}/${ref}" target="_blank" rel="noopener noreferrer"
      data-ref="${ref}" data-project="${esc(task.project)}">${label}<small></small></a>`).join('')}</div>`;
}

const states={passed:'проверки пройдены',running:'проверка идёт',failed:'ошибка проверки',unknown:'нет данных'};
const statuses={open:'открыт',draft:'черновик',merged:'слит',closed:'закрыт'};
const pending=new Map();
export function checkRefs(root) {
  for (const link of root.querySelectorAll('a[data-ref]:not([data-checked])')) {
    link.dataset.checked='';
    const url=studioEndpoint('/api/project-github')+'&project='+encodeURIComponent(link.dataset.project)+'&ref='+encodeURIComponent(link.dataset.ref);
    if (!pending.has(url)) pending.set(url,fetch(url).then(r=>r.ok?r.json():{missing:r.status===404}).catch(()=>({})).finally(()=>pending.delete(url)));
    pending.get(url).then(({status,state,deployment,repository,missing})=>{
      if (!link.isConnected || repository && !link.href.startsWith('https://github.com/'+repository+'/')) return;
      link.querySelector('small').textContent=' · '+[statuses[status],states[state] || (missing?'ссылка недоступна':'нет связи')].filter(Boolean).join(' · ');
      link.dataset.check=state || 'unknown';
      const signals=link.closest('.task-signals');
      if (deployment && !signals.querySelector('[data-sha="'+deployment.sha+'"]')) {
        const html=releaseLine(deployment,repository,!link.closest('.task-modal'));
        if (html) signals.insertAdjacentHTML('beforeend','<div class="release-wrap" data-sha="'+deployment.sha+'">'+html+'</div>');
      }
    });
  }
}

export function bindPicker(form) {
  const button=form.querySelector('[data-pick-git]');
  if (!button) return;
  const panel=form.querySelector('[data-git-options]');
  const fields=form.elements;
  fields.project.addEventListener('change',()=>panel.replaceChildren());
  button.onclick=async()=>{
    const id=fields.project.value,repo=repository(id);
    if (!repo) { panel.textContent='Выбери проект с привязанным репозиторием в дополнительных полях.'; return; }
    button.disabled=true;
    panel.textContent='Читаю GitHub…';
    try {
      const response=await fetch(studioEndpoint('/api/project-github')+'&project='+encodeURIComponent(id));
      const result=await response.json();
      if (id!==fields.project.value) return;
      if (!response.ok || repo!==result.repository) throw Error(result.message || 'Репозиторий изменился.');
      const picks=(key,items,title)=>items.length?`<label>${title}<select data-fill="${key}">${options(Object.fromEntries(items),null,'Выбери из последних')}</select></label>`:'';
      panel.innerHTML=picks('pullRef',result.pulls.map(p=>[p.number,'#'+p.number+' · '+p.title]),'Пулл-реквесты')+
        picks('commitRef',result.commits.map(c=>[c.sha,c.sha.slice(0,7)+' · '+c.message]),'Коммиты') || 'Пока нет коммитов и PR.';
      panel.onchange=e=>{
        const target=fields.namedItem(e.target.dataset.fill);
        if (!target || !e.target.value) return;
        target.value=e.target.value;
        target.dispatchEvent(new Event('input',{bubbles:true}));
      };
    } catch (e) { panel.textContent=e.message; }
    finally { button.disabled=false; }
  };
}
