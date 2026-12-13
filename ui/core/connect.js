import { aiRequest } from './agents.js';
import { button, options } from './ui.js';

export const connectPanel=`<div data-connect hidden>
  <div data-target>
    <label>Компьютер<select data-computer></select></label>
    <label data-persona>Инструкции агента<select data-runner></select></label>
    <div data-program role="group" aria-label="Программа на компьютере">
      <button type="button" data-engine="codex" aria-pressed="true">Codex<small>ChatGPT</small></button>
      <button type="button" data-engine="opencode" aria-pressed="false" hidden>OpenCode<small>DeepSeek Flash Free</small></button>
    </div>
    <p class="meta" data-preview></p>
    <p class="meta" data-help></p>
  </div>
  <div class="actions">
    ${button('Создать код','','data-create-code','primary')}
    ${button('Скопировать код','','data-copy-code hidden')}
    ${button('Обновить статус','','data-refresh-code')}
    ${button('Отменить','','data-cancel-code hidden')}
  </div>
  <div data-state class="day-answer" aria-live="polite"></div>
  <details data-job-log hidden>
    <summary>История заданий</summary>
    <div data-jobs></div>
    <small class="meta">Только твои задания за 30 дней. Тексты запросов и ответов в историю не входят.</small>
  </details>
</div>`;

