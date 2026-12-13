// Only split a write when the entire change can be described by a single task.
export function singleTaskChange(before,after,scope,moveId=null) {
  if (!before || scope.length!==1 || scope[0]!=='tasks') return null;
  const {tasks:old,nextTaskNumber:counter,...rest}=before;
  const {tasks,nextTaskNumber,...other}=after;
  if (JSON.stringify(rest)!==JSON.stringify(other)) return null;
  const ids=new Set();
  for (const task of tasks) {
    if (typeof task?.id!=='string' || !task.id || task.id.length>180 || ids.has(task.id)) return null;
    ids.add(task.id);
  }
  if (tasks.length===old.length+1) {
    const next=old.reduce((n,t)=>Math.max(n,t.number+1),counter ?? 1);
    if (!Number.isSafeInteger(next) || nextTaskNumber!==next+1 || tasks.at(-1).number!==next ||
        !old.every((item,i)=>JSON.stringify(item)===JSON.stringify(tasks[i]))) return null;
    return {action:'create',task:tasks.at(-1)};
  }
  if (counter!==nextTaskNumber) return null;
  if (tasks.length===old.length-1) {
    const removed=old.find(t=>!ids.has(t.id));
    if (removed?.id && JSON.stringify(old.filter(t=>t.id!==removed.id))===JSON.stringify(tasks)) {
      return {action:'delete',task:{id:removed.id}};
    }
    return null;
  }
  if (tasks.length!==old.length) return null;
  if (moveId) {
    const index=tasks.findIndex(t=>t.id===moveId);
    const others=list=>JSON.stringify(list.filter(t=>t.id!==moveId));
    if (index<0 || others(old)!==others(tasks)) return null;
    return {action:'move',task:tasks[index],before:tasks[index+1]?.id ?? null};
  }
  let changed;
  for (const [i,task] of tasks.entries()) {
    if (old[i]?.id!==task.id) return null;
    if (JSON.stringify(old[i])===JSON.stringify(task)) continue;
    if (changed) return null;
    changed=task;
  }
  return changed?{action:'update',task:changed}:null;
}
