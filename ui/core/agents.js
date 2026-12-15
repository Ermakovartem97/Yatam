import { data as workspace } from './store.js';
import { personalCatalog, visibleProvider } from './connections.js';
import { button, esc, options } from './ui.js';
import { studioEndpoint } from './studio-directory.js';

export async function aiRequest(view,body) {
  const response=await fetch(studioEndpoint('/api/workspace')+'&view='+view,{cache:'no-store',...(body?{
    method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const result=await response.json().catch(()=>null);
  if (!response.ok || !result) throw new Error(result?.message || 'Нет ответа от студии.');
  return result;
}

export function agentsPanel(personal=false) {
  const title=personal?'Мои агенты':'ИИ-агенты';
  return `<section class="studio-team-section" data-agents="${personal?'personal':'studio'}" ${personal?'':'data-team-pane="agents" hidden'}>
    <h2>${title}</h2>
    <div data-agent-list></div><div data-agent-editor></div>
    <p role="status" class="meta"></p></section>`;
}

function accessLevel(agent) {
  if (agent.audience?.length || (!agent.personal && Array.isArray(agent.audience))) return 'selected';
  if (agent.personal) return agent.audience===null?'team':'private';
  return agent.managersOnly===0?'team':'managers';
}

function bindModels(form,agent,saved) {
  const provider=form.querySelector('[data-connection]');
  const choices=form.querySelector('[data-model-choice]');
  const search=form.querySelector('[data-model-search]');
  const manual=form.querySelector('[data-model-id]');
  const hint=form.querySelector('[data-model-hint]');
  function update() {
    const item=saved.find(c=>c.provider===provider.value);
    const models=item?.models ?? [];
    const current=provider.value===agent.connection?agent.personalModel:'';
    search.hidden=models.length<15;
    search.value='';
    manual.value=current || '';
    choices.hidden=!models.length;
    hint.textContent=item?(item.suggested?'Примерный список. Доступ проверится при запуске.':'Сохранённое подключение'):
      'Для выбора из списка добавь ключ в разделе «Подключения».';
    function filter() {
      const term=search.value.trim().toLowerCase();
      const matches=models.filter(id=>id.toLowerCase().includes(term));
      choices.innerHTML=options(Object.fromEntries(matches.map(id=>[id,id])),current,'Выбери модель')+
        '<option value="*">Ввести ID вручную</option>';
      if (!models.length || (current && !models.includes(current))) choices.value='*';
      else if (term && matches.length===1) choices.value=matches[0];
      manual.hidden=choices.value!=='*';
    }
    search.oninput=filter;
    choices.onchange=()=>{ manual.hidden=choices.value!=='*'; };
    filter();
  }
  provider.onchange=update;
  update();
  return ()=>manual.hidden?choices.value:manual.value.trim();
}

function editor(agent,{connections,providers,canSchedule},people,saved) {
  const personal=agent.personal;
  const choices=personal ? Object.fromEntries(providers.filter(p=>visibleProvider(p) || p===agent.connection).map(p=>[p,p+(saved.some(c=>c.provider===p)?' · подключён':'')])) :
    Object.fromEntries(connections.map(c=>[c.alias,c.alias+' · '+c.provider+' / '+c.model]));
  const alias=agent.connection || (personal?saved[0]?.provider || 'OpenRouter':connections[0]?.alias || 'default');
  if (!Object.hasOwn(choices,alias)) choices[alias]=alias+' · нет подключения';
  const rights={...(personal?{private:'Только я'}:{managers:'Создатель и администраторы'}),
    selected:personal?'Я и выбранные коллеги':'Руководители и выбранные коллеги',team:'Все с правом редактирования'};
  const level=accessLevel(agent);
  return `<div class="agent-fields">
    <label>Имя<input data-name maxlength="48" placeholder="Например, Лена · UX" value="${esc(agent.name)}"></label>
    <label>Персона и инструкции<textarea rows="5" data-persona maxlength="1800" placeholder="Ты UX-редактор. Проверь сценарий и предложи три улучшения с критериями проверки.">${esc(agent.persona)}</textarea></label>
    <p class="meta">Инструкции видны тем, кто запускает агента. Не вставляй ключи и пароли.</p>
    <div class="day-options">
      <label>${personal?'Провайдер':'Подключение'}<select data-connection>${options(choices,alias)}</select></label>
      ${personal?`<div class="agent-model">
        <label>Модель<input type="search" data-model-search placeholder="Поиск по моделям" autocomplete="off" hidden>
          <select aria-label="Модель" data-model-choice></select></label>
        <input aria-label="ID модели" data-model-id maxlength="160" placeholder="ID модели из API" autocomplete="off" hidden>
        <small class="meta" data-model-hint></small></div>`:''}
    </div>
    <div class="day-options">
      <label>Кто может запускать<select data-rights>${options(rights,level)}</select></label>
      <label>Состояние<select data-state>${options({off:'На паузе',on:'Активен'},agent.enabled?'on':'off')}</select></label>
    </div>
    <label>Запусков через API в час${personal?' на человека':' на студию'}<input type="number" min="0" max="30" data-hourly value="${agent.hourly??30}"></label>
    <div class="agent-people" data-people ${level==='selected'?'':'hidden'}>
      ${people.map(p=>`<label><input type="checkbox" value="${esc(p.id)}" ${agent.audience?.includes(p.id)?'checked':''}>${esc(p.name)} · ${esc(p.id.slice(0,6))}</label>`).join('') || '<span class="meta">Других участников с правом редактирования пока нет.</span>'}
    </div>
    ${personal?'<p class="meta">Каждый запускает агента через своё подключение. Ключ не передаётся коллегам.</p>':`
    <label>Режим<select data-mode ${canSchedule?'':'disabled'}>${options({manual:'По запросу',daily:'По запросу и раз в день'},agent.daily?'daily':'manual')}</select></label>
    <p class="meta">${canSchedule?'Один агент студии может готовить сводку в 9–10 утра по Москве. Передаются названия, сроки и высокий приоритет до 20 открытых задач. Сводка видна тем, кому разрешён запуск.':'Для расписания нужны права создателя и CRON_SECRET в Vercel.'} Агент не может менять записи.</p>`}
    <div class="actions">${button('Сохранить агента','','data-save-agent','primary')}${button('Отмена','','data-cancel-agent','quiet')}
      ${agent.id?button('Удалить','','data-remove-agent','quiet danger'):''}</div></div>`;
}

function controls({policy,runs},personal) {
  const limits=!personal && policy?`<section class="agent-section"><h3>Лимиты студии</h3><p class="meta">${policy.hourly} в час · расписание ${policy.automatic?'разрешено':'остановлено'}</p>
    <div class="agent-budget">
      <label>Запусков API в час<input data-budget type="number" min="0" max="30" value="${policy.hourly}"></label>
      <label><input data-auto type="checkbox" ${policy.automatic?'checked':''}> Разрешить запуск по расписанию</label>
      <p class="meta">0 отключает общий API. Учитываем и неудачные попытки. Денежный лимит задай у провайдера.</p>
      ${button('Сохранить лимит','','data-policy')}
    </div></section>`:'';
  return limits+(runs.length?`<section class="agent-section"><h3>Журнал API</h3><div class="usage-filters">
    <select data-usage-project aria-label="Проект">${options(Object.fromEntries((workspace?.projects || []).filter(p=>runs.some(r=>r.project===p.id)).map(p=>[p.id,p.name])),null,'Все проекты')}</select>
    <select data-usage-period aria-label="Период"><option value="30">30 дней</option><option value="7">7 дней</option><option value="1">За сутки</option></select>
    <select data-usage-kind aria-label="Результат"><option value="">Все запуски</option><option value="errors">Ошибки</option></select>
    </div><p data-usage-total class="meta"></p><div data-jobs></div></section>`:'' );
}

function bindUsage(list,{runs,agents}) {
  const filters=list.querySelector('.usage-filters');
  if (!filters) return;
  const show=()=>{
    const [project,period,kind]=filters.querySelectorAll('select');
    const since=Date.now()-Number(period.value)*86400000;
    const rows=runs.filter(r=>r.started>=since && (!project.value || r.project===project.value) &&
      (!kind.value || r.outcome && r.outcome!=='done'));
    const price=rows.length && rows.every(r=>r.cost!=null)?Number(rows.reduce((n,r)=>n+r.cost,0).toFixed(8))+' USD':'Нет данных';
    const tokens=rows.length && rows.every(r=>r.tokens!=null)?rows.reduce((n,r)=>n+r.tokens,0):'Нет данных';
    list.querySelector('[data-usage-total]').textContent='Запусков '+rows.length+' · Ошибок '+rows.filter(r=>r.outcome && r.outcome!=='done').length+
      ' · Токены · '+tokens+' · Стоимость · '+price;
    list.querySelector('[data-jobs]').innerHTML=usageRows(rows.slice(0,40),agents)+(rows.length>40?'<small>Показаны 40 последних запусков</small>':'');
  };
  filters.onchange=show;
  show();
}

function usageRows(rows,agents) {
  const labels={done:'Готово',key:'Ключ отклонён',budget:'Нет средств',model:'Нет модели',failed:'Ошибка',limit:'Лимит провайдера'};
  return rows.map(r=>{
    const task=workspace?.tasks.find(t=>t.id===r.task);
    const project=workspace?.projects.find(p=>p.id===r.project);
    const name=agents.find(a=>a.id===r.agent)?.name || (r.agent?'Агент':'Помощник');
    const date=new Date(r.started).toLocaleString('ru',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
    return `<div><span>${esc(name)} · ${esc(r.provider)} / ${esc(r.model)}</span>
      <span data-outcome="${esc(r.outcome)}">${labels[r.outcome] || 'Нет подтверждения'}</span>
      <small class="meta">${date}${r.scheduled?' · по расписанию':''} · ${r.duration==null?'—':r.duration+' мс'} · ${r.tokens??'—'} ток. · ${r.cost==null?'Нет данных':r.cost+' USD'} · ${esc(project?.name)}</small>
      ${task?`<button class="text-btn" data-action="task" data-id="${esc(task.id)}">${esc(task.title)}</button>`:''}</div>`;
  }).join('');

}

export function bindAgents(main) {
  main.addEventListener('panel-open',async event=>{
    const panel=event.target;
    if (!panel.matches('[data-agents]') || panel.dataset.loading || panel.querySelector('.agent-fields')) return;
    const personal=panel.dataset.agents==='personal';
    const list=panel.querySelector('[data-agent-list]');
    const form=panel.querySelector('[data-agent-editor]');
    const status=panel.querySelector('[role=status]');
    const errorText=e=>e instanceof TypeError?'Проверь подключение к студии.':e.message;
    async function refresh() {
      status.textContent='Загружаем агентов…';
      panel.dataset.loading='true';
      try {
        const [catalog,{people}]=await Promise.all([aiRequest('agents&log='+panel.dataset.agents),aiRequest('agent-people')]);
        const {connections,canSchedule}=catalog;
        const agents=catalog.agents.filter(a=>Boolean(a.personal)===personal && a.editable);
        const labels={private:'Только я',selected:'Выбранные коллеги',team:'Команда',managers:'Руководители'};
        list.innerHTML=`<ul class="studio-member-list">${agents.map(a=>`<li><div><strong>${esc(a.name)}</strong>
          <div class="meta">${a.daily?'Ежедневно':a.enabled?'Активен':'На паузе'} · ${labels[accessLevel(a)]} · ${esc(a.connection)} · ${a.hourly}/ч</div>
          <div class="meta">${(a.audience||[]).map(id=>esc(people.find(p=>p.id===id)?.name || (id===catalog.self?'Ты':'Нет доступа'))).join(', ')}</div></div>
          ${button('Изменить','','data-edit="'+a.id+'"','quiet')}</li>`).join('')}</ul>
          ${personal || connections.length?'':'<p class="meta">Подключений пока нет. Можно сохранить агента на паузе. Для запуска настрой AI_CONNECTIONS на сервере.</p>'}
          ${!agents.length?'<p class="agent-intro">Задай агенту роль и инструкции, затем выбери модель и реши, кто сможет поручать ему задачи.</p>':''}
          <div class="actions">${button('Создать агента','','data-edit=""','primary')}
          ${personal?'<button type="button" class="text-btn" data-route="profile/connections">Подключения</button>':''}</div>
          ${controls(catalog,personal)}`;
        bindUsage(list,catalog);
        const apply=list.querySelector('[data-policy]');
        if (apply) apply.onclick=async()=>{
          const field=list.querySelector('[data-budget]');
          if (!field.value || !field.reportValidity()) { status.textContent='Укажи от 0 до 30 запусков.'; return; }
          apply.disabled=true;
          try {
            await aiRequest('agents',{action:'policy',hourly:field.valueAsNumber,automatic:list.querySelector('[data-auto]').checked});
            await refresh();
            status.textContent='Настройки сохранены';
          } catch (e) { status.textContent=errorText(e); apply.disabled=false; }
        };
        status.textContent='';
        list.onclick=async e=>{
          const control=e.target.closest('[data-edit]');
          if (!control) return;
          const agent=agents.find(a=>a.id===control.dataset.edit) || {revision:0,personal,enabled:personal};
          let saved=[];
          if (personal) {
            status.textContent='Загружаем модели…';
            try {
              const data=await personalCatalog();
              if (data.ready) saved=data.saved.filter(c=>visibleProvider(c.provider) || c.provider===agent.connection);
              status.textContent='';
            } catch (e) { status.textContent=errorText(e); return; }
          }
          list.hidden=true;
          form.innerHTML=editor(agent,catalog,people,saved);
          const chosenModel=personal?bindModels(form,agent,saved):null;
          const field=key=>form.querySelector('[data-'+key+']');
          field('rights').onchange=()=>{field('people').hidden=field('rights').value!=='selected';};
          field('name').focus();
          form.onkeydown=ev=>{ if (ev.key==='Enter' && ev.target.matches('input')) ev.preventDefault(); };
          form.onclick=async ev=>{
            const target=ev.target.closest('button');
            if (!target || form.ariaBusy==='true') return;
            const remove=target.hasAttribute('data-remove-agent');
            if (remove && !confirm('Удалить агента «'+agent.name+'»?')) return;
            status.textContent='';
            if (!target.hasAttribute('data-cancel-agent')) {
              if (personal && !remove && !chosenModel()) { status.textContent='Выбери модель или введи её ID.'; return; }
              if (!remove && (!field('hourly').value || !field('hourly').reportValidity())) { status.textContent='Укажи от 0 до 30 запусков.'; return; }
              const level=field('rights').value;
              const audience=level==='selected'?[...field('people').querySelectorAll('input:checked')].map(el=>el.value):null;
              if (!remove && audience?.length===0) { status.textContent='Выбери хотя бы одного коллегу.'; return; }
              const daily=!personal && canSchedule && !remove && field('mode').value==='daily' && field('state').value==='on';
              if (agent.daily && !canSchedule && !remove && !confirm('Сохранение отключит расписание. Продолжить?')) return;
              if (daily && !confirm('Разрешить ежедневную передачу до 20 открытых задач провайдеру без предварительного просмотра? Это расходует бюджет подключения.')) return;
              form.ariaBusy='true';
              try {
                await aiRequest('agents',{id:agent.id,revision:agent.revision,remove,daily,personal,audience,shareTeam:level==='team',
                  personalModel:chosenModel?.(),hourly:field('hourly').valueAsNumber,
                  name:field('name').value,persona:field('persona').value,connection:field('connection').value,
                  enabled:field('state').value==='on',managersOnly:field('rights').value==='managers'});
              } catch (e) { status.textContent=errorText(e); return; }
              finally { form.ariaBusy='false'; }
              await refresh();
            }
            form.replaceChildren();
            list.hidden=false;
          };
        };
      } catch (e) { status.textContent=errorText(e); }
      finally { delete panel.dataset.loading; }
    }
    await refresh();
  },true);
}