export function bindConnect(panel,task,prompt,answer,copy,select) {
  const box=panel.querySelector('[data-connect]');
  const create=box.querySelector('[data-create-code]');
  const clipboard=box.querySelector('[data-copy-code]');
  const cancel=box.querySelector('[data-cancel-code]');
  const status=box.querySelector('[data-state]');
  const computer=box.querySelector('[data-computer]');
  const programs=box.querySelectorAll('[data-engine]');
  let engine='codex';
  let devices=[];
  const runner=box.querySelector('[data-runner]');
  let current={},local=false,agents=[],timer,version=0;
  const journal=box.querySelector('[data-job-log]');
  const names={done:'Доставлено',declined:'Ответ не отправлен',expired:'Срок истёк',cancelled:'Отменено',unknown:'Результат неизвестен'};
  const date=ms=>new Date(ms).toLocaleString('ru',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  function showHistory(items=[]) {
    journal.hidden=!items.length;
    journal.querySelector('summary').textContent='История заданий · '+items.length;
    journal.querySelector('[data-jobs]').replaceChildren(...items.map(item=>{
      const row=document.createElement('div'),label=document.createElement('span'),time=document.createElement('small');
      const badge=document.createElement('span');
      badge.dataset.outcome=item.state;
      badge.textContent=names[item.state];
      label.textContent=item.label || 'Вручную';
      time.className='meta';
      time.textContent=date(item.ended)+(item.started && date(item.started)!==date(item.ended)?' · запуск '+date(item.started):'');
      row.append(label,badge,time);
      return row;
    }));
  }
  function describe() {
    const linked=Boolean(computer.value);
    box.querySelector('[data-persona]').hidden=box.querySelector('[data-program]').hidden=!linked;
    const available=linked && devices.find(d=>d.id===computer.value)?.opencode;
    if (!available) engine='codex';
    for (const program of programs) {
      program.hidden=program.dataset.engine==='opencode' && !available;
      program.setAttribute('aria-pressed',String(program.dataset.engine===engine));
    }
    const open=engine==='opencode';
    box.querySelector('[data-preview]').textContent=linked?agents.find(a=>a.id===runner.value)?.persona || '':'';
    create.textContent=linked?'Передать на компьютер':'Создать код';
    box.querySelector('[data-help]').textContent=linked?
      (open?'Бесплатная модель · остаток неизвестен. После подтверждения OpenCode Zen передаст запрос и инструкции в DeepSeek. Данные могут использоваться для обучения. Убери секреты.':'Codex · твой лимит ChatGPT. Модель и остаток лимита определяет клиент. Подтверди запуск и отправку ответа на компьютере.'):
      'Для работы без кодов подключи компьютер в профиле → Подключения. Для ручной передачи запусти npm run connect и введи код.';
  }
  computer.onchange=runner.onchange=describe;
  for (const program of programs) program.onclick=()=>{
    engine=program.dataset.engine;
    describe();
  };
  function watch() {
    clearTimeout(timer);
    if (!local || !['claimed','pending'].includes(current.state)) return;
    timer=setTimeout(()=>{
      if (!panel.isConnected || !panel.open || !local) return;
      if (document.hidden || select.disabled) watch();
      else update(undefined,true);
    },10000);
  }
  async function update(body,quiet=false) {
    clearTimeout(timer);
    const request=++version;
    if (!quiet) {
      select.disabled=true;
      box.querySelectorAll('button').forEach(b=>b.disabled=true);
    }
    try {
      const row=await aiRequest('connect&task='+encodeURIComponent(task),body);
      if (!local || request!==version) return;
      box.querySelector('[data-target]').hidden=Boolean(row.id);
      if (row.id===current.id && row.state==='pending') row.code=current.code;
      current=row;
      const log=row.history || [];
      showHistory(row.ended?[row,...log].slice(0,20):log);
      create.hidden=Boolean(row.id);
      cancel.hidden=!row.id;
      clipboard.hidden=!row.code;
      clipboard.textContent='Скопировать код';
      cancel.textContent=['done','declined','unknown'].includes(row.state)?'Закрыть задание':'Отменить передачу';
      const until=row.expires && date(row.expires);
      status.textContent={
        empty:row.history?.[0]?.state==='unknown'?'Предыдущий запуск мог использовать лимит. Проверь сохранённый ответ в Connect перед новым запуском.':'',
        pending:row.label?row.label+' · В очереди до '+until:row.code?'Код до '+until+' · '+row.code:'Код уже создан. Если потерял его, отмени передачу и создай новый.',
        claimed:row.started && Date.now()-row.started>300000?'Доставка не подтверждена. Проверь сохранённый ответ в Connect. Ждём до '+until+'.':
          row.started?'Запуск разрешён '+date(row.started)+'. Ждём результат до '+until+'. При обрыве связи Connect повторит только доставку.':
          'Запрос получен. Ждём подтверждения на компьютере до '+until+'.',
        done:'Личный ответ · доступен до '+until+'.',
        unknown:'Результат неизвестен. Проверь Connect и расход лимита. Автоматического перезапуска не будет.',
        declined:'Ответ не отправлен. Закрой задание, чтобы создать новое.'
      }[row.state];
      if (row.label && row.state!=='pending') status.textContent=row.label+' · '+status.textContent;
      answer.textContent=row.answer || '';
      copy.hidden=!row.answer;
    } catch (error) {
      if (request===version) {
        status.textContent='Статус не подтверждён. '+(error instanceof TypeError?'Проверь соединение.':error.message);
        if (!current.id) create.hidden=true;
      }
    }
    finally {
      if (request===version) watch();
      if (!quiet) {
        select.disabled=false;
        box.querySelectorAll('button').forEach(b=>b.disabled=false);
      }
    }
  }
  create.onclick=()=>{
    if (current.history?.[0]?.state==='unknown' && !confirm('Предыдущий запрос мог использовать лимит. Создать новое задание с отдельным расходом?')) return;
    const agent=computer.value && agents.find(a=>a.id===runner.value);
    update({action:'create',task,prompt:prompt.value,device:computer.value || undefined,
      engine,agent:agent?.id,revision:agent?.revision});
  };
  cancel.onclick=async()=>{
    if (current.state==='claimed' && !confirm('Отмена заблокирует доставку, но не остановит уже запущенную программу. Продолжить?')) return;
    if (current.state==='done' && !confirm('Удалить личный ответ? В истории останется только статус.')) return;
    await update({action:'cancel',task,id:current.id,state:current.state});
    if (local) await update();
  };
  clipboard.onclick=async()=>{
    try { await navigator.clipboard.writeText(current.code); clipboard.textContent='Скопировано'; }
    catch { clipboard.textContent='Выдели код вручную'; }
  };
  box.querySelector('[data-refresh-code]').onclick=()=>update();
  return async(active,available)=>{
    clearTimeout(timer);
    box.hidden=!active;
    panel.querySelector('[data-provider-note]').hidden=active;
    panel.querySelector('[data-send]').parentElement.hidden=active;
    if (active!==local) { answer.textContent=''; copy.hidden=true; }
    local=active;
    if (!active) return;
    agents=available;
    select.disabled=create.disabled=true;
    try {
      devices=(await (await fetch('/api/profile?view=devices')).json()).devices;
      computer.innerHTML=options(Object.fromEntries([...devices.map(d=>[d.id,d.name+(Date.now()-d.seen<120000?' · На связи':' · Не в сети')]),['','Вручную · один код']]),computer.value || devices[0]?.id);
      runner.innerHTML=options(Object.fromEntries([['','Без агента'],...agents.map(a=>[a.id,a.name])]),runner.value);
      describe();
      await update();
    } catch { status.textContent='Не удалось загрузить компьютеры. Открой помощника ещё раз.'; }
    finally { select.disabled=false; }
  };
}
