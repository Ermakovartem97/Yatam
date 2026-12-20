import { viewState } from './state.js';

// Keep unfinished searches inside this studio's page, never in shared storage.
const initial={taskSearch:'',taskFilter:'',taskOwner:'',taskTag:'',taskType:'',taskPriority:'',taskView:'board',hideCompleted:false};
const positions=new Map();
let displayed;
const searchSelector='[data-filter="taskSearch"]';

document.addEventListener('focusin',event=>{
  if (event.target.closest('main') && displayed) displayed.search=event.target.matches(searchSelector);
});

export function boardBatches() {
  return displayed ? (displayed.batches ??= new Map()) : new Map();
}

export const batchObserver=new IntersectionObserver(entries=>{
  for (const {target,isIntersecting} of entries) {
    if (isIntersecting && target.isConnected && !target.contains(document.activeElement))
      target.dispatchEvent(new Event('load-batch'));
  }
},{rootMargin:'500px'});

export function changeBoard(route,available) {
  batchObserver.disconnect();
  const previous=document.querySelector('#task-results');
  const search=document.querySelector(searchSelector);
  if (displayed && previous) {
    displayed.scroll={left:previous.scrollLeft,top:previous.scrollTop};
    displayed.y=window.scrollY;
    displayed.filters=Object.fromEntries(Object.keys(initial).map(key=>[key,viewState[key]]));
    if (search) displayed.selection=[search.selectionStart,search.selectionEnd];
  }
  if (!available) positions.clear();
  const key=route.page==='tasks' ? 'tasks' : route.page==='project' && route.tab==='tasks' ? 'project/'+route.id : null;
  const last=displayed;
  displayed=null;
  if (available && key) {
    if (!positions.has(key)) positions.set(key,{});
    displayed=positions.get(key);
    if (displayed!==last) Object.assign(viewState,displayed.filters ?? initial);
  }
  const position=displayed;
  const focused=search && document.activeElement===search;
  return ()=>{
    const results=document.querySelector('#task-results');
    if (!results || !position) return;
    if (position.scroll) results.scrollTo(position.scroll);
    if (position.y!==undefined) window.scrollTo({top:position.y});
    if (position.selection && (focused || position!==last && position.search)) {
      const field=document.querySelector(searchSelector);
      field?.focus({preventScroll:true});
      field?.setSelectionRange(...position.selection);
    }
  };
}
