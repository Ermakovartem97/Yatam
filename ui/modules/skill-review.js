import { aiRequest } from '../core/agents.js';
import { button,dialog,esc,options,routeLink } from '../core/ui.js';
import { render } from '../core/navigation.js';

export async function previewRun(root,input,done) {
  const {preview,nonce,digest}=await aiRequest('skills',{...input,action:'preview'});
  if (!root.isConnected || dialog.open || root.closest('[hidden]')) return;
  dialog.innerHTML=`<div class="dialog-inner skill-stack"><h2 id="dialog-title">Проверить отправку</h2>
    <div><b>${esc(preview.payer)}</b> · ${esc(preview.provider)} / ${esc(preview.model)}</div>
    <div class="skill-prompt"><b>Инструкция</b><pre>${esc(preview.system)}</pre>
    <b>Задание</b><pre>${esc(preview.prompt)}</pre></div>
    <p class="meta">Запрос может быть платным. ${input.fragment?'Вопрос, выделение и ответ увидят участники студии. Документ останется без изменений.':'Ответ увидишь только ты.'}</p>
    <p role="alert" hidden></p>
    <div class="actions">${button('Отмена','close')}<button class="button primary" data-send>${input.fragment?'Отправить и обсудить':'Запустить тест'}</button></div></div>`;
  const send=dialog.querySelector('[data-send]');
  send.onclick=async()=>{
    send.disabled=true;
    dialog.querySelector('[data-action=close]').disabled=true;
    const hold=e=>e.preventDefault();
    dialog.addEventListener('cancel',hold);
    send.textContent='Ждём ответ…';
    try {
      const result=await aiRequest('skills',{...input,action:'run',nonce,digest});
      if (send.isConnected) dialog.close();
      if (root.isConnected) done(result,preview);
    } catch (error) {
      if (!send.isConnected) return;
      send.hidden=true;
      const alert=dialog.querySelector('[role=alert]');
      alert.hidden=false;
      alert.textContent=error.message;
    } finally {
      dialog.removeEventListener('cancel',hold);
      if (send.isConnected) dialog.querySelector('[data-action=close]').disabled=false;
    }
  };
  dialog.showModal();
}

export function bindDiscussion(root,doc) {
  const details=root.querySelector('.skill-review');
  if (!details) return;
  const panel=details.querySelector('section');
  const body=root.querySelector('[name=body]');
  async function load() {
    panel.textContent='Открываю обсуждение…';
    try {
      const [data,{agents}]=await Promise.all([aiRequest('skills&document='+doc.id),aiRequest('agents')]);
      const {discussion}=data;
      const skills=data.skills.map(s=>({...s,agentName:agents.find(a=>a.enabled && a.id===s.agent)?.name})).filter(s=>s.agentName);
      panel.innerHTML=`${skills.length?`<label>Упомянуть агента<select>${options(Object.fromEntries(skills.map(s=>[s.id,'@'+s.agentName+' · '+s.name])))}</select></label>
        <p class="meta">Выдели до 3 000 символов в редакторе и напиши, что изменить.</p>
        <textarea rows="2" maxlength="1800" aria-label="Вопрос агенту" placeholder="Например, сократи текст до двух предложений"></textarea>
        <button type="button" class="button" data-ask>Проверить выделение и запрос</button>`:
        `<p>В разделе ${routeLink('Навыки','skills')} выбери этот документ и разреши предлагать правки.</p>`}
        <p role="alert" hidden></p>
        ${discussion.map(row=>`<article><b>${esc(row.author)} → @${esc(row.agent)} · v${row.version}</b>
          <p>${esc(row.question)}</p><span class="meta">Исходный фрагмент</span><pre>${esc(row.fragment)}</pre><span class="meta">Предложение</span><pre class="skill-new">${esc(row.proposal)}</pre>
          ${row.accepted?'Принято':row.version!==doc.version?'Документ уже изменился':`<button type="button" class="button" data-apply="${esc(row.id)}">Заменить фрагмент в v${row.version}</button>`}</article>`).join('')}`;
      panel.onclick=async event=>{
        const target=event.target.closest('button');
        if (!target || target.dataset.route || panel.closest('[hidden]')) return;
        const alert=panel.querySelector('[role=alert]');
        alert.hidden=true;
        target.disabled=true;
        try {
          if (target.dataset.apply) {
            await aiRequest('skills',{action:'apply',result:target.dataset.apply});
            if (root.isConnected && !panel.closest('[hidden]')) render();
          } else if (target.hasAttribute('data-ask')) {
            const start=body.selectionStart,text=body.value.slice(start,body.selectionEnd);
            if (!text.trim() || text.length>3000) throw Error('Выдели фрагмент от 1 до 3 000 символов.');
            const {id,version}=skills.find(s=>s.id===panel.querySelector('select').value);
            const question=panel.querySelector('textarea').value.trim();
            if (!question) throw Error('Напиши вопрос агенту.');
            await previewRun(panel,{id,version,question,fragment:{id:doc.id,version:doc.version,start,text}},load);
          }
        } catch (error) { alert.hidden=false; alert.textContent=error.message; }
        finally { target.disabled=false; }
      };
    } catch (error) { panel.textContent=error.message; }
  }
  details.ontoggle=()=>{ if (details.open && !panel.children.length) void load(); };
}
