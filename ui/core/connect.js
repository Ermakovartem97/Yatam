import { aiRequest } from './agents.js';
import { button } from './ui.js';

export const connectPanel=`<div data-connect hidden>
  <p class="meta">Убери секреты. Код даёт доступ к копии текста на момент создания. В папке Yatam запусти <code>npm run connect</code> и введи одноразовый код.
    Подтверди отправку в Codex и возврат ответа отдельно. <a href="https://github.com/Ermakovartem97/Yatam/blob/main/connect/README.md" target="_blank" rel="noopener">Как настроить</a></p>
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
  let current={}, local=false;
  async function update(body) {
    select.disabled=true;
    box.querySelectorAll('button').forEach(b=>b.disabled=true);
    try {
      const row=await aiRequest('connect&task='+encodeURIComponent(task),body);
      if (row.id===current.id && row.state==='pending') row.code=current.code;
      current=row;
      create.hidden=Boolean(row.id);
      cancel.hidden=!row.id;
      clipboard.hidden=!row.code;
      clipboard.textContent='Скопировать код';
      cancel.textContent=['done','declined'].includes(row.state)?'Удалить результат':'Отменить передачу';
      const until=row.expires && new Date(row.expires).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'});
      status.textContent={
        empty:'Код действует 10 минут. Не передавай его другим людям.',
        pending:row.code?'Код до '+until+' · '+row.code:'Код уже создан. Если потерял его, отмени передачу и создай новый.',
        claimed:'Компьютер получил запрос. Ждём ответ до '+until+'. Отмена заблокирует возврат ответа, но не остановит Codex.',
        done:'Личный ответ · доступен 24 часа с момента получения.',
        declined:'Ответ не отправлен. Удали результат, чтобы попробовать снова.'
      }[row.state];
      answer.textContent=row.answer || '';
      copy.hidden=!row.answer;
    } catch (error) { status.textContent=error.message; }
    finally {
      select.disabled=false;
      box.querySelectorAll('button').forEach(b=>b.disabled=false);
    }
  }
  create.onclick=()=>update({action:'create',task,prompt:prompt.value});
  cancel.onclick=()=>update({action:'cancel',task,id:current.id});
  clipboard.onclick=async()=>{
    try { await navigator.clipboard.writeText(current.code); clipboard.textContent='Скопировано'; }
    catch { clipboard.textContent='Выдели код вручную'; }
  };
  box.querySelector('[data-refresh-code]').onclick=()=>update();
  return active=>{
    box.hidden=!active;
    panel.querySelector('[data-provider-note]').hidden=active;
    panel.querySelector('[data-send]').parentElement.hidden=active;
    if (active!==local) { answer.textContent=''; copy.hidden=true; }
    local=active;
    if (active) update();
  };
}
