import { aiRequest } from '../core/agents.js';
import { studioAccess } from '../core/studio-access.js';
import { isModuleEnabled } from '../core/modules.js';
import { data } from '../core/store.js';
import { navigate,render } from '../core/navigation.js';
import { entryTabs,bindEntryTabs,editorLink,esc,heading,options,routeLink, skeleton, loadError } from '../core/ui.js';

const templates={
  week:['Итоги недели','Задачи, которые создали, изменили или обсудили за семь дней.'],
  silent:['Задачи без ответа','Открытые задачи, в которых пока нет комментариев.'],
  reply:['Новый ответ','Вернуться к задаче после следующего комментария.'],
  steps:['Подзадачи завершены','Вернуться, когда все шаги отмечены выполненными.']
};
const labels={on:'Включено',paused:'Пауза',stopped:'Остановлено',closed:'Отменено',running:'В работе',done:'Завершено'};
const days={'-1':'Ежедневно',1:'По понедельникам',2:'По вторникам',3:'По средам',4:'По четвергам',5:'По пятницам',6:'По субботам',0:'По воскресеньям'};
const date=t=>new Date(t).toLocaleString('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})+' UTC';
const zone='06:00–07:00 UTC · 09:00–10:00 МСК';
const title=c=>templates[c.trigger][0];
const action=(op,id,text,kind='')=>`<button type="button" class="button ${kind}" data-flow="${op}" data-id="${esc(id)}">${text}</button>`;
const sequence=c=>c.team.map((a,i)=>esc(a?.name || (i?'Редактор':'Аналитик'))).join(' · затем ');
const charges=c=>c.calls?`Бюджет студии · до ${c.calls} запросов · порог $${c.usd}`:'Без расходов · обработка внутри Yatam';
const ready=()=>studioAccess.role==='creator' && isModuleEnabled('tasks');
const picks=keys=>`<div class="flow-picks">${keys.map(k=>`<button data-route="flows/${k}">
  <small>${['week','silent'].includes(k)?'Расписание':'Событие'}</small><strong>${templates[k][0]}</strong><span>${templates[k][1]}</span></button>`).join('')}</div>`;

function draft(r) {
  const task=r.config.output==='task';
  return `<details class="flow-draft" data-run="${esc(r.run || r.id)}"><summary>${r.published?'Опубликовано':r.status==='review'?'Проверь вручную':'Черновик'} · ${task?'Задача':'Документ'}</summary>
    <pre>${esc(task?r.body.slice(0,1000):r.body)}</pre>
    ${task && r.body.length>1000?'<p class="meta">В описание войдут первые 1 000 символов, показанные выше.</p>':''}
    ${r.published?routeLink(task?'К задачам':'Открыть документ',task?'tasks':'documents/'+r.run):
      r.status==='review'?'':action('publish',r.run || r.id,task?'Создать задачу':'Опубликовать документ')}</details>`;
}

function item(r) {
  const c=r.config;
  const source=c.task?data.tasks.find(t=>t.id===c.task)?.title:c.project?data.projects.find(p=>p.id===c.project)?.name:'Все проекты';
  const live=['running','on','paused'].includes(r.state);
  const pause=r.state==='paused';
  return `<article class="skill-pane skill-stack">
    <div class="flow-line"><h3>${title(c)} · ${esc(source || 'Источник недоступен')}</h3>
      <span class="flow-state" data-state="${esc(r.state)}">${labels[r.state]}</span></div>
    <div>${sequence(c)} · ${charges(c)} · ${c.seconds} с</div>
    <div class="meta">${c.task?'Однократно':days[c.weekday]}${r.state==='on'?(r.next?' · Следующее окно с '+date(r.next):' · Ждём событие'):''}
      ${r.started?'<br>Последний запуск · '+date(r.started)+' · '+(r.cost==null?'Цена неизвестна':'$'+r.cost):''}</div>
    ${r.note?`<p role="status">${esc(r.note)}</p>`:''}
    ${r.body?draft(r):''}
    ${live?`<div class="actions">${pause && c.task && r.run?'':action(pause?'resume':'pause',r.id,pause?'Продолжить':'Пауза')}
    ${action('stop',r.id,'Остановить','quiet')}</div>`:''}</article>`;
}

function library(result) {
  if (!result.items.length && !result.drafts.length) return `<h2>Когда подготовить черновик?</h2>
    ${picks(['week','silent','reply','steps'])}
    <p class="meta">${result.cron?'Ежедневная проверка · '+zone:'События проверяются, пока открыта студия.'} Публикация вручную.</p>`;

  return `<div class="skill-intro"><div><h2>Сценарии студии</h2>
    <p>Выбери событие и команду. Результат останется черновиком до твоего решения.</p>
    ${result.cron?'Ежедневная проверка · '+zone:'События проверяются, пока открыта студия.'}</div>
    ${action('check','','Проверить события','primary')}</div>
    ${result.items.length?'<h3>Мои сценарии</h3>'+result.items.map(item).join(''):''}
    <h3>По расписанию</h3>${picks(['week','silent'])}
    <h3>Разовое ожидание</h3>${picks(['reply','steps'])}
    ${result.drafts.length?`<h3>Предыдущие черновики</h3>${result.drafts.map(r=>`<article class="skill-pane">${title(r.config)} · ${date(r.started)}${draft(r)}</article>`).join('')}`:''}`;
}

function editor(trigger,result) {
  const once=['steps','reply'].includes(trigger);
  const docs=isModuleEnabled('documents');
  const done=new Set(data.taskColumns?.filter(c=>c.done).map(c=>c.id) ?? ['done']);
  const available=data.tasks.filter(t=>!done.has(t.stage));
  const select=(name,label,values,value,placeholder)=>`<label>${label}<select name="${name}" required>${options(values,value,placeholder)}</select></label>`;
  const agents=Object.fromEntries(result.agents.map(a=>[a.id,a.name+' · '+a.provider+' / '+a.model]));
  const projects=isModuleEnabled('projects')?data.projects:[];
  return `${routeLink('Все сценарии','flows')}
    <div class="skill-layout"><form id="flow-editor" class="skill-pane skill-stack">
      <h2>${templates[trigger][0]}</h2>
      <p class="meta">${templates[trigger][1]}</p>
      ${entryTabs('Условия','Исполнители и лимиты')}
      <section class="skill-stack" data-entry-pane="main">
      ${once?select('task','Открытая задача',Object.fromEntries(available.map(t=>[t.id,t.title])),null,'Выбери задачу'):
        select('project','Какие задачи проверять',{all:'Все задачи студии',...Object.fromEntries(projects.map(p=>[p.id,p.name]))},null,'Выбери проект или всю студию')+
        select('weekday','Расписание',days,trigger==='week'?'5':'-1')}
      <p class="meta">${once?'Один запуск после события.':zone+'.'} ${result.cron?'':'Для запуска оставь студию открытой.'}</p>
      ${select('output','Что подготовить',{...(docs?{document:'Черновик документа'}:{}),task:'Черновик задачи'})}
      <fieldset class="flow-data"><legend>Дополнительно</legend>
        <label class="skill-check"><input type="checkbox" name="dates">Сроки</label>
        <label class="skill-check"><input type="checkbox" name="counts">Число комментариев</label>
      </fieldset>
      <p class="meta">${once?'Только выбранная задача':'Первые 40 задач'}. Описания и текст переписки не передаются.</p>
      </section>
      <section class="skill-stack" data-entry-pane="extra" hidden>
      ${select('first','Кто анализирует',{local:'Встроенный аналитик',...agents},'local')}
      ${select('steps','Обработка',{1:'Только анализ',2:'Анализ и редактура'},'2')}
      <div class="skill-stack" data-second>${select('second','Кто редактирует',{local:'Встроенный редактор',...agents},'local')}
      </div>
      <div class="editor-links">${editorLink('Агенты студии','profile/team')}
        <button type="button" class="text-btn" data-refresh-agents>Обновить список</button></div>
      <label>Время на все шаги, с<input type="number" name="seconds" value="30" min="1" max="45" required></label>
      <div class="skill-stack" data-paid hidden>
        ${result.automatic?'':'<p class="meta">Включи запуски по расписанию в настройках команды перед активацией.</p>'}
        <label>Максимум API-запросов за запуск<input name="calls" type="number" value="2" min="1" max="2" required></label>
        <label>Порог расходов за запуск, USD<input name="usd" type="number" min="0.001" max="100" step="0.001" value="0.10" required></label>
        <p class="meta">Цена известна после ответа. Последний запрос может превысить порог. При неизвестной цене сценарий встанет на паузу.</p>
      </div>
      </section>
      <div data-mobile-summary></div>
      <label class="skill-check" data-consent><input type="checkbox" name="share" required><span data-recipient></span></label>
      <button class="button primary" type="submit">Пробный запуск</button>
    </form>
    <section class="skill-pane skill-stack" data-sample aria-live="polite"></section></div>`;
}

function configure(panel,trigger,result,report) {
  const form=panel.querySelector('form'),fields=form.elements;
  bindEntryTabs(form);
  const requestId=crypto.randomUUID();
  const sample=panel.querySelector('[data-sample]');
  const multi=()=>fields.steps.value==='2';
  const paid=()=>fields.first.value!=='local' || multi() && fields.second.value!=='local';
  function reset() {
    form.querySelector('[data-second]').hidden=form.querySelector('[data-consent]').hidden=fields.share.disabled=!multi();
    form.querySelector('[data-paid]').hidden=fields.calls.disabled=fields.usd.disabled=!paid();
    fields.calls.max=fields.steps.value;
    if (Number(fields.calls.value)>Number(fields.steps.value)) fields.calls.value=fields.steps.value;
    const choice=field=>esc(field.selectedOptions[0]?.textContent || '');
    const source=fields.project || fields.task;
    form.querySelector('[data-recipient]').textContent='Передать только результат анализа. Получатель — '+fields.second.selectedOptions[0].textContent;
    sample.innerHTML=`<h3>Как сработает сценарий</h3>
      <dl class="flow-summary">
        <dt>Когда</dt><dd>${fields.weekday?choice(fields.weekday):trigger==='reply'?'После комментария':'После завершения подзадач'}</dd>
        <dt>Задачи</dt><dd>${source.value?choice(source):'Пока не выбраны'}</dd>
        <dt>Анализ</dt><dd>${choice(fields.first)}</dd>
        ${multi()?'<dt>Редактура</dt><dd>'+choice(fields.second)+'</dd>':''}
        <dt>Результат</dt><dd>${choice(fields.output)}</dd>
      </dl>
      <p class="meta">Пробный запуск бесплатный. Увидишь пример без обращения к ИИ. Сценарий включается отдельно.</p>
      ${paid()?'<p class="meta">После включения возможны расходы студии. Проверь лимиты перед запуском.</p>':''}`;
    form.querySelector('[data-mobile-summary]').innerHTML=sample.innerHTML;
    sample.classList.add('flow-preview');
    form.querySelector('[type=submit]').classList.add('primary');
  }
  reset();
  form.oninput=e=>{
    if (['first','second','steps'].includes(e.target.name)) fields.share.checked=false;
    reset();
  };
  form.querySelector('[data-refresh-agents]').onclick=async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    try {
      const next=await aiRequest('flows');
      if (!form.isConnected || form.inert) return;
      for (const select of [fields.first,fields.second]) {
        const previous=select.value;
        select.options.length=1;
        for (const a of next.agents) select.add(new Option(a.name+' · '+a.provider+' / '+a.model,a.id));
        if (next.agents.some(a=>a.id===previous)) select.value=previous;
      }
      fields.share.checked=false;
      reset();
    } catch (e) { report(e); }
    finally { button.disabled=false; }
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if (form.inert || form.hasAttribute('data-studio-paused')) return;
    const body={language:document.documentElement.lang,trigger,project:fields.project?.value==='all'?null:fields.project?.value,task:fields.task?.value,
      weekday:Number(fields.weekday?.value ?? -1),counts:fields.counts.checked,dates:fields.dates.checked,
      steps:Number(fields.steps.value),team:[fields.first.value,...(multi()?[fields.second.value]:[])],
      share:multi() && fields.share.checked,output:fields.output.value,seconds:Number(fields.seconds.value),
      calls:paid()?Number(fields.calls.value):0,usd:paid()?Number(fields.usd.value):0};
    form.inert=true;
    try {
      const {sample:text,config:c,next,rows}=await aiRequest('flows',{...body,action:'preview'});
      sample.classList.remove('flow-preview');
      form.querySelector('[type=submit]').classList.remove('primary');
      sample.innerHTML=`<h3>${sequence(c)}</h3><div>${charges(c)}</div>
        <p class="meta">${next?'Следующее окно с '+date(next):'Один раз после события'} · ${c.seconds} с</p>
        <strong>Данные для анализа · ${rows.length}</strong><ul class="sample-data">${rows.map(r=>`<li>${esc(r.title)}<span class="meta">${esc(r.stage)} · ${r.closed?'Завершена':'Открыта'}${r.due?' · до '+esc(r.due):''}${r.comments!=null?' · комментариев '+esc(r.comments):''}</span></li>`).join('') || '<li>Подходящих задач пока нет</li>'}</ul>
        <strong>Пример без API</strong><pre>${esc(text)}</pre>
        <p class="meta">Запуск автоматически при открытой студии или по расписанию сервера. Состав задач обновляется. ${paid()?'Данные уйдут выбранным провайдерам без повторного подтверждения.':''}</p>
        <button class="button primary" data-enable>Включить сценарий</button>`;
      const enable=sample.querySelector('[data-enable]');
      enable.onclick=async()=>{
        if (form.inert || form.hasAttribute('data-studio-paused')) return;
        form.inert=enable.disabled=true;
        try {
          await aiRequest('flows',{...body,action:'create',approved:c,requestId});
          delete form.dataset.studioDraft;
          if (panel.isConnected) navigate('flows');
        } catch (e) { report(e); }
        finally { form.inert=enable.disabled=false; }
      };
      enable.focus({preventScroll:true});
      sample.scrollIntoView({block:'start'});
    } catch (e) { report(e); }
    finally { form.inert=false; }
  };
}

