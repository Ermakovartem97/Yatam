import { railIcon } from './rail.js';
import { data, saving } from './store.js';
import { $, dialog, empty, esc } from './ui.js';
import { navigate } from './navigation.js';
import { enabledModules } from './modules.js';
import { searchShortcutEnabled } from './profile.js';
import { showIdea } from '../modules/ideas.js';
import { openDialog } from '../workspace/forms.js';
import { viewState } from '../workspace/state.js';
import { closeBoardPanel } from '../workspace/actions.js';

const limit=12;
let commandMatches=[];
let commandIndex=0;

function openCommand() {
  if (!data || saving || dialog.open) return;
  dialog.innerHTML=`<section class="command-panel">
    <header><h2 id="dialog-title">Быстрый поиск</h2><button type="button" class="button quiet" data-action="close" aria-label="Закрыть поиск">×</button></header>
    <input id="command-query" type="text" role="combobox" aria-label="Поиск по студии" aria-expanded="true" aria-controls="command-results" aria-autocomplete="list" placeholder="Проект, задача, идея или документ" autocomplete="off">
    <div class="command-results" id="command-results" role="listbox" aria-label="Результаты поиска"></div>
    <p class="command-foot"><span role="status" id="command-count"></span><span class="command-keys"><kbd>↑</kbd><kbd>↓</kbd> выбор <kbd>Enter</kbd> открыть <kbd>Esc</kbd> закрыть</span></p>
    </section>`;
  updateCommand('');
  dialog.showModal();
  const input=$('#command-query');
  input.focus();
  for (const module of enabledModules()) if (module.loadIndex) {
    module.loadIndex().then(()=>{
      if (dialog.open && input.isConnected) updateCommand(input.value,true);
    }).catch(()=>{ /* The other modules remain searchable offline. */ });
  }
}

function updateCommand(value,refresh=false) {
  const query=value.trim().toLocaleLowerCase('ru-RU');
  const previous=refresh && commandMatches[commandIndex];
  const modules=enabledModules();
  const buckets=[[],[],[],[]];
  let total=0;
  function collect(result,module) {
    const title=String(result.label).toLocaleLowerCase('ru-RU');
    const rank=!query || title===query?0:title.startsWith(query)?1:title.includes(query)?2:3;
    if (rank===3 && !String(result.context ?? '').toLocaleLowerCase('ru-RU').includes(query)) return;
    if (buckets[rank].length<limit) buckets[rank].push({...result,module:module.id});
    total++;
  }
  for (const module of modules) {
    const day=module.id==='overview' && modules.some(m=>m.id==='tasks');
    collect({kind:'route',id:module.id,label:module.title,detail:'Раздел',context:day?'Мой день':''},module);
    if (query && module.search) for (const result of module.search()) collect(result,module);
  }
  commandMatches=buckets.flat().slice(0,limit);
  commandIndex=previous?Math.max(0,commandMatches.findIndex(r=>r.kind===previous.kind && r.id===previous.id && r.label===previous.label)):0;
  $('#command-count').textContent=total>limit?'Первые '+limit+' из '+total:'Найдено · '+total;
  const list=$('#command-results');
  list.innerHTML=commandMatches.length ? commandMatches.map((result,index)=>`<button type="button" id="command-result-${index}" role="option" aria-selected="false" tabindex="-1" class="command-result" data-action="command-pick" data-index="${index}">
    ${railIcon(result.module,'')}<span>${esc(result.label)}</span><small>${esc(result.detail)}</small></button>`).join('')
    : empty('Совпадений нет. Попробуй часть названия или номер задачи.');
  if (!refresh) list.scrollTop=0;
  highlightCommand(refresh);
}

function highlightCommand(scroll=false) {
  const query=$('#command-query');
  const selected=$('#command-result-'+commandIndex);
  dialog.querySelectorAll('.command-result').forEach(element=>{
    const active=element===selected;
    element.classList.toggle('is-current',active);
    element.setAttribute('aria-selected',active);
  });
  if (selected) {
    query.setAttribute('aria-activedescendant',selected.id);
    if (scroll) selected.scrollIntoView({block:'nearest'});
  } else query.removeAttribute('aria-activedescendant');
}

function pickCommand(index) {
  const result=commandMatches[index];
  if (!result) return;
  dialog.close();
  if (result.kind==='route') navigate(result.id);
  else if (result.kind==='idea') showIdea(result.id);
  else openDialog(result.kind,result.id);
}

document.addEventListener('keydown',event=>{
  if (event.isComposing) return;
  if (event.key==='Escape' && viewState.boardPanel && !dialog.open) {
    closeBoardPanel(true);
    return;
  }
  if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase()==='k' || event.code==='KeyK')) {
    if (!searchShortcutEnabled() || !data || !enabledModules().length) return;
    if (dialog.open && !$('#command-query')) return;
    event.preventDefault();
    if (dialog.open) $('#command-query').focus();
    else openCommand();
    return;
  }
  if (event.target.id!=='command-query' || !commandMatches.length) return;
  if (event.key==='Enter') {
    event.preventDefault();
    if (!saving) pickCommand(commandIndex);
  } else if (event.key==='ArrowDown' || event.key==='ArrowUp') {
    event.preventDefault();
    commandIndex=(commandIndex+(event.key==='ArrowDown'?1:-1)+commandMatches.length)%commandMatches.length;
    highlightCommand(true);
  }
});

export { openCommand, pickCommand, updateCommand };
