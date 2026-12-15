import { bindDiscussion } from './skill-review.js';
import { isModuleEnabled } from '../core/modules.js';
import { button,dialog,esc,firstRecord,heading, skeleton } from '../core/ui.js';
import { data,persist,report } from '../core/store.js';
import { canWork } from '../core/studio-access.js';
import { studioEndpoint } from '../core/studio-directory.js';
import { navigate,render } from '../core/navigation.js';
import { linkModules,relatedRecords } from '../core/relations.js';
import { recordLinksPanel } from '../core/relation-panel.js';
import { bindEditor,editorBody,preview } from './document-editor.js';

const date=value=>new Date(value).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
const route=id=>'documents/'+id;
const docButton=(text,id,kind='quiet')=>button(text,'',`data-route="${esc(route(id))}"`,kind);
const icon='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6"/></svg>';
let index=[];

async function request(query='',body) {
  const response=await fetch(studioEndpoint('/api/workspace')+'&view=documents'+query,{
    cache:'no-store',...(body?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),
  });
  const result=await response.json().catch(()=>null);
  if (!response.ok || !result) throw Object.assign(Error(result?.message || 'Документы недоступны.'),{status:response.status});
  return result;
}

async function loadIndex() {
  index=(await request()).documents;
}

function folderTree(docs,id,level=0) {
  const groups=Map.groupBy(docs,d=>d.folder.split('/')[level] || '');
  const rows=(groups.get('') ?? []).map(d=>`<button class="doc-row" data-route="${route(d.id)}" title="${esc(d.title)}" ${d.id===id?'aria-current="page"':''}>${icon}<span>${esc(d.title)}</span></button>`).join('');
  groups.delete('');
  return rows+[...groups].map(([name,entries])=>
    `<details open><summary>${esc(name)}</summary>${folderTree(entries,id,level+1)}</details>`).join('');
}

function tree(items,id) {
  return [true,false].map(personal=>{
    const docs=items.filter(d=>Boolean(d.personal)===personal);
    const add=personal?'new':'team';
    return `<section><header><strong>${personal?'Только я':'Студия'}</strong><small>${docs.length}</small>
      ${canWork()?`<button type="button" data-route="documents/${add}" aria-label="${personal?'Новый личный документ':'Новый общий документ'}"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`:''}</header>
      ${folderTree(docs,id) || '<p class="meta">Нет документов</p>'}
    </section>`;
  }).join('');
}

function welcome() {
  return firstRecord({
    title:'Здесь будут документы студии',
    description:'Храни инструкции, планы и решения. Личный документ видишь только ты, общий доступен команде.',
    controls:canWork() && `<div class="actions">${docButton('Создать личный документ','new','primary')}${docButton('Создать общий','team')}</div>`,
    example:'Перед запуском сайта',
    sample:`<div class="sample-page"><strong>Проверка сайта</strong><ul class="sample-steps"><li>Проверить форму заявки</li><li>Подключить аналитику</li></ul></div>`,
  });
}

function links(id) {
  const existing=relatedRecords('documents',id);
  const panel=recordLinksPanel('documents',id);
  if (!canWork()) return panel;
  const choices=linkModules().filter(m=>m.id!=='documents' && Array.isArray(data[m.records.collection]))
    .map(m=>`<optgroup label="${esc(m.title)}">${data[m.records.collection]
      .filter(row=>!existing.some(e=>e.endpoint.module===m.id && e.endpoint.id===row.id))
      .map(row=>`<option data-module="${esc(m.id)}" value="${esc(row.id)}">${esc(row[m.records.title])}</option>`).join('')}</optgroup>`).join('');
  return `<div class="doc-relations">${panel}
    <details><summary>Управление связями</summary>
      ${choices.includes('<option')?`<div class="actions"><select aria-label="Связать с записью"><option value="">Выбери запись</option>${choices}</select>
        <button type="button" class="button" data-attach>Связать</button></div>`:'<p class="meta">Нет доступных записей для связи.</p>'}
      ${existing.map(({link,record,peer,available},i)=>available && record && link.rule==='document-reference'?
        `<button type="button" class="text-btn" data-detach="${i}">Убрать связь · ${esc(record[peer.records.title])}</button>`:'').join('')}
    </details></div>`;
}

function bindLinks(root,id) {
  const existing=relatedRecords('documents',id);
  const saveLink=async update=>{
    if (await persist(update,'Связи обновлены',['documents'])) render();
  };
  const add=root.querySelector('[data-attach]');
  if (add) add.onclick=()=>{
    const option=root.querySelector('.doc-relations select').selectedOptions[0];
    if (option.value) saveLink(state=>(state.recordLinks??=[]).push({rule:'document-reference',
      from:{module:'documents',id},to:{module:option.dataset.module,id:option.value}}));
  };
  for (const control of root.querySelectorAll('[data-detach]')) control.onclick=()=>{
    const pos=data.recordLinks.indexOf(existing[control.dataset.detach].link);
    if (pos>=0) saveLink(state=>state.recordLinks.splice(pos,1));
  };
}

