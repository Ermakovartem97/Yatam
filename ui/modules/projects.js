import { data, lookup } from '../core/store.js';
import { viewState } from '../workspace/state.js';
import { badge, button, card, dueText, empty, esc, heading, rub, firstRecord } from '../core/ui.js';
import { actual, amounts, journalAmount, metrics, monthControl, projectOperations } from './finance.js';
import { contextFor } from '../core/navigation.js';
import { isModuleEnabled, projectSections } from '../core/modules.js';
import { resolvedRecord } from '../core/relations.js';
import { recordLinksPanel } from '../core/relation-panel.js';
import { mountGitHub, projectGitHub, refreshGitHub, saveGitHub, unlinkGitHub } from './project-github.js';
import { githubRepository } from '../core/github-repository.js';
import { canManageStudio, canWork } from '../core/studio-access.js';
import { projectSetupScreen } from './project-setup.js';

const stages = { development:'В разработке', live:'Запущен' };
const projectFields = {
  name:{label:'Название',required:true,wide:true,map:true},
  stage:{label:'Статус',default:'development',choices:stages},
  owner:{label:'Ответственный',map:true},
  due:{label:'Контрольная точка',type:'date'},
  description:{label:'Описание',type:'textarea',map:true},
  next:{label:'Следующий шаг',type:'textarea',map:true},
  trackerUrl:{label:'Ссылка на внешнюю доску',type:'url',wide:true},
};

