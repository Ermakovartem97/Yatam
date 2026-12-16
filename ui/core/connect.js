import { aiRequest } from './agents.js';
import { bindMaterials, fieldComparison } from './plan-tools.js';
import { revision } from './store.js';
import { button, esc, options } from './ui.js';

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
    <a data-setup href="#profile/connections" target="_blank" rel="noopener">Подключить компьютер без кода</a>
  </div>
  <div class="actions">
    ${button('Создать код','','data-create-code','primary')}
    ${button('Скопировать код','','data-copy-code hidden')}
    ${button('Обновить статус','','data-refresh-code')}
    ${button('Отменить','','data-cancel-code hidden')}
  </div>
  <div data-state class="day-answer" aria-live="polite"></div>
  <section data-review tabindex="-1" aria-label="Проверка плана" hidden></section>
  <div data-job-log hidden>
    <button class="text-btn" type="button" aria-controls="task-jobs" aria-expanded="false">История заданий</button>
    <div id="task-jobs" hidden>
    <div data-jobs></div>
    <small class="meta">Только твои задания за 30 дней. Тексты запросов и ответов в историю не входят.</small>
    </div>
  </div>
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
  box.addEventListener('click',event=>{
    const button=event.target.closest('button[aria-controls]');
    if (!button) return;
    const target=box.querySelector('#'+button.getAttribute('aria-controls'));
    target.hidden=!target.hidden;
    button.setAttribute('aria-expanded',String(!target.hidden));
  });
  const names={error:'Ошибка',accepted:'Принято · ты',rejected:'Отклонено',done:'Доставлено',declined:'Ответ не отправлен',expired:'Срок истёк',cancelled:'Отменено',unknown:'Результат неизвестен'};
  const intent=panel.querySelector('[data-intent]');
  const review=box.querySelector('[data-review]');
  const form=panel.closest('form');
  bindMaterials(panel,prompt);
  const instruction='Составь план. Начинай каждый шаг с «- », укажи критерий готовности. До 180 символов на шаг. Если нужны правки, укажи их отдельно в формате «Название: …», «Описание: …», «Приоритет: Высокий/Обычный/Низкий».';
  let plan=false;
  const drafts=[prompt.value];
  function choosePlan(value) {
    drafts[Number(plan)]=prompt.value;
    plan=value;
    prompt.value=drafts[Number(plan)] ?? [instruction,form.elements.title.value,form.elements.description.value].filter(Boolean).join('\n');
    [...intent.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===Number(plan))));
    describe();
  }
  intent.children[0].onclick=()=>choosePlan(false);
  intent.children[1].onclick=()=>choosePlan(true);

  function showReview(row) {
    intent.hidden=panel.querySelector('[data-intent-help]').hidden=Boolean(row.id);
    panel.querySelector('[data-device-note]').hidden=Boolean(row.id) || !local || !panel.querySelector('[data-device-note]').textContent;
    panel.querySelector('[data-materials]').hidden=Boolean(row.id);
    select.closest('label').hidden=Boolean(row.id);
    panel.toggleAttribute('data-job-active',Boolean(row.id));
    panel.querySelector('[data-provider-note]').hidden=local || Boolean(row.id);
    panel.querySelector('[data-send]').parentElement.hidden=local || Boolean(row.id);
    box.hidden=!local && !row.id && !row.history?.length;
    box.querySelector('[data-refresh-code]').hidden=!local && !row.id;
    prompt.closest('label').hidden=Boolean(row.id);
    answer.hidden=Boolean(row.review);
    review.hidden=!row.review;
    review.replaceChildren();
    if (!row.review) return;
    const {choices,existing,changed,version,fields={}}=row.review;
    const stale=version>revision;
    const comparison=fieldComparison(form,fields,stale);
    const before=Object.fromEntries(Object.keys(fields).map(key=>[key,form.elements.namedItem(key)?.value]));
    review.innerHTML=`<strong>Проверка плана</strong>
      <p class="meta">Решение попадёт в журнал команды. Полный ответ останется личным.</p>
      <p class="meta">Сейчас · ${existing.length?existing.map(esc).join(' · '):'подзадач нет'}</p>
      ${changed || stale?'<p class="plan-warning">'+(stale?'Открой задачу заново, чтобы увидеть изменения.':'Задача изменилась после запуска. Сверь план с новой версией.')+'</p>':''}
      ${comparison}
      ${choices.length?'<p class="meta">Выбери новые подзадачи. Исполнитель останется прежним.</p>':comparison?'':'<p class="meta">Новых пунктов не найдено. Проверь текст ответа ниже.</p>'}
      ${choices.map((title,i)=>`<label><input type="checkbox" value="${i}" ${stale?'disabled':''}><span>${esc(title)}</span></label>`).join('')}
      <span class="meta" aria-live="polite" data-count></span>
      <div class="actions">${button('Принять и сохранить задачу','','data-accept hidden','primary')}
      ${button('На доработку','','data-revise','quiet')}</div>
      <button type="button" class="text-btn" aria-controls="task-answer" aria-expanded="false">Полный ответ</button><div id="task-answer" class="day-answer" hidden>${esc(row.answer)}</div>`;
    const accept=review.querySelector('[data-accept]');
    review.onchange=()=>{
      const count=review.querySelectorAll('input:checked').length;
      accept.hidden=!count;
      review.querySelector('[data-count]').textContent=count?'Выбрано изменений · '+count:'';
    };
    review.onchange();
    accept.onclick=()=>{
      const indices=[...review.querySelectorAll('input:checked:not([data-plan-field])')].map(el=>Number(el.value));
      const keys=[...review.querySelectorAll('[data-plan-field]:checked')].map(el=>el.dataset.planField);
      if ((!indices.length && !keys.length) || stale) return;
      if (keys.some(key=>form.elements.namedItem(key).value!==before[key])) {
        showReview(row);
        status.textContent='Поля изменились. Проверь сравнение ещё раз.';
        return;
      }
      form.plan={id:row.id,indices,choices,fields,review:{id:row.id,indices,version,fields:keys}};
      try { form.requestSubmit(); } finally { delete form.plan; }
    };
    review.querySelector('[data-revise]').onclick=async()=>{
      const draft=[instruction,form.elements.title.value,'Предыдущий вариант:',row.answer,'Что исправить: '].join('\n');
      if (draft.length>6000) { status.textContent='Ответ слишком длинный. Скопируй нужные пункты в новое поручение.'; return; }
      if (!confirm('Закрыть этот результат и подготовить новый запрос? Отправку нужно будет подтвердить отдельно.')) return;
      if (await update({action:'cancel',task,id:row.id,state:'done',reject:true})) {
        choosePlan(true);
        prompt.value=draft;
        prompt.focus();
        prompt.setSelectionRange(draft.length,draft.length);
      }
    };
  }
  const date=ms=>new Date(ms).toLocaleString('ru',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  function showHistory(items=[]) {
    journal.hidden=!items.length;
    journal.querySelector('button').textContent='История заданий · '+items.length;
    journal.querySelector('[data-jobs]').replaceChildren(...items.map(item=>{
      const row=document.createElement('div'),label=document.createElement('span'),time=document.createElement('small');
      const badge=document.createElement('span');
      badge.dataset.outcome=item.state;
      badge.textContent=names[item.state];
      label.textContent=item.label || 'Вручную';
      time.className='meta';
      time.textContent=date(item.ended)+(item.started && date(item.started)!==date(item.ended)?' · запуск '+date(item.started):'');
      if (item.model) time.textContent+=' · '+item.model+(item.tokens==null?'':' · '+item.tokens+' ток.');
      row.append(label,badge,time);
      return row;
    }));
  }
  function describe() {
    panel.querySelector('[data-intent-help]').textContent=plan?
      'Получишь список шагов. Выбери, какие добавить в задачу, и подтверди изменения.':
      'Ответ появится здесь. Его можно перенести в черновик комментария.';
    const device=devices.find(d=>d.id===computer.value);
    const note=panel.querySelector('[data-device-note]');
    note.textContent=!local?'':device?(Date.now()-device.seen>=120000?
      'Компьютер не в сети. Открой Yatam Connect на компьютере и обнови статус.':
      'Подтверди запуск и отправку ответа в Yatam Connect на компьютере.'):
      'Для разового запуска создай код и введи его в терминале на компьютере.';
    note.hidden=!local || Boolean(current.id);
    const linked=Boolean(computer.value);
    box.querySelector('[data-setup]').hidden=linked;
    computer.closest('label').hidden=!devices.length;
    box.querySelector('[data-persona]').hidden=!linked || !agents.length;
    const available=linked && devices.find(d=>d.id===computer.value)?.opencode;
    box.querySelector('[data-program]').hidden=!available;
    if (!available) engine='codex';
    for (const program of programs) {
      program.hidden=program.dataset.engine==='opencode' && !available;
      program.setAttribute('aria-pressed',String(program.dataset.engine===engine));
    }
    const open=engine==='opencode';
    box.querySelector('[data-preview]').textContent=linked?agents.find(a=>a.id===runner.value)?.persona || '':'';
    panel.querySelector('[data-provider-note]').textContent=plan?
      'Провайдер получит текст и инструкции. Ответ доступен тебе сутки. Команда увидит решение и принятые изменения.':
      'Провайдер получит запрос и инструкции выбранного агента. Убери конфиденциальные данные. Ответ виден только тебе и не меняет студию.';
    panel.querySelector('[data-send]').textContent=plan?'Поручить план':'Отправить запрос';
    create.textContent=linked?(plan?'Поручить план':'Передать на компьютер'):'Создать код';
    box.querySelector('[data-help]').textContent=linked?
      (open?'Бесплатная модель · остаток неизвестен. После подтверждения OpenCode Zen передаст запрос и инструкции в DeepSeek. Данные могут использоваться для обучения. Убери секреты.':'Codex · твой лимит ChatGPT. Модель и остаток лимита определяет клиент.'):
      'В папке Yatam запусти npm run connect. Код даёт доступ к запросу, держи его в секрете.';
  }
  computer.onchange=runner.onchange=describe;
  for (const program of programs) program.onclick=()=>{
    engine=program.dataset.engine;
    describe();
  };
  function watch() {
    clearTimeout(timer);
    if (!['claimed','pending'].includes(current.state) || (current.api && Date.now()-current.started>60000)) return;
    timer=setTimeout(()=>{
      if (!panel.isConnected || panel.hidden) return;
      if (document.hidden || select.disabled) watch();
      else update(undefined,true);
    },10000);
  }
  async function update(body,quiet=false,initial=null) {
    clearTimeout(timer);
    const request=++version;
    const origin=document.activeElement;
    const restore=!quiet && (box.contains(origin) || origin===select);
    let next=origin;
    if (!quiet) {
      select.disabled=true;
      box.querySelectorAll('button').forEach(b=>b.disabled=true);
    }
    try {
      const row=initial ?? await aiRequest('connect&task='+encodeURIComponent(task),body);
      if (request!==version) return;
      box.querySelector('[data-target]').hidden=!local || Boolean(row.id);
      if (row.id===current.id && row.state==='pending') row.code=current.code;
      current=row;
      if (body?.action==='cancel') form.dispatchEvent(new Event('plan-closed'));
      const log=row.history || [];
      showReview(row);
      if (row.review) next=review;
      else if (row.id) next=box.querySelector('[data-refresh-code]');
      else if (origin!==select && !row.id) next=local?create:select;
      showHistory(row.ended && !row.review?[row,...log].slice(0,20):log);
      create.hidden=!local || Boolean(row.id);
      cancel.hidden=!row.id;
      clipboard.hidden=!row.code;
      clipboard.textContent='Скопировать код';
      cancel.textContent=row.review?'Отклонить план':['done','declined','unknown','error'].includes(row.state)?'Закрыть задание':'Отменить передачу';
      const until=row.expires && date(row.expires);
      status.textContent={
        empty:row.history?.[0]?.state==='unknown'?'Предыдущий запуск мог использовать лимит. Проверь сохранённый ответ в Connect перед новым запуском.':'',
        pending:row.label?row.label+' · В очереди до '+until:row.code?'Код до '+until+' · '+row.code:'Код уже создан. Если потерял его, отмени передачу и создай новый.',
        error:'Ошибка · '+({key:'Проверь ключ.',budget:'Исчерпан баланс.',limit:'Лимит провайдера.',model:'Модель недоступна.'}[row.outcome] || 'Ответ не получен. Проверь расход у провайдера.'),
        claimed:row.api?(Date.now()-row.started>60000?'Нет подтверждения от провайдера. Проверь расход перед новым запуском.':'Выполняется · можно закрыть задачу.'):
          row.started && Date.now()-row.started>300000?'Доставка не подтверждена. Проверь сохранённый ответ в Connect. Ждём до '+until+'.':
          row.started?'Выполняется · запуск разрешён '+date(row.started)+'. Ждём результат до '+until+'. При обрыве связи Connect повторит только доставку.':
          'Запрос получен. Ждём подтверждения на компьютере до '+until+'.',
        done:row.review?'Нужна проверка · до '+until:'Личный ответ · доступен до '+until+'.',
        unknown:'Результат неизвестен. Проверь Connect и расход лимита. Автоматического перезапуска не будет.',
        declined:'Ответ не отправлен. Закрой задание, чтобы создать новое.'
      }[row.state];
      if (row.label && row.state!=='pending') status.textContent=row.label+' · '+status.textContent;
      if (row.api && row.model) status.textContent+=' · '+row.model+(row.tokens==null?'':' · '+row.tokens+' ток.');
      answer.textContent=row.answer || '';
      copy.hidden=!row.answer;
      return true;
    } catch (error) {
      if (request===version) {
        next=box.querySelector('[data-refresh-code]');
        status.textContent='Статус не подтверждён. '+(error instanceof TypeError?'Проверь соединение.':error.message);
        box.hidden=false;
        box.querySelector('[data-refresh-code]').hidden=false;
        if (!current.id) create.hidden=true;
      }
    }
    finally {
      if (request===version) watch();
      if (!quiet && request===version) {
        select.disabled=false;
        box.querySelectorAll('button').forEach(b=>b.disabled=false);
        if (restore && !panel.hidden && [origin,document.body,form.closest('dialog')].includes(document.activeElement)) next.focus();
      }
    }
  }
  create.onclick=()=>{
    if (!prompt.value.trim()) { prompt.focus(); return; }
    if (current.history?.[0]?.state==='unknown' && !confirm('Предыдущий запрос мог использовать лимит. Создать новое задание с отдельным расходом?')) return;
    const agent=computer.value && agents.find(a=>a.id===runner.value);
    update({action:'create',task,plan,version:revision,prompt:prompt.value,device:computer.value || undefined,
      engine,agent:agent?.id,revision:agent?.revision});
  };
  cancel.onclick=async()=>{
    if (current.state==='claimed' && !confirm(current.api?'Ответ не будет сохранён. Провайдер может списать средства за начатый запрос. Продолжить?':'Отмена заблокирует доставку, но не остановит уже запущенную программу. Продолжить?')) return;
    if (current.state==='done' && !confirm('Удалить личный ответ? В истории останутся только сведения о запуске.')) return;
    await update({action:'cancel',task,id:current.id,state:current.state,api:current.api,reject:Boolean(current.review)});
    await update();
  };
  clipboard.onclick=async()=>{
    try { await navigator.clipboard.writeText(current.code); clipboard.textContent='Скопировано'; }
    catch { clipboard.textContent='Выдели код вручную'; }
  };
  box.querySelector('[data-refresh-code]').onclick=()=>update();
  async function choose(active,available,initial) {
    clearTimeout(timer);
    local=active;
    agents=available;
    box.hidden=true;
    answer.textContent='';
    copy.hidden=true;
    if (!active) {
      describe();
      return update(undefined,false,initial);
    }
    const restore=select===document.activeElement || box.contains(document.activeElement);
    select.disabled=create.disabled=true;
    try {
      const response=await fetch('/api/profile?view=devices',{cache:'no-store'});
      if (!response.ok) throw Error();
      devices=(await response.json()).devices;
      box.querySelector('[data-refresh-code]').onclick=()=>local && !current.id?choose(true,agents):update();
      const selectedDevice=computer.options.length && (!computer.value || devices.some(d=>d.id===computer.value))
        ?computer.value:devices[0]?.id;
      computer.innerHTML=options(Object.fromEntries([...devices.map(d=>[d.id,d.name+(Date.now()-d.seen<120000?' · На связи':' · Не в сети')]),['','Вручную · один код']]),selectedDevice);
      runner.innerHTML=options(Object.fromEntries([['','Без дополнительных инструкций'],...agents.map(a=>[a.id,a.name])]),runner.value);
      describe();
      await update(undefined,false,initial);
    } catch {
      panel.querySelector('[data-device-note]').hidden=true;
      box.hidden=false;
      box.querySelector('[data-target]').hidden=create.hidden=cancel.hidden=clipboard.hidden=true;
      status.textContent='Не удалось загрузить компьютеры. Проверь связь и обнови статус.';
      const retry=box.querySelector('[data-refresh-code]');
      retry.hidden=retry.disabled=false;
      retry.onclick=()=>choose(true,available);
    } finally {
      select.disabled=false;
      if (restore && !panel.hidden && [document.body,form.closest('dialog')].includes(document.activeElement))
        (select.closest('label').hidden?box.querySelector('[data-refresh-code]'):select).focus();
    }
  }
  return {
    choose,
    read:()=>aiRequest('connect&task='+encodeURIComponent(task)),
    request:()=>plan?{task,version:revision,id:crypto.randomUUID()}:undefined,
    refresh:()=>update()
  };
}
