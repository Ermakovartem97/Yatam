import { materialPicker } from './plan-tools.js';
import { bindConnect, connectPanel } from './connect.js';
import { aiRequest } from './agents.js';
import { button, options } from './ui.js';

// Deliberately never persist API keys in browser storage, user profiles or exports.
const tabKeys=new Map();
document.addEventListener('connections-changed',()=>tabKeys.clear());
window.addEventListener('pagehide',()=>tabKeys.clear());

export function assistantPanel(extra='',task=false) {
  const body=`
      <div data-report class="day-answer" hidden></div>
      ${extra}
      ${task?'<div data-intent hidden role="group" aria-label="Результат поручения"><button type="button" aria-pressed="true">Ответ</button><button type="button" aria-pressed="false">План подзадач</button></div>':''}
      ${task?'<p class="meta" data-intent-help aria-live="polite"></p>':''}
      <label>Исполнитель<select data-agent disabled></select></label>
      ${task?'<p class="meta" data-device-note hidden></p>':''}
      <p class="meta agent-persona" data-instructions hidden></p>
      <label>${task?'Что передать исполнителю':'Текст запроса'}<textarea maxlength="6000" rows="${task?4:6}" placeholder="Напиши, с чем помочь"></textarea></label>
      ${task?materialPicker:''}
      <p class="meta" data-provider-note>Провайдер получит текст и инструкции агента. Убери секреты. Ответ увидишь только ты.</p>
      <div data-own-key hidden>
        <label data-key-field>Твой API-ключ<input type="password" data-provider-key autocomplete="off" maxlength="2048" placeholder="Ключ провайдера"></label>
        <label class="agent-check"><input type="checkbox" data-remember>Использовать в этой вкладке до перезагрузки</label>
        ${button('Забыть ключ','','data-forget hidden','quiet')}
        <p class="meta">Запрос оплачиваешь ты. Сервер Yatam передаст ключ провайдеру при отправке запроса. В базе ключ не сохраняется.</p>
      </div>
      <div class="actions">${button('Отправить запрос','','data-send disabled','primary')}<span class="meta" aria-live="polite" data-model></span>${button('Повторить','','data-retry-agents hidden','quiet')}</div>
      ${task?connectPanel:''}
      <div role="status" tabindex="-1" class="day-answer"></div>
      ${task?button('В черновик комментария','','data-to-comment hidden'):''}`;
  if (task) return `<section data-task-pane="ai" data-assistant hidden>${body}</section>`;
  return `<button type="button" class="button day-assist" disabled aria-haspopup="dialog">ИИ-помощник</button>
    <dialog data-assistant aria-labelledby="day-assistant-title">
      <div class="day-assistant-head"><h2 id="day-assistant-title">ИИ-помощник</h2><button type="button" class="text-btn" data-dismiss>Закрыть</button></div>
      <div class="day-assistant-body">${body}</div>
      <div class="assistant-setup" hidden><p>Для планирования дня подключи агента.</p>
        <button type="button" class="button primary" data-route="profile/agents">Мои агенты</button></div>
    </dialog>`;
}

