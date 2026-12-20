import { canWork } from '../core/studio-access.js';
import { studioEndpoint } from '../core/studio-directory.js';
import { esc, uid, options } from '../core/ui.js';
import { showTaskAvatars, taskAvatar, taskPeople } from './task-people.js';

const maxSteps=50;

function stepRow(step) {
  return `<li data-task-step="${esc(step.id)}">
    <input type="checkbox" data-step-done aria-label="Готово: ${esc(step.title)}" ${step.done?'checked':''}>
    <input type="text" data-step-name aria-label="Название подзадачи" value="${esc(step.title)}" maxlength="180" required>
    ${canWork()?'<button type="button" class="task-modal-close" data-step-remove aria-label="Убрать подзадачу">×</button>':''}
  </li>`;
}

export function taskSubtasks(task) {
  return `<section class="task-detail-section" data-task-steps>
    <header><h3>Подзадачи</h3><span class="meta" data-steps-progress></span></header>
    <ul class="task-step-list">${(task.subtasks ?? []).map(stepRow).join('')}</ul>
    ${canWork()?`<div class="task-step-add">
      <input type="text" data-step-draft aria-label="Новая подзадача" placeholder="Например, собрать материалы" maxlength="180">
      <button type="button" class="button" data-step-add>Добавить</button>
    </div>`:''}
  </section>`;
}

export function readTaskSubtasks(form) {
  const steps=[...form.querySelectorAll('[data-task-step]')].map(row=>({
    id:row.dataset.taskStep,title:row.querySelector('[data-step-name]').value.trim(),done:row.querySelector('[data-step-done]').checked,
  }));
  const title=form.querySelector('[data-step-draft]')?.value.trim();
  if (title && steps.length<maxSteps) steps.push({id:form.dataset.pendingStepId ??= uid(),title,done:false});
  return steps;
}

export function bindTaskSubtasks(form) {
  const section=form.querySelector('[data-task-steps]');
  const list=section.querySelector('ul');
  const draft=section.querySelector('[data-step-draft]');
  const add=section.querySelector('[data-step-add]');
  function update() {
    const total=list.children.length;
    section.querySelector('[data-steps-progress]').textContent=total?`${list.querySelectorAll(':checked').length} из ${total} готово`:'';
    if (draft) draft.hidden=add.hidden=total>=maxSteps;
  }
  update();
  section.addEventListener('change',update);
  section.addEventListener('input',event=>{
    if (!event.target.matches('[data-step-name]')) return;
    const title=event.target.value.trim();
    event.target.setCustomValidity(title?'':'Укажи название подзадачи.');
    event.target.closest('li').querySelector('[data-step-done]').setAttribute('aria-label','Готово: '+title);
  });
  if (!draft) return;
  section.addEventListener('click',event=>{
    if (!canWork() || form.hasAttribute('data-studio-paused')) return;
    if (event.target.closest('[data-step-remove]')) {
      event.target.closest('li').remove();
      form.dataset.studioDraft='';
      update();
      draft.focus();
    } else if (event.target.closest('[data-step-add]')) {
      const title=draft.value.trim();
      if (title && list.children.length<maxSteps) {
        list.insertAdjacentHTML('beforeend',stepRow({id:uid(),title,done:false}));
        draft.value='';
        form.dataset.studioDraft='';
        update();
      }
      if (!draft.hidden) draft.focus();
      else list.lastElementChild.querySelector('[data-step-name]').focus();
    }
  });
  draft.addEventListener('keydown',event=>{
    if (event.key!=='Enter' || event.isComposing) return;
    event.preventDefault();
    add.click();
  });
}

const commentDrafts=new Map();
const commentTime=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'});

export function taskDiscussion() {
  return `<section class="task-detail-section" data-task-discussion>
    <header><h3>Обсуждение</h3>${canWork()?'<select aria-label="Упомянуть участника" data-mention hidden></select>':''}</header>
    <button type="button" class="text-btn" data-comments-older hidden>Показать предыдущие</button>
    <ol class="task-comment-list" aria-label="Комментарии"></ol>
    <p class="meta" role="status" data-comments-message>Загружаю комментарии…</p>
    ${canWork()?`<div class="task-comment-compose">
      <textarea data-comment-draft aria-label="Комментарий" placeholder="Напиши комментарий…" rows="2" maxlength="2000"></textarea>
      <button type="button" class="button" data-comment-send>Отправить</button>
    </div>`:''}
  </section>`;
}