function editor(doc,history) {
  const editable=canWork();
  const scope=doc.personal?'Только я':'Вся студия';
  const folders=[...new Set(index.filter(d=>d.folder && Boolean(d.personal)===Boolean(doc.personal)).map(d=>d.folder))];
  return `<form id="document-editor">
    <div class="doc-head"><span class="doc-scope">${icon} ${scope}</span>
    <span class="meta" role="status">${doc.id?'Версия '+doc.version+' · '+esc(doc.author)+' · '+date(doc.created):'Новый документ'}</span>
    ${editable?'<button type="submit" class="button primary">Сохранить</button>':''}</div>
    ${editable?`<input name="title" aria-label="Название документа" required maxlength="160" placeholder="Без названия" value="${esc(doc.title)}">
    <label class="doc-folder">Папка<input name="folder" list="doc-folders" maxlength="160" placeholder="Без папки · например, Сайт / Запуск" value="${esc(doc.folder)}"></label>
    <datalist id="doc-folders">${folders.map(f=>`<option value="${esc(f)}"></option>`).join('')}</datalist>`:
    `<h2>${esc(doc.title)}</h2><p class="meta">${esc(doc.folder)}</p>`}
    ${editorBody(doc.body,editable)}
    <p class="dialog-error" role="alert" hidden></p>
    <div class="actions" data-conflict hidden><button type="button" class="button" data-copy>Сохранить личную копию</button>
    <button type="button" class="button" data-refresh>Открыть последнюю версию</button></div>
  </form>
  ${doc.id?`<div class="doc-saved"><div class="actions">
    ${editable && doc.personal?'<button class="button" data-publish>Опубликовать копию</button>':''}
    <button class="button quiet" data-export>Скачать .md</button>
    <button class="button quiet" data-url>Скопировать ссылку</button>
  </div>
  ${doc.personal?'<p class="meta">Ссылка не открывает доступ другим людям.</p>':links(doc.id)}
  ${editable && !doc.personal && isModuleEnabled("skills")?'<details class="skill-review"><summary>@ Обсудить фрагмент с агентом</summary><section></section></details>':""}
  <details class="doc-history"><summary>История · ${history.length}</summary>${history.map(h=>
    `<button type="button" data-version="${h.version}"><b>v${h.version}</b> ${esc(h.author)} <time>${date(h.created)}</time></button>`).join('')}</details></div>`:''}`;
}

function bindDocument(root,doc) {
  const form=root.querySelector('form');
  const status=form.querySelector('[role=status]');
  const alert=form.querySelector('[role=alert]');
  const saved=root.querySelector('.doc-saved');
  const fields=form.elements;
  const submit=form.querySelector('[type=submit]');
  if (submit && doc.id) submit.disabled=true;
  function changed() {
    status.textContent='Не сохранено';
    submit.disabled=false;
    if (saved) saved.hidden=true;
  }
  async function save(payload) {
    if (!root.isConnected || form.hasAttribute('data-studio-paused') || form.inert) return;
    form.inert=true;
    if (saved) saved.hidden=true;
    status.textContent='Сохраняю…';
    alert.hidden=true;
    try {
      const result=await request('',payload);
      if (!root.isConnected) return;
      delete form.dataset.studioDraft;
      if (doc.id===result.id) render();
      else navigate(route(result.id));
    } catch (error) {
      form.inert=false;
      status.textContent='Не сохранено';
      alert.hidden=false;
      alert.textContent=error.message;
      if (error.status===409) form.querySelector('[data-conflict]').hidden=false;
      if (!form.hasAttribute('data-studio-draft') && saved) saved.hidden=false;
    }
  }
  if (canWork()) {
    bindEditor(form);
    form.oninput=changed;
    const values=()=>({title:fields.title.value,folder:fields.folder.value.split('/').map(s=>s.trim()).filter(Boolean).join('/'),body:fields.body.value});
    form.onsubmit=event=>{
      event.preventDefault();
      if (submit.disabled) return;
      save({...values(),...(doc.id?{id:doc.id,version:doc.version}:{version:0,personal:doc.personal})});
    };
    form.onkeydown=event=>{
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='s') {
        event.preventDefault();
        form.requestSubmit();
      }
    };
    form.querySelector('[data-copy]').onclick=()=>save({...values(),version:0,personal:true});
    form.querySelector('[data-refresh]').onclick=()=>{
      if (confirm('Заменить несохранённый текст последней версией?')) render();
    };
  }
  if (!doc.id) { fields.title.focus(); return; }
  bindDiscussion(root,doc);
  bindLinks(root,doc.id);
  root.querySelector('[data-url]').onclick=async event=>{
    const button=event.currentTarget;
    try { await navigator.clipboard.writeText(location.href); button.textContent='Ссылка скопирована'; }
    catch { report(Error('Скопируй адрес из строки браузера.')); }
  };
  root.querySelector('[data-export]').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(['# '+doc.title+'\n\n'+doc.body],{type:'text/markdown;charset=utf-8'}));
    a.download=doc.title.replace(/[\\/:*?"<>|]/g,'-')+'.md';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  function inspect(version,publish=false) {
    if (!root.isConnected || dialog.open || form.hasAttribute('data-studio-draft')) return;
    const apply=canWork() && (publish || version.version!==doc.version);
    dialog.innerHTML=`<div class="dialog-inner doc-review">
      <h2 id="dialog-title">${publish?'Опубликовать для всей студии?':'Версия '+version.version+' · '+date(version.created)}</h2>
      <p class="sub">${publish?'Все участники увидят этот заголовок и текст. Папка, личный оригинал и история останутся только у тебя.':
        esc(version.author)+' · '+esc(version.folder || 'Без папки')+(apply?' · Восстановление добавит новую версию.':'')}</p>
      <h3>${esc(version.title)}</h3><div class="doc-preview">${preview(version.body)}</div>
      <div class="actions">${button('Закрыть','close')}${apply?`<button class="button primary" data-apply>${publish?'Опубликовать копию':'Восстановить'}</button>`:''}</div></div>`;
    if (apply) dialog.querySelector('[data-apply]').onclick=()=>{
      dialog.close();
      save(publish?{title:doc.title,body:doc.body,folder:'',personal:false,version:0}:
        {id:doc.id,version:doc.version,restore:version.version});
    };
    dialog.showModal();
  }
  const publish=root.querySelector('[data-publish]');
  if (publish) publish.onclick=()=>inspect(doc,true);
  for (const control of root.querySelectorAll('[data-version]')) control.onclick=async()=>{
    try { inspect((await request('&id='+doc.id+'&version='+control.dataset.version)).document); }
    catch (error) { report(error); }
  };
}

