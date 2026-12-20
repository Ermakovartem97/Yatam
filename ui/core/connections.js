import { icons } from './provider-icons.js';
import { button, esc } from './ui.js';

export async function personalCatalog(change) {
  const response=await fetch('/api/profile?view=connections',{cache:'no-store',...(change?{
    method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)}:{})});
  const result=await response.json().catch(()=>null);
  if (!response.ok || !result) throw new Error(result?.message || 'Подключения недоступны.');
  return result;
}

export const visibleProvider=id=>Object.hasOwn(icons,id);
const message=e=>e instanceof TypeError?'Нет связи с сервером. Повтори попытку.':e.message;

export async function loadConnections(root,notice='') {
  const request=crypto.randomUUID();
  root.dataset.request=request;
  root.innerHTML=`<section class="connection" data-devices></section>
    <header class="connections-intro"><h2>Провайдеры ИИ</h2>
    <p class="meta">Личные API-ключи доступны во всех твоих студиях и на всех устройствах.</p></header>
    <p class="meta connections-status" role="status">Загружаем подключения…</p>`;
  loadDevices(root.querySelector('[data-devices]'));
  const status=root.querySelector('.connections-status');
  try {
    const {ready,providers,saved}=await personalCatalog();
    if (request!==root.dataset.request || !status.isConnected) return;
    status.textContent=notice || (ready?'':'Сохранение ключей пока недоступно. Попроси владельца сервера настроить хранилище ключей.');
    const ordered=providers.filter(id=>visibleProvider(id) || saved.some(c=>c.provider===id)).sort((a,b)=>Number(saved.some(c=>c.provider===b))-Number(saved.some(c=>c.provider===a)));
    root.insertAdjacentHTML('beforeend',ordered.map(provider=>{
      const entry=saved.find(c=>c.provider===provider);
      const note=entry?`${entry.suggested?'Примерный список':'Моделей'} · ${entry.models.length} · ${new Date(entry.updatedAt).toLocaleDateString('ru-RU')}`:'';
      return `<section class="connection" data-provider="${esc(provider)}">
        <div class="connection-row"><span aria-hidden="true" class="provider-icon">${icons[provider] || ''}</span>
        <div><strong>${esc(provider)}</strong>${note?'<div class="meta">'+note+'</div>':''}</div>
        ${entry?button('Обновить модели','','data-op="refresh" '+(ready?'':'disabled'),'quiet'):''}
        ${button(entry?'Заменить ключ':'Подключить','','data-op="edit" '+(ready?'':'disabled'),entry?'quiet':'')}
        ${entry?button('Отключить','','data-op="remove"','quiet danger'):''}</div>
        ${entry?.suggested?'<p class="meta">Провайдер не отдал каталог. Ключ и доступ к модели можно подтвердить только запуском.</p>':''}
      </section>`;
    }).join(''));
    root.onclick=async event=>{
      const control=event.target.closest('[data-op]');
      if (!control || root.ariaBusy==='true') return;
      const row=control.closest('[data-provider]');
      const provider=row.dataset.provider;
      const revision=saved.find(c=>c.provider===provider)?.revision ?? null;
      const action=control.dataset.op;
      status.textContent='';
      if (action==='edit' || action==='cancel') {
        root.querySelector('[data-key-editor]')?.remove();
        if (action==='cancel') {
          row.querySelector('[data-op=edit]').focus();
          return;
        }
        row.insertAdjacentHTML('beforeend',`<div data-key-editor>
          <div class="key-line">
            <input type="password" maxlength="2048" placeholder="Вставь API-ключ" aria-label="API-ключ ${esc(provider)}" aria-describedby="key-note" autocomplete="off" spellcheck="false">
            ${button('Проверить и сохранить','','data-op="save" disabled','primary')}
          </div>
          <p class="meta" id="key-note">Запросим список моделей без данных задач. Ключ сохраним в зашифрованном виде.</p>
          <p role="status" class="meta"></p>
          ${button('Отмена','','data-op="cancel"','quiet')}
        </div>`);
        const input=row.querySelector('input');
        input.oninput=()=>{
          row.querySelector('[data-op=save]').disabled=!input.value.trim();
          row.querySelector('[role=status]').textContent='';
        };
        input.onkeydown=e=>{
          if (e.key==='Enter') {e.preventDefault(); row.querySelector('[data-op=save]').click();}
          if (e.key==='Escape') row.querySelector('[data-op=cancel]').click();
        };
        input.focus();
        row.scrollIntoView({block:'nearest'});
        return;
      }
      if (action==='remove' && !confirm('Отключить '+provider+' на всех устройствах аккаунта? Агенты сохранятся. Сам ключ у провайдера останется действующим.')) return;
      const input=row.querySelector('input');
      const key=action==='save'?input.value.trim():undefined;
      if (action==='save' && !key) { input.focus(); return; }
      const feedback=row.querySelector('[role=status]') || status;
      if (input) input.readOnly=true;
      root.ariaBusy='true';
      control.disabled=true;
      feedback.textContent=action==='remove'?'Отключаем…':'Запрашиваем модели…';
      try {
        const result=await personalCatalog({action,provider,revision,key});
        if (result.confirmSuggested) {
          if (!status.isConnected || !confirm('Провайдер не поддерживает проверку через каталог. Сохранить ключ без проверки и показать примерные модели?'+(revision?' Прежний ключ будет заменён.':''))) {
            feedback.textContent='Изменения отменены.';
            return;
          }
          await personalCatalog({action,provider,revision,key,acceptSuggested:true});
        }
        document.dispatchEvent(new CustomEvent('connections-changed',{detail:provider}));
        if (status.isConnected) await loadConnections(root,provider+(action==='remove'?' отключён':action==='refresh'?' · список обновлён':' · ключ сохранён'));
      } catch (e) {
        feedback.textContent=message(e);
        if (input) { input.focus(); input.select(); }
      } finally {
        root.ariaBusy='false';
        control.disabled=false;
        if (input) input.readOnly=false;
      }
    };
  } catch (e) {
    status.textContent=message(e);
    root.insertAdjacentHTML('beforeend',button('Повторить','','data-retry'));
    root.querySelector('[data-retry]').onclick=()=>loadConnections(root);
  }
}