function validateProject(values) {
  if (values.trackerUrl && !/^https?:\/\//i.test(values.trackerUrl)) return 'Ссылка на доску должна начинаться с https:// или http://.';
}

const roles = { front:'Фронтенд', back:'Бэкенд', ai:'AI API', payment:'Платежи', analytics:'Аналитика', other:'Другое' };

function projectTitle(id) { return lookup('projects',id)?.name ?? (id ? 'Проект' : 'Общее по студии'); }

function projectOptions() { return Object.fromEntries(data.projects.map(p=>[p.id,p.name])); }

function projectsPage() {
  if (!data.projects.length) return heading('Проекты','') + firstRecord({
    title:'Здесь будут проекты студии',description:'В карточке проекта собраны задачи, сервисы и репозиторий. Для начала хватит названия.',
    label:'Создать проект',action:canWork() && 'project',example:'Сайт студии',
    sample:`<div class="project-path"><span>В разработке</span><strong>Согласовать макет</strong><span>Запуск</span></div>`,
  });
  const visible = data.projects.filter(p=>!viewState.projectFilter || p.stage===viewState.projectFilter)
    .map(project=>resolvedRecord('projects',project));
  const filters=Object.entries({'':'Все проекты',...stages}).map(([id,label])=>`<button type="button" class="view-tab" aria-pressed="${viewState.projectFilter===id}" data-action="project-filter" data-id="${id}">${label}<span>${id ? data.projects.filter(p=>p.stage===id).length : data.projects.length}</span></button>`).join('');
  return heading('Проекты','',button('Новый проект','project','','primary')) +
    `<div class="view-tabs" role="group" aria-label="Статус проектов">${filters}</div>` +
    (visible.length ? `<div class="table-scroll project-index"><table><thead><tr><th>Проект</th><th>Статус</th><th>Ответственный</th><th>Следующий шаг</th><th>Срок</th></tr></thead><tbody>
      ${visible.map(project=>`<tr><td><button class="project-row-name" data-route="project/${esc(project.id)}"><span class="tile-icon" aria-hidden="true">${esc(project.name.charAt(0).toUpperCase())}</span><span>${esc(project.name)}${project.description?`<small>${esc(project.description)}</small>`:''}</span></button></td>
      <td>${badge(stages[project.stage],'status '+(project.stage==='live'?'green':'amber'))}</td><td>${esc(project.owner || '—')}</td><td class="project-next"><span>Следующий шаг</span>${esc(project.next || "Не указан")}</td><td>${project.due?dueText(project.due):'—'}</td></tr>`).join('')}
      </tbody></table></div>` : empty('Проектов с таким статусом пока нет.') + button('Показать все проекты','project-filter','data-id=""','quiet'));
}

function mapPage(project) {
  const financials=isModuleEnabled('finance');
  const nodes = data.services.filter(s=>s.project===project.id), current = nodes.find(s=>s.id===viewState.selectedService);
  const byParent = Map.groupBy(nodes, s=>s.parent);
  const byService = financials ? Map.groupBy(projectOperations(viewState.chosenMonth,project.id),t=>t.service) : new Map();
  const path = new Set();
  for (let cursor=current;cursor && !path.has(cursor.id);cursor=nodes.find(s=>s.id===cursor.parent)) path.add(cursor.id);
  const branch = (parent, ancestors = new Set()) => {
    const children = (byParent.get(parent) ?? []).filter(s=>!ancestors.has(s.id));
    if (!children.length) return '';
    return `<ul class="service-branches">${children.map(s=>{
      const {costs,revenue}=amounts(byService.get(s.id) ?? []);
      const highlighted=path.has(s.id);
      return `<li class="service-branch ${highlighted?'on-path':''}">
        <button class="service-node" data-action="select-service" data-id="${esc(s.id)}" aria-pressed="${current?.id===s.id}">
          <span class="service-node-role" data-service-role="${esc(s.role)}">${roles[s.role]}</span><strong>${esc(s.name)}</strong>
          ${revenue ? `<span class="service-amount"><span>Выручка</span> <b>${rub(revenue)}</b></span>` : ''}
          ${costs ? `<span class="service-amount"><span>Расходы</span> <b>${rub(costs)}</b></span>` : ''}
        </button>
        ${branch(s.id,new Set([...ancestors,s.id]))}
      </li>`;
    }).join('')}</ul>`;
  };
  const pathText = current ? [project.name,...[...path].reverse().map(id=>nodes.find(s=>s.id===id)?.name)].join(' → ') : '';
  const totals = financials && current && actual(viewState.chosenMonth,project.id,current.id);
  const detail = current ? `<p class="service-path">${esc(pathText)}</p>
    ${current.note ? `<p class="sub">${esc(current.note)}</p>`:''}
    ${/^https?:\/\//i.test(current.url) ? `<p class="sub"><a href="${esc(current.url)}" target="_blank" rel="noopener noreferrer">Открыть сервис</a></p>`:''}
    ${totals ? `<ul class="list service-detail">${[['Выручка','revenue'],['Расходы','costs'],['Выплаты','payout']].map(([label,key])=>
      `<li class="list-row"><div>${label}</div><strong>${journalAmount(totals[key],key,{project:project.id,service:current.id})}</strong></li>`).join('')}</ul>` : ''}` : empty(financials?'Выбери сервис на карте, чтобы увидеть его связи и суммы за месяц.':'Выбери сервис на карте, чтобы увидеть его связи.');
  return (financials ? `<div class="finance-filters">${monthControl()}</div>` + metrics(actual(viewState.chosenMonth,project.id),viewState.chosenMonth,project.id) : '') + `<div class="service-grid">${card('Связи проекта',
    nodes.length ? `<div class="service-map" tabindex="0" role="region" aria-label="Карта сервисов проекта"><div class="service-root">
      <div class="service-node root-node"><span class="service-node-role">Проект</span><strong>${esc(project.name)}</strong></div>${branch('')}
    </div></div>` : empty('Добавь сервис, чтобы построить карту.'),
    button('Добавить сервис','service',`data-project="${project.id}"`,'quiet'))}
    ${card(current?.name || 'Сведения о сервисе',detail, current ? button('Изменить','service',`data-id="${esc(current.id)}"`) : '')}</div>`;
}

function projectPage(p, tab) {
  const sections=projectSections();
  const task=data.tasks.find(item=>item.project===p.id);
  const service=data.services.find(item=>item.project===p.id);
  const repository=githubRepository(p.githubRepository);
  const tasksEnabled=Boolean(sections.tasks);
  const editable=canWork();
  const showStart=editable && (tab==='start' || !repository || !service || tasksEnabled && !task);
  if (!tab && editable && !task && !service && !repository) {
    tab='start';
    const url=new URL(location.href);
    url.hash='project/'+p.id+'/start';
    history.replaceState(null,'',url);
  }
  const visibleSections=Object.entries(sections).filter(([id])=>id!=='start' || showStart);
  const section=(tab!=='start' || showStart ? sections[tab] : undefined) ?? sections.map;
  const extra=section.create ? button(section.create.label,section.create.action,`data-project="${esc(p.id)}"`,'quiet') : '';
  return heading(p.name,p.description,badge(stages[p.stage],'status '+(p.stage==='live'?'green':'amber'))+button('Изменить','project',`data-id="${p.id}"`)+extra)
    + recordLinksPanel('projects',p.id)
    + (p.owner || p.due || p.next ? `<div class="filters">${p.owner ? `<span class="pill">${esc(p.owner)}</span>`:''}${p.due ? `<span class="pill">Контрольная точка · ${dueText(p.due)}</span>`:''}${p.next ? `<span class="meta">${esc(p.next)}</span>`:''}</div>`:'')
    + `<nav class="tabs" aria-label="Разделы проекта">${visibleSections.map(([id,entry])=>`<button class="tab ${section===entry?'active':''}" ${section===entry?'aria-current="page"':''} data-route="project/${esc(p.id)}/${id}">${esc(entry.title)}</button>`).join('')}</nav>`
    + (tab==='start' && showStart ? projectSetupScreen(p,{task,service,repository,tasksEnabled,canManage:canManageStudio()}) :
      section.render(p,contextFor(section.module)));
}

function serviceOptions(project) {
  return Object.fromEntries(data.services.filter(s=>s.project===project).map(s=>[s.id,s.name]));
}

function parentOptions(project, id) {
  const hasAncestor = service => {
    const seen=new Set();
    for (let cursor=service;cursor && !seen.has(cursor.id);cursor=lookup('services',cursor.parent)) {
      if (cursor.id===id) return true;
      seen.add(cursor.id);
    }
    return false;
  };
  return Object.fromEntries(data.services.filter(s=>s.project===project && !hasAncestor(s)).map(s=>[s.id,s.name]));
}

export { parentOptions, projectFields, projectOptions, projectTitle, roles, serviceOptions, validateProject };

export default {
  id:'projects', title:'Проекты', icon:'▱', routes:['project'],
  records:{
    collection:'projects',title:'name',route:record=>'project/'+record.id,fields:projectFields,
    insert(state,record) { state.projects.push(record); },
    validate:validateProject,
  },
  render(context,{page,id,tab}) {
    if (page!=='project') return projectsPage();
    const project=lookup('projects',id);
    return project ? projectPage(resolvedRecord('projects',project),tab)
      : heading('Проект недоступен','Этот проект больше не найден.', '<button class="button" data-route="projects">К проектам</button>');
  },
  shortcuts({page,id}) {
    const links=data.projects.slice(0,5);
    const current=page==='project' && lookup('projects',id);
    if (current && !links.some(item=>item.id===id)) links[4]=current;
    return {title:'К проектам',links:links.map(project=>({
      route:'project/'+project.id,label:resolvedRecord('projects',project).name,
      active:page==='project' && project.id===id,
    }))};
  },
  routeTitle({id}) { return id ? lookup('projects',id)?.name : undefined; },
  create:{label:'Проект',action:'project'},
  projectSections:{start:{title:'Начало работы',render:projectSetupScreen},map:{title:'Карта сервисов',render:mapPage},github:{title:'GitHub',render:projectGitHub}},
  actions:{'github-refresh':refreshGitHub,'github-unlink':unlinkGitHub},
  submit:saveGitHub,
  afterRender(root,{page,tab}) {
    if (page==='project' && tab==='github') mountGitHub(root);
  },
  search:()=>data.projects.map(project=>resolvedRecord('projects',project))
    .map(project=>({kind:'route',id:'project/'+project.id,label:project.name,detail:'Проект',context:project.description})),
};
