import { aiRequest } from '../core/agents.js';
import { personalCatalog } from '../core/connections.js';
import { entryTabs,bindEntryTabs,editorLink,esc,heading,options,routeLink, skeleton, loadError } from '../core/ui.js';
import { navigate,render } from '../core/navigation.js';
import { canWork } from '../core/studio-access.js';
import { previewRun } from './skill-review.js';

const presets=[
  ['plan','Планирование','Разбей цель на этапы. Для каждого укажи результат и риски.','Составь план запуска сайта за неделю.','этап, результат, риск'],
  ['ux','UX-проверка','Найди препятствия на пути пользователя. Для каждого предложи исправление и проверку.','После оплаты человека возвращает в пустую корзину. Оцени сценарий.','проблем, исправ, провер'],
  ['dev','Разработка','Предложи минимальное изменение кода, опиши риски, тесты и откат.','Как предотвратить двойную отправку формы?','тест, риск, откат'],
  ['create','Креативы','Предложи три разных варианта. Для каждого напиши заголовок и призыв к действию.','Придумай баннер для сервиса планирования.','заголовок, призыв']
].map(([id,name,instruction,question,expected])=>({id,name,instruction,question,expected}));

const cards=items=>`<div class="skill-cards">${items.map(s=>`<button type="button" data-route="skills/${esc(s.id)}">
  <small>${s.version?'Версия '+s.version:'Шаблон'}</small><strong>${esc(s.name)}</strong><span>${esc(s.instruction)}</span></button>`).join('')}</div>`;

function library({versions,templates}) {
  const mine=[...new Map([...versions].reverse().map(v=>[v.id,v])).values()].reverse();
  if (!mine.length && !templates.length) return `<div class="skill-start">
    <h2>Начать с шаблона</h2><button class="button" data-route="skills/new">Чистый лист</button></div>
    ${cards(presets)}
    <div class="editor-links">${routeLink('Мои агенты','profile/agents')}${routeLink('Подключения','profile/connections')}</div>`;
  return `<div class="skill-intro"><div><h2>Библиотека навыков</h2>
    <p>Выбери агента и документы, затем проверь запрос на примере.</p>
    ${routeLink('Подключения','profile/connections')}&emsp;${routeLink('Агенты','profile/agents')}</div>
    <button class="button primary" data-route="skills/new">Новый навык</button></div>
    ${mine.length?'<h3>Мои навыки</h3>'+cards(mine):''}
    <h3>Начать с шаблона</h3>${cards(presets)}
    ${templates.length?'<h3>От команды</h3>'+cards(templates):''}`;
}

function history(results) {
  if (!results.length) return '<p class="meta">Здесь появятся показатели после первого запуска.</p>';
  const versions=[...new Set(results.map(r=>r.version))];
  return versions.map(v=>{
    const rows=results.filter(r=>r.version===v);
    return `<section><h4>v${v} · Принято ${rows.filter(r=>r.accepted).length} из ${rows.length}</h4>
      ${rows.map(r=>`<div class="skill-row"><div>${esc(r.agent)} · ${esc(r.model)}
      <p class="meta">${r.review?'Правка':r.total?'Совпадения '+r.score+'/'+r.total:'Без критериев'} · ${(r.duration/1000).toFixed(2)} с · ${r.cost==null?'Цена неизвестна':r.cost+' USD'}</p></div>
      ${r.accepted?'Принято':r.review?'В документе':`<button class="button quiet" data-accept="${esc(r.id)}">Принять</button>`}</div>`).join('')}</section>`;
  }).join('');
}