async function loadDevices(box,remove) {
  const restore=box.contains(document.activeElement);
  box.innerHTML=`<div class="connection-row"><h2>Yatam Connect <small class="meta">Beta</small></h2>
    ${button('Обновить','','data-sync-devices disabled','quiet')}</div>
    <p class="meta" role="status">Проверяем компьютеры…</p>
    <button type="button" class="text-btn" data-guide-toggle aria-controls="connect-guide" aria-expanded="false">Как подключить компьютер</button>
    <div id="connect-guide" data-device-guide hidden>
      <ol>
        <li>На Windows x64 установи Codex CLI и войди через ChatGPT.</li>
        <li><a href="https://github.com/Ermakovartem97/Yatam/archive/refs/heads/main.zip">Скачай ZIP с GitHub</a>, распакуй и запусти <code>connect\\install.cmd</code>. Тестовая сборка без подписи. Нужен .NET Framework 4.8.</li>
        <li>В Connect выбери «Подключить». Сверь код в двух окнах и подтверди аккаунт. Затем обнови список здесь.</li>
      </ol>
      <a href="https://github.com/Ermakovartem97/Yatam/tree/main/connect" target="_blank" rel="noopener">Инструкция и OpenCode</a>
    </div>`;
  const sync=box.querySelector('[data-sync-devices]');
  const guide=box.querySelector('[data-device-guide]');
  const help=box.querySelector('[data-guide-toggle]');
  function guideVisible(show) {
    guide.hidden=!show;
    help.setAttribute('aria-expanded',String(show));
    help.textContent=show?'Скрыть инструкцию':'Как подключить компьютер';
  }
  help.onclick=()=>guideVisible(guide.hidden);
  const status=box.querySelector('[role=status]');
  sync.onclick=()=>loadDevices(box);
  try {
    const path='/api/profile?view=devices';
    if (remove) {
      const result=await fetch(path,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'remove',id:remove})});
      if (!result.ok) throw Error();
    }
    const response=await fetch(path,{cache:'no-store'});
    if (!response.ok) throw Error();
    const {devices}=await response.json();
    status.textContent=devices.length?'':'Подключи компьютер, чтобы запускать задания из браузера.';
    help.insertAdjacentHTML('beforebegin',devices.map(d=>`<div class="connection-row device-row"><svg width="26" height="26" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v4M7 21h10"/></svg><div><strong>${esc(d.name)}</strong>
      <div class="meta">${Date.now()-d.seen<120000?'На связи':'Последняя связь · '+new Date(d.seen).toLocaleString('ru',{dateStyle:'medium',timeStyle:'short'})}</div></div>
      ${button('Отключить','','data-unpair="'+esc(d.id)+'"','danger quiet')}</div>`).join(''));
    box.onclick=e=>{
      const id=e.target.closest('[data-unpair]')?.dataset.unpair;
      if (id && confirm('Отключить компьютер и отменить его незавершённые передачи во всех студиях?')) loadDevices(box,id);
    };
  } catch {
    status.textContent=remove?'Отключение не подтверждено. Обнови список компьютеров.':'Не удалось проверить компьютеры. Проверь связь и повтори попытку.';
    sync.textContent='Обновить список';
  } finally {
    sync.disabled=false;
    if (restore && document.activeElement===document.body) sync.focus();
  }
}
