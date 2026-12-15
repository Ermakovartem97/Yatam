import { button, esc, options } from './ui.js';
import { icons } from './provider-icons.js';
import { visibleProvider } from './connections.js';
import { isModuleEnabled } from './modules.js';

export function accessLevel(agent) {
  if (agent.audience?.length || (!agent.personal && Array.isArray(agent.audience))) return 'selected';
  if (agent.personal) return agent.audience===null?'team':'private';
  return agent.managersOnly===0?'team':'managers';
}

function modelPicker(agent,{providers,connections},saved) {
  if (!agent.personal) {
    const aliases=Object.fromEntries(connections.map(c=>[c.alias,c.alias+' · '+c.provider]));
    const selected=agent.connection || connections[0]?.alias || 'default';
    if (!Object.hasOwn(aliases,selected)) aliases[selected]=agent.connection?selected+' · недоступно':'Нет подключений';
    return `<div class="agent-grid">
      <label>Подключение студии<select data-connection ${connections.length?'':'disabled'}>${options(aliases,selected)}</select></label>
      <div class="agent-fixed">Модель<strong data-studio-model></strong></div>
    </div><p class="meta" data-model-hint></p>`;
  }
  const selected=agent.connection || saved[0]?.provider || 'OpenRouter';
  return `<div class="agent-providers" role="group" aria-label="Провайдер">
    ${providers.filter(p=>visibleProvider(p) || p===agent.connection).map(p=>`<button type="button" data-provider-choice="${esc(p)}" aria-pressed="${p===selected}">
      ${icons[p] || ''}<span>${esc(p)}<small></small></span></button>`).join('')}
    </div>
    <div class="agent-model">
      <input type="search" aria-label="Поиск по моделям" data-model-search placeholder="Найти модель" autocomplete="off" hidden>
      <label data-choice-label>Модель<select data-model-choice></select></label>
      <label data-manual-label hidden>ID модели<input data-model-id maxlength="160" placeholder="Идентификатор из API провайдера" autocomplete="off"></label>
    </div>
    <div class="agent-key-note"><span class="meta" data-model-hint></span>
      <button type="button" class="text-btn" data-keys>Настроить ключ</button></div>`;
}

function editor(agent,catalog,people,saved) {
  const personal=agent.personal;
  const rights={...(personal?{private:'Только я'}:{managers:'Создатель и администраторы'}),
    selected:personal?'Я и выбранные коллеги':'Руководители и выбранные коллеги',team:'Все с правом редактирования'};
  const level=accessLevel(agent);
  const schedule=catalog.canSchedule && isModuleEnabled('tasks');
  return `<div class="agent-fields">
    <section><h3>Подключение и модель</h3>${modelPicker(agent,catalog,saved)}</section>
    <section><h3>Персона</h3>
      <label>Имя<input data-name maxlength="48" placeholder="Например, Марк" value="${esc(agent.name)}"></label>
      <label>Инструкции<textarea rows="4" data-persona maxlength="1800" placeholder="Ты редактор. Проверь текст для нового пользователя. Покажи три непонятных места и предложи замену для каждого.">${esc(agent.persona)}</textarea></label>
      <p class="meta">Укажи роль, задачу и формат ответа. Инструкции видны тем, кто запускает агента. Не вставляй ключи и пароли.</p>
    </section>
    <section><h3>Доступ и полномочия</h3>
      <label>Кто может запускать<select data-rights>${options(rights,level)}</select></label>
      <div class="agent-people" data-people ${level==='selected'?'':'hidden'}>
        ${people.map(p=>`<label><input type="checkbox" value="${esc(p.id)}" ${agent.audience?.includes(p.id)?'checked':''}>${esc(p.name)}${people.some(other=>other!==p && other.name===p.name)?' · '+esc(p.id.slice(0,6)):''}</label>`).join('') || '<span class="meta">Других участников с правом редактирования пока нет.</span>'}
      </div>
      <p class="meta">${personal?'Каждый использует свой ключ. Твой ключ остаётся личным.':'Запросы оплачивает студия.'} Агент может предложить ответ и план. Изменения в задаче применяет человек.</p>
      <div class="agent-grid">
        <label>Состояние<select data-state>${options({off:'На паузе',on:'Активен'},agent.enabled?'on':'off')}</select></label>
        <label>Запусков в час ${personal?'на человека':'на студию'}<input type="number" min="0" max="30" data-hourly value="${agent.hourly??30}"></label>
      </div>
      ${personal?'':`<label>Режим<select data-mode ${schedule?'':'disabled'}>${options({manual:'По запросу',daily:'По запросу и раз в день'},agent.daily?'daily':'manual')}</select></label>
        ${schedule?'':'<p class="meta">Расписание доступно создателю студии, когда включены задачи и настроен ежедневный запуск на сервере.</p>'}`}
      <p class="agent-outcome" aria-live="polite" data-outcome></p>
    </section>
    <div class="actions">${button('Сохранить агента','','data-save-agent','primary')}${button('Отмена','','data-cancel-agent','quiet')}
      ${agent.id?button('Удалить','','data-remove-agent','quiet danger'):''}</div></div>`;
}

