import { accessLevel, mountAgentEditor } from './agent-editor.js';
import { data as workspace } from './store.js';
import { personalCatalog, visibleProvider } from './connections.js';
import { button, esc, options } from './ui.js';
import { studioEndpoint } from './studio-directory.js';

export async function aiRequest(view,body) {
  const response=await fetch(studioEndpoint('/api/workspace')+'&view='+view,{cache:'no-store',...(body?{
    method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const result=await response.json().catch(()=>null);
  if (!response.ok || !result) {
    const error=new Error(result?.message || 'Нет ответа от студии.');
    error.uncertain=result?.registered ?? (!result || response.status>=500);
    throw error;
  }
  return result;
}

export function agentsPanel(personal=false) {
  const title=personal?'Мои агенты':'ИИ-агенты';
  return `<section class="studio-team-section" data-agents="${personal?'personal':'studio'}" ${personal?'':'data-team-pane="agents" hidden'}>
    <h2>${title}</h2>
    <div data-agent-list></div><div data-agent-editor></div>
    <p role="status" class="meta"></p></section>`;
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
    const priced=rows.filter(r=>r.cost!=null);
    const unknown=rows.length-priced.length;
    const total=Number(priced.reduce((n,r)=>n+r.cost,0).toFixed(8));
    const price=priced.length?total+' USD'+(unknown?' по известным ценам':''):'Нет данных';
    const tokens=rows.length && rows.every(r=>r.tokens!=null)?rows.reduce((n,r)=>n+r.tokens,0):'Нет данных';
    list.querySelector('[data-usage-total]').textContent='Запусков '+rows.length+' · Ошибок '+rows.filter(r=>r.outcome && r.outcome!=='done').length+
      ' · Токены · '+tokens+' · Стоимость · '+price+(unknown?' · Без цены '+unknown:'');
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
  document.addEventListener('connections-changed',async()=>{
    const editor=main.querySelector('[data-agents=personal] [data-agent-editor]');
    if (!editor?.querySelector('.agent-fields')) return;
    try { editor.picker?.reload((await personalCatalog()).saved); }
    catch { editor.closest('[data-agents]').querySelector('[role=status]').textContent='Не удалось обновить модели. Открой редактор заново.'; }
  });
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
          <div class="meta">${a.daily?'Ежедневно':a.enabled?'Активен':'На паузе'} · ${labels[accessLevel(a)]} · ${esc(a.connection==='default' && !a.personalModel && !connections.some(c=>c.alias===a.connection)?'Без подключения':a.connection+' · '+(a.personalModel || connections.find(c=>c.alias===a.connection)?.model || 'Нет модели'))} · ${a.hourly}/ч</div>
          <div class="meta">${(a.audience||[]).map(id=>esc(people.find(p=>p.id===id)?.name || (id===catalog.self?'Ты':'Нет доступа'))).join(', ')}</div></div>
          ${button('Изменить','','data-edit="'+a.id+'"','quiet')}</li>`).join('')}</ul>
          ${personal || connections.length?'':'<p class="meta">Подключений пока нет. Можно сохранить агента на паузе. Для запуска настрой AI_CONNECTIONS на сервере.</p>'}
          ${!agents.length?'<p class="agent-intro">Выбери подключение, опиши роль агента и реши, кто сможет поручать ему задачи.</p>':''}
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
          const picker=mountAgentEditor(form,agent,catalog,people,saved);
          form.picker=picker;
          const field=key=>form.querySelector('[data-'+key+']');
          function invalid(key,message) {
            const input=field(key);
            const error=document.createElement('span');
            error.className='agent-error meta';
            error.setAttribute('role','alert');
            error.textContent=message;
            input.closest('label').after(error);
            input.focus();
          }
          form.onkeydown=ev=>{ if (ev.key==='Enter' && ev.target.matches('input')) ev.preventDefault(); };
          form.onclick=async ev=>{
            const target=ev.target.closest('button');
            if (!target?.matches('[data-save-agent],[data-cancel-agent],[data-remove-agent]') || form.ariaBusy==='true') return;
            const remove=target.hasAttribute('data-remove-agent');
            if (remove && !confirm('Удалить агента «'+agent.name+'»?')) return;
            status.textContent='';
            form.querySelector('.agent-error')?.remove();
            if (!target.hasAttribute('data-cancel-agent')) {
              if (!remove) {
                if (personal && !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(picker.model())) {
                  return invalid(field('manual-label').hidden?'model-choice':'model-id','Выбери модель или укажи её ID без пробелов.');
                }
                if (!personal && field('state').value==='on' && !connections.some(c=>c.alias===picker.connection())) {
                  return invalid('state','Для запуска нужно подключение студии. Сохрани на паузе.');
                }
                for (const key of ['name','persona']) {
                  if (!field(key).value.trim()) {
                    return invalid(key,key==='name'?'Дай агенту имя.':'Опиши роль и задачу агента.');
                  }
                }
              }
              if (!remove && (!field('hourly').value || !field('hourly').validity.valid)) return invalid('hourly','Укажи от 0 до 30 запусков.');
              const level=field('rights').value;
              const audience=level==='selected'?[...field('people').querySelectorAll('input:checked')].map(el=>el.value):null;
              if (!remove && audience?.length===0) return invalid('rights','Выбери хотя бы одного коллегу или измени доступ.');
              const daily=!personal && canSchedule && !remove && !field('mode').disabled && field('mode').value==='daily' && field('state').value==='on';
              if (agent.daily && !daily && !remove && !confirm('Сохранение отключит расписание. Продолжить?')) return;
              if (daily && !confirm('Разрешить ежедневную передачу до 20 открытых задач провайдеру без предварительного просмотра? Это расходует бюджет подключения.')) return;
              form.ariaBusy='true';
              try {
                await aiRequest('agents',{id:agent.id,revision:agent.revision,remove,daily,personal,audience,shareTeam:level==='team',
                  personalModel:picker.model?.(),hourly:field('hourly').valueAsNumber,
                  name:field('name').value,persona:field('persona').value,connection:picker.connection(),
                  enabled:field('state').value==='on',managersOnly:field('rights').value==='managers'});
              } catch (e) { status.textContent=errorText(e); return; }
              finally { form.ariaBusy='false'; }
              await refresh();
            }
            if (!status.textContent && target.hasAttribute('data-save-agent')) status.textContent='Агент сохранён.';
            form.replaceChildren();
            form.picker=null;
            list.hidden=false;
            (control.isConnected?control:list.querySelector('[data-edit=""]'))?.focus();
          };
        };
      } catch (e) { status.textContent=errorText(e); }
      finally { delete panel.dataset.loading; }
    }
    await refresh();
  },true);
}