async function mount(root,id) {
  const panel=root.querySelector('.doc-paper');
  const list=root.querySelector('.doc-list');
  const field=root.querySelector('[data-doc-search]');
  const creating=['new','team'].includes(id);
  try {
    await loadIndex();
    if (!root.isConnected) return;
    if (!id && index.length) {
      id=index[0].id;
      history.replaceState(null,'','#'+route(id));
    }
    list.innerHTML=tree(index,id);
    let timer;
    field.oninput=()=>{
      clearTimeout(timer);
      const query=field.value;
      if (!query) { list.innerHTML=tree(index,id); return; }
      timer=setTimeout(async()=>{
        try {
          const result=await request('&q='+encodeURIComponent(query));
          if (field.value===query) list.innerHTML=tree(result.documents,id);
        } catch (error) { if (root.isConnected) report(error); }
      },220);
    };
    if (!id || creating && !canWork()) { root.outerHTML=welcome(); return; }
    const result=creating?{document:{personal:id==='new',title:'',body:'',folder:''},history:[]}:
      await request('&id='+encodeURIComponent(id));
    if (!root.isConnected) return;
    panel.innerHTML=editor(result.document,result.history);
    bindDocument(panel,result.document);
    const discussion=panel.querySelector('.skill-review');
    if (discussion && location.hash.endsWith('/discussion')) {
      discussion.open=true;
      discussion.scrollIntoView({block:'center'});
    }
  } catch (error) {
    panel.innerHTML=`<p role="alert">${esc(error.message)}</p>`;
  }
}

export default {
  id:'documents',title:'Документы',icon:'▤',
  create:{label:'Личный документ',action:'documents:new'},
  actions:{new(){ if (canWork()) { dialog.close(); navigate(route('new')); } }},
  render() {
    return heading('Документы','')+`<div class="documents">
      <aside class="doc-nav"><input type="search" data-doc-search placeholder="Поиск по тексту" aria-label="Поиск по документам">
        <div class="doc-list"></div></aside>
      <section class="doc-paper">${skeleton('Открываю документы…',4)}</section></div>`;
  },
  afterRender(root,current) {
    const target=root.querySelector('.documents');
    if (target) void mount(target,current.id);
  },
  loadIndex,
  search:()=>index.map(doc=>({kind:'route',id:route(doc.id),label:doc.title,detail:doc.personal?'Только я':'Документ студии',context:doc.folder})),
  records:{
    title:'title',fields:{title:{label:'Название'}},route:doc=>route(doc.id),
    list(state) {
      // References must survive pruning before the asynchronous index arrives.
      const records=new Map(index.filter(doc=>!doc.personal).map(doc=>[doc.id,doc]));
      for (const {from,to} of state.recordLinks ?? []) for (const point of [from,to]) {
        if (point.module==='documents' && !records.has(point.id)) records.set(point.id,{id:point.id});
      }
      return [...records.values()];
    },
  },
};