function bindPersonal(form,agent,saved,field) {
  const choices=field('model-choice'),search=field('model-search'),manual=field('model-id');
  const providers=[...form.querySelectorAll('[data-provider-choice]')];
  let provider=providers.find(b=>b.ariaPressed==='true').dataset.providerChoice;
  const drafts=new Map([[agent.connection,agent.personalModel]]);
  const model=()=>choices.value==='*'?manual.value.trim():choices.value;
  function update() {
    const item=saved.find(c=>c.provider===provider);
    const models=item?.models ?? [];
    const current=drafts.get(provider) || '';
    for (const b of providers) {
      b.setAttribute('aria-pressed',String(b.dataset.providerChoice===provider));
      b.querySelector('small').textContent=saved.some(c=>c.provider===b.dataset.providerChoice)?'Подключён':'Без ключа';
    }
    search.hidden=models.length<15;
    search.value='';
    manual.value=current;
    field('choice-label').hidden=!models.length;
    field('model-hint').textContent=!item?'Добавь ключ для списка моделей или укажи ID и введи ключ при запуске.':
      item.suggested?'Список примерный. Доступ проверится при запуске.':'Для запуска будет использован сохранённый ключ.';
    const filter=()=>{
      const term=search.value.trim().toLowerCase();
      const matches=models.filter(id=>id.toLowerCase().includes(term));
      const selected=drafts.get(provider);
      choices.innerHTML=options(Object.fromEntries(matches.map(id=>[id,id])),selected,matches.length?'Выбери модель':'Нет совпадений')+
        '<option value="*">Ввести ID вручную</option>';
      if (!models.length || (!term && selected && !models.includes(selected))) choices.value='*';
      field('manual-label').hidden=choices.value!=='*';
    };
    search.oninput=filter;
    choices.onchange=()=>{
      field('manual-label').hidden=choices.value!=='*';
      drafts.set(provider,model());
      if (choices.value==='*') manual.focus();
    };
    filter();
  }
  for (const b of providers) b.onclick=()=>{
    drafts.set(provider,model());
    provider=b.dataset.providerChoice;
    update();
  };
  field('keys').onclick=()=>form.closest('form').querySelector('[data-profile-panel=connections]').click();
  update();
  return {connection:()=>provider,model,reload:items=>{
    drafts.set(provider,model());
    saved=items;
    update();
  }};
}

export function mountAgentEditor(form,agent,catalog,people,saved) {
  form.innerHTML=editor(agent,catalog,people,saved);
  const field=key=>form.querySelector('[data-'+key+']');
  const picker=agent.personal?bindPersonal(form,agent,saved,field):{connection:()=>field('connection').value};
  function update() {
    field('people').hidden=field('rights').value!=='selected';
    const paused=field('state').value==='off';
    let note='Запуск только по запросу. Перед отправкой можно проверить текст.';
    if (!agent.personal) {
      const item=catalog.connections.find(c=>c.alias===picker.connection());
      field('studio-model').textContent=item?.model || 'Нет модели';
      field('model-hint').textContent=item?'Модель задаётся в подключении студии.':'Сохрани агента на паузе. Для запуска попроси администратора сервера настроить подключение студии.';
      if (field('mode').value==='daily') {
        note='Один агент на студию. Ежедневно с 9 до 10 по Москве провайдер получит названия, сроки и приоритет до 20 открытых задач без просмотра. Сводку увидят те, кому разрешён запуск.';
        if (!catalog.policy?.automatic) note+=' Автозапуск отключён в лимитах студии.';
      }
      if (!catalog.policy?.hourly && catalog.policy) note='Запуски выключены в лимитах студии.';
    }
    if (!field('hourly').valueAsNumber) note='Нулевой лимит блокирует запуски через API.';
    if (paused) note='На паузе запуск недоступен.'+(agent.daily?' Расписание при сохранении отключается.':'');
    if (field('outcome').textContent!==note) field('outcome').textContent=note;
  }
  form.oninput=()=>{
    form.querySelector('.agent-error')?.remove();
    update();
  };
  update();
  form.querySelector('[aria-pressed=true],[data-connection]')?.focus({preventScroll:true});
  return picker;
}