export function bindTaskDiscussion(form,dialog) {
  const section=form.querySelector('[data-task-discussion]');
  if (!section) return;
  const endpoint=studioEndpoint('/api/workspace')+'&view=task-comments&task='+encodeURIComponent(form.dataset.id);
  const list=section.querySelector('ol');
  const notice=section.querySelector('[data-comments-message]');
  const older=section.querySelector('[data-comments-older]');
  const draft=section.querySelector('[data-comment-draft]');
  const send=section.querySelector('[data-comment-send]');
  const rows=new Map();
  const controller=new AbortController();
  let team=[];
  let latestRead=0, reading=false, posting=false, canPost=false;
  const active=()=>dialog.open && section.isConnected && !controller.signal.aborted;
  const message=text=>{notice.textContent=text;notice.hidden=!text;};
  const setSend=()=>{
    if (send) send.disabled=posting || !canPost || !canWork() || form.hasAttribute('data-studio-paused') || !draft.value.trim();
  };
  const request=async (suffix='',body)=>{
    const response=await fetch(endpoint+suffix,{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]),
      ...(body?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const result=await response.json();
    if (!response.ok) throw Object.assign(new Error(result.message),{status:response.status});
    return result;
  };
  function addComments(comments) {
    for (const item of comments) {
      if (rows.has(item.id)) continue;
      const date=new Date(item.createdAt);
      const row=document.createElement('li');
      row.innerHTML=`${taskAvatar(item.authorName,item.authorId)}<div>
        <div class="task-comment-author"><strong>${esc(item.authorName)}</strong>
          <time datetime="${date.toISOString()}">${esc(commentTime.format(date))}</time></div>
        <p>${esc(item.body)}</p></div>`;
      const next=[...rows.keys()].filter(id=>id>item.id).sort((a,b)=>a-b)[0];
      list.insertBefore(row,rows.get(next) ?? null);
      rows.set(item.id,row);
      showTaskAvatars(row,team);
    }
  }
  async function refresh(previous=false) {
    if (!active() || reading) return;
    reading=true;
    try {
      const cursor=previous?'&before='+Math.min(...rows.keys()):latestRead?'&after='+latestRead:'';
      const result=await request(cursor);
      if (!active()) return;
      addComments(result.comments);
      if (!latestRead || previous) older.hidden=!result.hasMore;
      if (!previous && result.comments.length) latestRead=result.comments.at(-1).id;
      canPost=true;
      if (!posting) message(rows.size?'':'Комментариев пока нет.');
    } catch (error) {
      if (!active()) return;
      if ([401,403,404,410].includes(error.status)) {
        list.replaceChildren();
        rows.clear();
        latestRead=0;
        older.hidden=true;
        canPost=false;
      }
      if (!posting) message(error.status?error.message:'Не удалось загрузить комментарии.');
    } finally { reading=false; setSend(); }
  }
  older.addEventListener('click',()=>void refresh(true));
  if (draft) {
    draft.value=commentDrafts.get(endpoint)?.text ?? '';
    draft.addEventListener('input',()=>{
      if (draft.value.trim()) commentDrafts.set(endpoint,{text:draft.value,clientId:uid()});
      else commentDrafts.delete(endpoint);
      setSend();
    });
    send.addEventListener('click',async ()=>{
      const value=commentDrafts.get(endpoint);
      if (!value || posting || !canPost || !canWork() || form.hasAttribute('data-studio-paused')) return;
      posting=true;
      setSend();
      try {
        const {comment}=await request('',{body:value.text,clientId:value.clientId});
        if (commentDrafts.get(endpoint)===value) {
          commentDrafts.delete(endpoint);
          draft.value='';
        }
        if (active()) { addComments([comment]); message(''); }
      } catch (error) {
        if (active()) message(error.status?error.message:'Не удалось отправить. Текст остался в форме.');
      } finally { posting=false; setSend(); }
    });
    draft.addEventListener('keydown',event=>{
      if (event.key==='Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        send.click();
      }
    });
  }
  setSend();
  void refresh();
  taskPeople().then(people=>{
    if (!active()) return;
    team=people;
    showTaskAvatars(list,team);
    const mention=section.querySelector('[data-mention]');
    const others=team.filter(p=>!p.self);
    if (mention && others.length) {
      const name=p=>p.name+(team.filter(x=>x.name===p.name).length>1?'·'+p.id.slice(0,6):'');
      mention.hidden=false;
      mention.innerHTML=options(Object.fromEntries(others.map(p=>[p.id,name(p)])),null,'@ Упомянуть');
      mention.onchange=()=>{
        const person=others.find(p=>p.id===mention.value);
        if (!person) return;
        draft.setRangeText('@'+name(person)+' ',draft.selectionStart,draft.selectionEnd,'end');
        draft.dispatchEvent(new Event('input',{bubbles:true}));
        draft.focus();
        mention.value='';
      };
    }
  }).catch(()=>{});
  const interval=setInterval(()=>{ if (!document.hidden) void refresh(); },8000);
  dialog.addEventListener('close',()=>{ clearInterval(interval); controller.abort(); },{once:true});
}