function editor(s,data,agents,saved) {
  const examples=Object.fromEntries(presets.map(p=>[p.id,p.name]));
  const versions=data.versions.filter(v=>v.id===s.id);
  return `${routeLink('Все навыки','skills')}
    <div class="skill-layout"><form id="skill-editor" class="skill-pane skill-stack">
      <h2>${s.version?'Мой навык · v'+s.version:'Новый навык'}</h2>
      ${entryTabs('Инструкция','Материалы')}
      <section class="skill-stack" data-entry-pane="main">
      <label>Название<input name="name" required maxlength="60" value="${esc(s.name)}"></label>
      <label>Инструкция<textarea name="instruction" required maxlength="2400" rows="5" placeholder="Что сделать и в каком виде вернуть результат">${esc(s.instruction)}</textarea></label>
      <label ${agents.length?'':'hidden'}>Агент<select name="agent" required>${options(Object.fromEntries(agents.map(a=>[a.id,a.name])),s.agent,'Выбери агента')}</select></label>
      <div class="meta" data-persona></div>
      <div class="editor-links">${editorLink('Мои агенты','profile/agents')}${editorLink('Подключения','profile/connections')}</div>
      <label ${saved.length || s.provider?'':'hidden'}>Оплата запросов<select name="provider">${options(Object.fromEntries(saved.map(a=>[a.provider,'Мой ключ · '+a.provider])),s.provider,'Подключение агента')}</select></label>
      <label hidden>Модель<select name="model"></select></label>
      <p class="meta" data-health></p>
      </section>
      <section class="skill-stack" data-entry-pane="extra" hidden>
      <h3>Документы студии</h3>
      <div class="skill-docs">${data.documents.map(d=>`<label class="skill-check"><input type="checkbox" name="sources" value="${d.id}" ${s.sources?.includes(d.id)?'checked':''}>${esc(d.title)} · v${d.version}</label>`).join('') ||
      (data.documentsEnabled?editorLink('Опубликовать документ для студии','documents'):'Документы отключены. Сохранение сбросит выбор источников.')}</div>
      <p class="meta">Только чтение. До пяти документов, по 3 200 символов из каждого.</p>
      <label>GitHub и Vercel<select name="github">${options(Object.fromEntries(data.repositories.map(g=>[g.key,g.repository])),s.sources?.find(x=>x.startsWith('github:')),'Без репозитория')}</select></label>
      <p class="meta">${data.repositories.length?'Последние коммиты, PR и статус сборки. Проверь текст до отправки.':'Разреши чтение MCP в проекте на вкладке GitHub.'}</p>
      <label class="skill-check"><input type="checkbox" name="suggest" ${s.suggest?'checked':''}>Предлагать правки выделенного текста по @упоминанию</label>
      </section>
      <div class="editor-links">
      <button class="button primary" type="submit" ${agents.length?'':'disabled'}>${s.version?'Сохранить версию':'Сохранить навык'}</button>
      <button class="text-btn" type="button" data-reload-options>Обновить списки</button></div>
      <p role="alert" hidden></p>
    </form>
    <div class="skill-stack">
      <section class="skill-pane skill-stack"><h3>Проверка навыка</h3>
      <p class="meta" data-hint></p>
      <div class="skill-stack" data-test hidden>
        <label>Пример<select data-example>${options(examples,presets.find(p=>p.name===s.name)?.id)}</select></label>
        <label>Тестовая задача<textarea data-question rows="3" maxlength="1800"></textarea></label>
        <label>Ожидаемые слова или части слов через запятую<input data-expected></label>
        <button class="button primary" data-preview>Проверить подключение и запрос</button>
        <div data-answer role="status"></div>
        <button class="button quiet" data-share>Поделиться шаблоном</button>
        <p class="meta">Команде достанутся только название и инструкция.</p>
      </div></section>
      ${s.version?`<section class="skill-pane skill-stack"><h3>Результаты</h3><div data-skill-history>${history(data.results.filter(r=>r.skill===s.id))}</div></section>
      ${versions.length>1?`<section class="skill-pane"><h3>Версии инструкции</h3>${versions.slice(1).map(v=>`<section><h4>v${v.version}</h4><pre>${esc(v.instruction)}</pre>
        <button class="button" data-skill-restore="${v.version}">Вернуть только текст</button></section>`).join('')}</section>`:''}`:''}
    </div></div>`;
}

