import { button, esc } from './ui.js';

export async function personalCatalog(change) {
  const response=await fetch('/api/profile?view=connections',{cache:'no-store',...(change?{
    method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)}:{})});
  const result=await response.json().catch(()=>null);
  if (!response.ok || !result) throw new Error(result?.message || 'Подключения недоступны.');
  return result;
}

const icons={'Z.ai':'Z',OpenRouter:'OR',OpenAI:'AI',Claude:'C',Kimi:'K'};
const message=e=>e instanceof TypeError?'Нет связи с сервером. Повтори попытку.':e.message;

export async function loadConnections(root,notice='') {
  const request=crypto.randomUUID();
  root.dataset.request=request;
  root.innerHTML=`<header class="connections-intro"><h2>Подключения</h2>
    <p class="meta">Личные ключи для всех студий и устройств этого аккаунта. Коллеги используют свои ключи.</p></header>
    <section class="connection" data-devices></section>
    <p class="meta connections-status" role="status">Загружаем подключения…</p>`;
  loadDevices(root.querySelector('[data-devices]'));
  const status=root.querySelector('[role=status]');
  try {
    const {ready,providers,saved}=await personalCatalog();
    if (request!==root.dataset.request || !status.isConnected) return;
    status.textContent=notice || (ready?'':'Чтобы сохранять ключи, владельцу сервера нужно настроить AI_VAULT_KEY в Vercel.');
    const ordered=providers.sort((a,b)=>Number(saved.some(c=>c.provider===b))-Number(saved.some(c=>c.provider===a)));
    root.insertAdjacentHTML('beforeend',ordered.map(provider=>{
      const entry=saved.find(c=>c.provider===provider);
      const note=entry?`${entry.suggested?'Примерный список':'Моделей'} · ${entry.models.length} · ${new Date(entry.updatedAt).toLocaleDateString('ru-RU')}`:'Нет ключа';
      return `<section class="connection" data-provider="${esc(provider)}">
        <div class="connection-row"><span aria-hidden="true" class="provider-icon">${icons[provider]}</span>
        <div><strong>${esc(provider)}</strong><div class="meta">${note}</div></div>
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
        if (action==='cancel') return;
        row.insertAdjacentHTML('beforeend',`<div data-key-editor>
          <label>API-ключ ${esc(provider)}<input type="password" maxlength="2048" placeholder="Вставь ключ" autocomplete="off" spellcheck="false"></label>
          <p class="meta">Yatam запросит список моделей у провайдера и сохранит ключ в зашифрованном виде. Текст задач не отправляется.</p>
          <div class="actions">${button('Проверить и сохранить','','data-op="save"','primary')}${button('Отмена','','data-op="cancel"','quiet')}</div>
        </div>`);
        const input=row.querySelector('input');
        input.onkeydown=e=>{
          if (e.key==='Enter') {e.preventDefault(); row.querySelector('[data-op=save]').click();}
          if (e.key==='Escape') row.querySelector('[data-op=cancel]').click();
        };
        input.focus();
        return;
      }
      if (action==='remove' && !confirm('Отключить '+provider+' на всех устройствах аккаунта? Агенты сохранятся. Сам ключ у провайдера останется действующим.')) return;
      const input=row.querySelector('input');
      const key=action==='save'?input.value.trim():undefined;
      if (action==='save' && !key) { input.focus(); return; }
      if (input) input.value='';
      root.ariaBusy='true';
      control.disabled=true;
      status.textContent=action==='remove'?'Отключаем…':'Запрашиваем модели…';
      try {
        const result=await personalCatalog({action,provider,revision,key});
        if (result.confirmSuggested) {
          if (!status.isConnected || !confirm('Провайдер не поддерживает проверку через каталог. Сохранить ключ без проверки и показать примерные модели?'+(revision?' Прежний ключ будет заменён.':''))) {
            status.textContent='Изменения отменены.';
            return;
          }
          await personalCatalog({action,provider,revision,key,acceptSuggested:true});
        }
        document.dispatchEvent(new CustomEvent('connections-changed',{detail:provider}));
        if (status.isConnected) await loadConnections(root,provider+(action==='remove'?' отключён':action==='refresh'?' · список обновлён':' · ключ сохранён'));
      } catch (e) { status.textContent=message(e); }
      finally { root.ariaBusy='false'; control.disabled=false; }
    };
  } catch (e) {
    status.textContent=message(e);
    root.insertAdjacentHTML('beforeend',button('Повторить','','data-retry'));
    root.querySelector('[data-retry]').onclick=()=>loadConnections(root);
  }
}

async function loadDevices(box,remove) {
  box.innerHTML='<strong>Yatam Connect · Windows</strong>　<a href="https://github.com/Ermakovartem97/Yatam/tree/main/connect" target="_blank" rel="noopener">Установить ↗</a>';
  try {
    const path='/api/profile?view=devices';
    if (remove) {
      const result=await fetch(path,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'remove',id:remove})});
      if (!result.ok) throw Error('Не удалось отключить устройство.');
    }
    const {devices}=await (await fetch(path)).json();
    box.insertAdjacentHTML('beforeend',devices.map(d=>`<div class="connection-row"><div>${esc(d.name)}
      <div class="meta">${Date.now()-d.seen<120000?'На связи':'Последняя связь · '+new Date(d.seen).toLocaleString('ru')}</div></div>
      ${button('Отключить','','data-unpair="'+esc(d.id)+'"','danger quiet')}</div>`).join('') ||
      '<p class="meta">Запусти приложение и подтверди привязку в браузере. Задачи можно будет отправлять из любой твоей студии.</p>');
    box.onclick=e=>{
      const id=e.target.closest('[data-unpair]')?.dataset.unpair;
      if (id && confirm('Отключить компьютер и отменить его незавершённые передачи во всех студиях?')) loadDevices(box,id);
    };
  } catch { box.insertAdjacentHTML('beforeend','<p>Проверь связь с сервером и открой раздел снова.</p>'); }
}