export function bindAssistant(assistant,otherControls=[],form=null) {
  const panel=assistant;
  const visible=()=>form?!panel.hidden:panel.open;
  const setup=panel.querySelector('.assistant-setup');
  if (setup) {
    panel.querySelector('[data-dismiss]').onclick=()=>panel.close();
    setup.querySelector('button').onclick=()=>panel.close();
  }
  const prompt=panel.querySelector('textarea');
  const copy=panel.querySelector('[data-to-comment]');
  if (form) {
    const {title,description}=form.elements;
    prompt.value=['Предложи решение и шаги проверки для этой задачи.',title.value,description.value].filter(Boolean).join('\n');
    copy.onclick=()=>{
      const draft=form.querySelector('[data-comment-draft]');
      const text=answer.textContent;
      if (text.length>draft.maxLength && !confirm('В комментарий поместятся первые 2000 символов. Продолжить?')) return;
      if (draft.value.trim() && !confirm('Заменить текущий черновик комментария?')) return;
      draft.value=text.slice(0,draft.maxLength);
      draft.dispatchEvent(new Event('input',{bubbles:true}));
      form.querySelector('[data-task-tab=discussion]').click();
      draft.focus();
    };
  }
  const send=panel.querySelector('[data-send]');
  const model=panel.querySelector('[data-model]');
  const answer=panel.querySelector('[role=status]');

  const agentSelect=panel.querySelector('[data-agent]');
  const jobs=form && bindConnect(panel,form.dataset.id,prompt,answer,copy,agentSelect);
  const instructions=panel.querySelector('[data-instructions]');
  const own=panel.querySelector('[data-own-key]');
  const key=own.querySelector('[data-provider-key]');
  key.onkeydown=event=>{ if (event.key==='Enter') event.preventDefault(); };
  const remember=own.querySelector('[data-remember]');
  const forget=own.querySelector('[data-forget]');
  let selected,connection,keyId,credential,busy=false;
  function showKey() {
    const saved=tabKeys.has(keyId);
    own.hidden=!selected?.personal || Boolean(credential);
    own.querySelector('[data-key-field]').hidden=saved;
    remember.parentElement.hidden=saved;
    forget.hidden=!saved;
    key.value='';
    remember.checked=false;
  }
  forget.onclick=()=>{ tabKeys.delete(keyId); showKey(); key.focus(); };
  const retry=panel.querySelector('[data-retry-agents]');
  retry.onclick=loadAgents;
  async function loadAgents() {
    if (!visible()) { key.value=''; return; }
    if (busy) return;
    const returnFocus=document.activeElement===retry;
    if (setup) {
      setup.hidden=true;
      panel.querySelector('.day-assistant-body').hidden=false;
    }
    retry.hidden=true;
    connection=null;
    send.disabled=true;
    agentSelect.disabled=true;
    model.textContent='Проверяем подключения…';
    try {
      const [{agents,connections,self,credentials=[]},initial]=await Promise.all([aiRequest('agents'),jobs?.read()]);

      const available=agents.filter(a=>a.enabled);
      const defaultAvailable=connections.some(c=>c.alias==='default');
      if (setup && !available.length && !defaultAvailable) {
        panel.querySelector('.day-assistant-body').hidden=true;
        setup.hidden=false;
        return;
      }
      const entries=available.map(a=>[a.id,a.name+' · '+(a.personal?(a.editable?'Мой':'Поделились'):'Студия')]);
      if (defaultAvailable || (!form && !entries.length)) entries.unshift(['','Помощник студии']);
      if (form) entries.push(['connect','Yatam Connect']);
      const active=initial?.id?(initial.api?initial.agent:'connect'):agentSelect.value;
      agentSelect.innerHTML=options(Object.fromEntries(entries),active);
      let snapshot=initial;
      function choose() {
        const local=agentSelect.value==='connect';

        selected=available.find(a=>a.id===agentSelect.value);
        connection=local?null:selected?.personal?{provider:selected.connection,model:selected.personalModel}:connections.find(c=>c.alias===(selected?.connection || 'default'));
        credential=selected?.personal?credentials.find(c=>c.provider===connection.provider)?.revision:undefined;
        keyId=self+':'+connection?.provider;
        showKey();
        instructions.textContent=selected?.persona || '';
        instructions.hidden=!selected;
        const report=panel.querySelector('[data-report]');
        report.hidden=!selected?.report;
        report.textContent=selected?.report ? 'Сводка · '+selected.lastDay+'\n'+selected.report : '';
        model.textContent=connection?connection.provider+' · '+connection.model+(selected?.personal?' · Твой ключ':' · Платит студия')+' · Цена неизвестна':'Добавь личного агента в разделе «Мои агенты» или обратись к создателю студии.';
        send.disabled=!connection;
        jobs?.choose(local,available,snapshot);
        snapshot=null;
      }
      agentSelect.onchange=choose;
      agentSelect.disabled=false;
      choose();
    } catch (error) {
      model.textContent=error instanceof TypeError?'Нет связи со студией.':error.message;
      retry.hidden=false;
    }
    if (returnFocus && visible() && document.activeElement===document.body) (retry.hidden?agentSelect:retry).focus();
  }
  if (setup) {
    const trigger=panel.previousElementSibling;
    trigger.disabled=false;
    trigger.onclick=()=>{ panel.showModal(); loadAgents(); };
    panel.onclose=()=>{ key.value=''; };
  } else assistant.addEventListener('task-visibility',loadAgents);
  if (visible()) loadAgents();
  let uncertain=false;
  send.onclick=async()=>{
    if (!connection || busy) return;
    if (!prompt.value.trim()) return prompt.focus();
    const token=selected?.personal && !credential ? tabKeys.get(keyId) || key.value.trim() : undefined;
    if (selected?.personal && !credential && !token) { key.focus(); return; }
    if (uncertain && !confirm('Предыдущий запрос мог быть оплачен. Проверь журнал API. Начать новый запрос с возможным повторным списанием?')) return;
    uncertain=false;
    const restore=document.activeElement===send;
    const plan=jobs?.request();
    const keep=remember.checked;
    key.value='';
    busy=true;
    if (copy) copy.hidden=true;
    const controls=[...otherControls,...panel.querySelectorAll('[data-intent] button'),prompt,agentSelect,send,forget,key,remember];
    controls.forEach(control=>control.disabled=true);
    answer.textContent=plan?'Выполняется · план сохранится в задаче. Можно закрыть окно.':'Готовлю ответ…';
    const pending=plan && setTimeout(()=>{ if (panel.isConnected && visible()) jobs.refresh(); },900);
    const name=selected?.name || 'Помощник студии';
    try {
      const result=await aiRequest('assistant',{plan,requestId:plan?undefined:crypto.randomUUID(),source:panel.closest('.task-modal')?.dataset.id,model:connection.model,provider:connection.provider,
        agent:selected?.id,revision:selected?.revision,prompt:prompt.value,key:token,credential});
      if (token && keep && panel.isConnected) { tabKeys.set(keyId,token); showKey(); }
      if (plan) { clearTimeout(pending); await jobs.refresh(); return; }
      answer.textContent=name+'\n'+result.answer;
      if (copy) copy.hidden=false;
    } catch (error) {
      uncertain=error instanceof TypeError || error.uncertain;
      if (plan) { clearTimeout(pending); await jobs.refresh(); }
      if (!panel.hasAttribute('data-job-active')) answer.textContent=error instanceof TypeError?'Нет связи со студией. Проверь статус перед новым запуском.':error.message;
    }
    finally {
      clearTimeout(pending);
      busy=false;
      controls.forEach(control=>control.disabled=false);
      if (restore && visible() && [document.body,panel.closest('dialog')].includes(document.activeElement)) {
        const result=panel.querySelector('[data-review]:not([hidden]),[data-job-active] [data-refresh-code]:not([hidden])');
        (result || answer).focus();
      }
    }
  };
}