async function mount(panel,id) {
  const data=await aiRequest('skills');
  if (!panel.isConnected) return;
  if (!id) { panel.innerHTML=library(data); return; }
  const current=data.versions.find(s=>s.id===id);
  const preset=[...presets,...data.templates].find(p=>p.id===id);
  if (!current && !preset && id!=='new') { panel.innerHTML=library(data); return; }
  const s=current ?? {name:preset?.name,instruction:preset?.instruction,version:0};
  let catalog=await aiRequest('agents');
  if (!panel.isConnected) return;
  let agents=catalog.agents.filter(a=>a.enabled);
  let saved=catalog.credentials?.length?(await personalCatalog()).saved:[];
  if (!panel.isConnected) return;
  panel.innerHTML=editor(s,data,agents,saved);
  const get=selector=>panel.querySelector(selector);
  const form=get('form'),{agent,provider,model}=form.elements;
  bindEntryTabs(form);
  if (s.provider && !saved.some(x=>x.provider===s.provider)) {
    provider.add(new Option('Отключено · '+s.provider,s.provider,true,true));
  }
  function health() {
    const a=agents.find(a=>a.id===agent.value);
    get('[data-persona]').textContent=a?.persona || (agents.length?'':'Открой «Мои агенты» в новой вкладке. Создай или включи агента, вернись сюда и нажми «Обновить списки».');
    const payment=provider.value || (a?.personal?a.connection:'');
    const config=payment?saved.find(c=>c.provider===payment):catalog.connections.find(c=>c.alias===a?.connection);
    get('[data-health]').textContent=!a?'':!config?'Подключение недоступно. Проверь ключ.':
      payment?'Личное подключение · '+payment+' / '+(provider.value?model.value:a.personalModel):
        'Бюджет студии · '+config.provider+' / '+config.model;
  }
  function models(selected) {
    const list=saved.find(c=>c.provider===provider.value)?.models ?? [];
    model.innerHTML=options(Object.fromEntries(list.map(m=>[m,m])),selected ?? (s.provider===provider.value?s.model:''),'Выбери модель');
    model.closest('label').hidden=model.disabled=!provider.value;
    model.required=!!provider.value;
    health();
  }
  provider.onchange=()=>models();
  model.onchange=agent.onchange=health;
  models();
  const base={id:s.id,version:s.version};
  const error=get('[role=alert]');
  function warn(e) { error.hidden=false; error.textContent=e.message; error.scrollIntoView({block:'nearest'}); }
  function dirty(value) {
    get('[data-test]').hidden=value;
    get('[data-hint]').hidden=!value;
    get('[type=submit]').hidden=!value;
    for (const btn of panel.querySelectorAll('[data-skill-restore]')) btn.disabled=value;
  }
  dirty(!current);
  function hint() {
    const hint=get('[data-hint]');
    const docs=form.querySelectorAll('[name=sources]:checked').length;
    const source=[docs?'Документов — '+docs:'',form.elements.github.value?'GitHub и Vercel':''].filter(Boolean).join(', ');
    hint.innerHTML='<strong>'+esc(form.elements.name.value.trim() || 'Новый навык')+'</strong>'+
      '<span>'+esc(agent.value?agent.selectedOptions[0].textContent:'Агент не выбран')+'</span>'+
      '<span>'+esc(source || 'Без дополнительных материалов')+'</span>'+
      '<span>После сохранения можно проверить запрос на примере. Отправка агенту потребует подтверждения.</span>';
  }
  hint();
  form.oninput=()=>{dirty(true);hint();};
  get('[data-reload-options]').onclick=async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    error.hidden=true;
    try {
      const [next,materials]=await Promise.all([aiRequest('agents'),aiRequest('skills')]);
      const keys=next.credentials?.length?(await personalCatalog()).saved:[];
      if (!form.isConnected || form.inert) return;
      const values=new FormData(form);
      const sources=[...values.getAll('sources'),values.get('github')].filter(Boolean);
      catalog=next;
      saved=keys;
      agents=next.agents.filter(a=>a.enabled);
      const fresh=document.createElement('template');
      fresh.innerHTML=editor({...s,agent:agent.value,provider:provider.value,sources,suggest:values.has('suggest')},materials,agents,saved);
      const updated=fresh.content.querySelector('form');
      agent.innerHTML=updated.elements.agent.innerHTML;
      agent.closest('label').hidden=!agents.length;
      if (agents.length===1 && !agent.value) agent.value=agents[0].id;
      if (!provider.value || saved.some(c=>c.provider===provider.value)) provider.innerHTML=updated.elements.provider.innerHTML;
      provider.closest('label').hidden=!saved.length && !provider.value;
      get('[data-entry-pane=extra]').replaceChildren(...updated.querySelector('[data-entry-pane=extra]').childNodes);
      get('[type=submit]').disabled=!agents.length;
      models(values.get('model'));
      hint();
      if (agent.value!==values.get('agent') || sources.some(id=>!materials.documents.some(d=>d.id===id) && !materials.repositories.some(r=>r.key===id))) {
        agent.dispatchEvent(new Event('input',{bubbles:true}));
      }
      button.textContent='Списки обновлены';
      setTimeout(()=>button.textContent='Обновить списки',2000);
    } catch (e) { warn(e); }
    finally { button.disabled=false; }
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if (!agents.length || get('[type=submit]').hidden || form.inert || form.hasAttribute('data-studio-paused')) return;
    const values=new FormData(form);
    form.inert=true;
    try {
      const result=await aiRequest('skills',{...base,action:'save',name:values.get('name'),instruction:values.get('instruction'),
        agent:agent.value,sources:[...values.getAll('sources'),values.get('github')].filter(Boolean),suggest:values.has('suggest'),
        provider:provider.value || null,model:provider.value?model.value:null});
      delete form.dataset.studioDraft;
      if (panel.isConnected) current?render():navigate('skills/'+result.id);
    } catch (e) { warn(e); }
    finally { form.inert=false; }
  };
  if (!current) return;
  const example=get('[data-example]'),question=get('[data-question]'),expected=get('[data-expected]');
  example.onchange=()=>{
    const p=presets.find(p=>p.id===example.value);
    question.value=p.question;
    expected.value=p.expected;
  };
  example.onchange();
  if (matchMedia('(max-width:900px)').matches) get('[data-example]').focus();
  const results=data.results.filter(r=>r.skill===s.id);
  const refresh=()=>{ get('[data-skill-history]').innerHTML=history(results); };
  panel.onclick=async event=>{
    const btn=event.target.closest('button:not([data-route])');
    if (!btn || btn.form===form) return;
    const {accept,skillRestore:restore,share,preview}=btn.dataset;
    error.hidden=true;
    btn.disabled=true;
    try {
      if (accept) {
        await aiRequest('skills',{action:'accept',result:accept});
        results.find(r=>r.id===accept).accepted=true;
        refresh();
      } else if (restore && confirm('Создать версию с текстом v'+restore+'? Права и подключение сохранятся.')) {
        await aiRequest('skills',{...base,action:'restore',restore:Number(restore)});
        if (panel.isConnected) render();
      } else if (share!==undefined && confirm('Опубликовать для студии название и инструкцию? Проверь, что в тексте нет личных данных и ключей.')) {
        await aiRequest('skills',{...base,action:'publish'});
        btn.hidden=true;
        get('[data-answer]').insertAdjacentHTML('beforeend','<p>Шаблон доступен команде.</p>');
      } else if (preview!==undefined) {
        const terms=expected.value.split(',').map(t=>t.trim()).filter(Boolean);
        await previewRun(panel,{...base,question:question.value.trim(),expected:terms},(r,info)=>{
          get('[data-answer]').innerHTML=`<pre>${esc(r.answer)}</pre>${terms.map((t,i)=>esc((r.hits[i]?'✓ ':'− ')+t)).join(' · ')}`;
          results.unshift({...r,version:s.version,agent:agent.selectedOptions[0].textContent,
            model:info.model,score:r.hits.filter(Boolean).length,total:terms.length});
          refresh();
        });
      }
    } catch (e) { warn(e); }
    finally { btn.disabled=false; }
  };
}

export default {
  id:'skills',title:'Навыки',icon:'✧',
  render() {
    return heading('Навыки','')+'<section class="skill-space">'+(canWork()?skeleton('Открываю навыки…'):'Навыки доступны участникам с правом работы.')+'</section>';
  },
  afterRender(root,current) {
    const panel=root.querySelector('.skill-space:not(.flow-space)');
    if (panel && canWork()) mount(panel,current.id).catch(error=>loadError(panel,'навыки',error,render));
  }
};