async function mount(panel,trigger) {
  const result=await aiRequest('flows');
  if (!panel.isConnected) return;
  const editing=Object.hasOwn(templates,trigger);
  panel.innerHTML='<p role="alert" hidden></p>'+(editing?editor(trigger,result):library(result));
  function report(e) {
    const alert=panel.querySelector('[role=alert]');
    alert.hidden=false;
    alert.textContent=e.message;
    alert.scrollIntoView({block:'nearest'});
  }
  if (result.items.some(r=>r.state==='running') && !editing) {
    setTimeout(()=>{if (panel.isConnected && !panel.querySelector('details[open]')) render();},4000);
  }
  if (trigger && !editing) {
    const target=[...panel.querySelectorAll('[data-run]')].find(el=>el.dataset.run===trigger);
    if (target) { target.open=true; target.scrollIntoView({block:'center'}); }
  }
  if (editing) return configure(panel,trigger,result,report);
  panel.onclick=async e=>{
    const button=e.target.closest('[data-flow]');
    if (!button) return;
    const {flow:action,id}=button.dataset;
    if (action==='stop' && !confirm('Остановить сценарий без возобновления? Уже отправленный запрос может быть оплачен.')) return;
    if (action==='check' && result.items.some(r=>r.state==='on' && r.config.calls) &&
        !confirm('Выполнить наступившие сценарии с расходами по их настройкам?')) return;
    button.disabled=true;
    try {
      if (action==='check') {
        button.textContent='Проверяю…';
        setTimeout(()=>{if (panel.isConnected && button.disabled) render();},1200);
      }
      await aiRequest('flows',{action,id});
      if (panel.isConnected) render();
    } catch (e) { report(e); button.disabled=false; }
  };
}

export default {
  id:'flows',title:'Автоматизация',icon:'↻',
  render() {
    return heading('Автоматизация','')+`<section class="skill-space flow-space">${ready()?skeleton('Загружаю сценарии…'):
      studioAccess.role==='creator'?'Для сценариев включи модуль задач.':'Сценариями и расходами управляет создатель студии.'}</section>`;
  },
  afterRender(root,current) {
    const panel=root.querySelector('.flow-space');
    if (panel && ready()) mount(panel,current.id).catch(error=>loadError(panel,'автоматизацию',error,render));
  }
};
