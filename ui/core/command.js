import { data, saving } from './store.js';
import { $, dialog, empty, esc } from './ui.js';
import { navigate } from './navigation.js';
import { enabledModules } from './modules.js';
import { searchShortcutEnabled } from './profile.js';
import { showIdea } from '../modules/ideas.js';
import { openDialog } from '../workspace/forms.js';
import { viewState } from '../workspace/state.js';
import { closeBoardPanel } from '../workspace/actions.js';

let commandMatches=[];

let commandIndex=0;

function openCommand() {
  if (!data || saving || dialog.open) return;
  dialog.innerHTML=`<section class="command-panel">
    <h2 id="dialog-title">Быстрый поиск</h2>
    <input id="command-query" type="text" role="combobox" aria-label="Поиск по студии" aria-expanded="true" aria-controls="command-results" aria-autocomplete="list" placeholder="Проект, задача, идея или документ" autocomplete="off">
    <div class="command-results" id="command-results" role="listbox" aria-label="Результаты поиска"></div>
    <p class="command-foot"><kbd>↑</kbd><kbd>↓</kbd> выбор <kbd>Enter</kbd> открыть <kbd>Esc</kbd> закрыть</p>
    </section>`;
  updateCommand('');
  dialog.showModal();
  const input=$('#command-query');
  input.focus();
  for (const module of enabledModules()) if (module.loadIndex) {
    module.loadIndex().then(()=>{
      if (dialog.open && input.isConnected) updateCommand(input.value);
    }).catch(()=>{ /* The other modules remain searchable offline. */ });
  }
}

function updateCommand(value) {
  const query=value.trim().toLocaleLowerCase('ru-RU');
  const modules=enabledModules();
  const pages=modules.map(({id,title:label})=>({kind:'route',id,label,detail:'Раздел'}));
  if (modules.some(m=>m.id==='overview') && modules.some(m=>m.id==='tasks'))
    pages.push({kind:'route',id:'overview',label:'Мой день',detail:'Приоритеты и помощник'});
  const records=query ? modules.flatMap(module=>module.search?.() ?? []) : [];
  commandMatches=[...pages,...records]
    .filter(result=>[result.label,result.context].join(' ').toLocaleLowerCase('ru-RU').includes(query))
    .slice(0,12);
  commandIndex=0;
  $('#command-results').innerHTML=commandMatches.length ? commandMatches.map((result,index)=>`<button type="button" id="command-result-${index}" role="option" aria-selected="false" tabindex="-1" class="command-result" data-action="command-pick" data-index="${index}"><span>${esc(result.label)}</span><span>${esc(result.detail)}</span></button>`).join('')
    : empty('Совпадений нет.');
  highlightCommand();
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
  if (event.key==='Escape' && viewState.boardPanel && !dialog.open) {
    closeBoardPanel(true);
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k') {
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
