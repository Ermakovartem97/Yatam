import { aiRequest } from './agents.js';
import { button, options } from './ui.js';

export const connectPanel=`<div data-connect hidden>
  <div data-target>
    <label>Компьютер<select data-computer></select></label>
    <label data-persona>Исполнитель<select data-runner></select></label>
    <p class="meta" data-preview></p>
    <p class="meta" data-help></p>
  </div>
  <div class="actions">
    ${button('Создать код','','data-create-code','primary')}
    ${button('Скопировать код','','data-copy-code hidden')}
    ${button('Проверить статус','','data-refresh-code')}
    ${button('Отменить','','data-cancel-code hidden')}
  </div>
  <div data-state class="day-answer" aria-live="polite"></div>
</div>`;

export function bindConnect(panel,task,prompt,answer,copy,select) {
  const box=panel.querySelector('[data-connect]');
  const create=box.querySelector('[data-create-code]');
  const clipboard=box.querySelector('[data-copy-code]');
  const cancel=box.querySelector('[data-cancel-code]');
  const status=box.querySelector('[data-state]');
  const computer=box.querySelector('[data-computer]');
  const runner=box.querySelector('[data-runner]');
  let current={},local=false,agents=[],timer,version=0;
  function describe() {
    const linked=Boolean(computer.value);
    box.querySelector('[data-persona]').hidden=!linked;
    box.querySelector('[data-preview]').textContent=linked?agents.find(a=>a.id===runner.value)?.persona || 'Текстовый помощник Codex':'';
    create.textContent=linked?'Поручить задачу':'Создать код';
    box.querySelector('[data-help]').textContent=linked?
      'Выполнение через Codex на выбранном компьютере. Подтверди запрос и ответ в окне Connect. Отправятся только инструкции и текст выше.':
      'Для работы без кодов подключи компьютер в профиле → Подключения. Для ручной передачи запусти npm run connect и введи код.';
  }
  computer.onchange=runner.onchange=describe;
  function watch() {
    clearTimeout(timer);
    if (!local || !current.label || !['claimed','pending'].includes(current.state)) return;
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
      create.hidden=Boolean(row.id);
      cancel.hidden=!row.id;
      clipboard.hidden=!row.code;
      clipboard.textContent='Скопировать код';
      cancel.textContent=['done','declined'].includes(row.state)?'Удалить результат':'Отменить передачу';
      const until=row.expires && new Date(row.expires).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'});
      status.textContent={
        empty:'',
        pending:row.label?row.label+' · В очереди до '+until:row.code?'Код до '+until+' · '+row.code:'Код уже создан. Если потерял его, отмени передачу и создай новый.',
        claimed:'Компьютер получил запрос. Ждём ответ до '+until+'. Отмена заблокирует возврат ответа, но не остановит Codex.',
        done:'Личный ответ · доступен 24 часа с момента получения.',
        declined:'Ответ не отправлен. Удали результат, чтобы попробовать снова.'
      }[row.state];
      if (row.label && row.state!=='pending') status.textContent=row.label+' · '+status.textContent;
      answer.textContent=row.answer || '';
      copy.hidden=!row.answer;
    } catch (error) { if (request===version) status.textContent=error.message; }
    finally {
      if (request===version) watch();
      if (!quiet) {
        select.disabled=false;
        box.querySelectorAll('button').forEach(b=>b.disabled=false);
      }
    }
  }
  create.onclick=()=>{
    const agent=computer.value && agents.find(a=>a.id===runner.value);
    update({action:'create',task,prompt:prompt.value,device:computer.value || undefined,
      agent:agent?.id,revision:agent?.revision});
  };
  cancel.onclick=()=>update({action:'cancel',task,id:current.id});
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
      const {devices}=await (await fetch('/api/profile?view=devices')).json();
      computer.innerHTML=options(Object.fromEntries([...devices.map(d=>[d.id,d.name+(Date.now()-d.seen<120000?' · На связи':' · Не в сети')]),['','Вручную · один код']]),computer.value || devices[0]?.id);
      runner.innerHTML=options(Object.fromEntries([['','Codex'],...agents.map(a=>[a.id,a.name])]),runner.value);
      describe();
      await update();
    } catch { status.textContent='Не удалось загрузить компьютеры. Открой помощника ещё раз.'; }
    finally { select.disabled=false; }
  };
}
