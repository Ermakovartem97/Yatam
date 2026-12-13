// Only split a write when the entire change can be described by a single task.
export function singleTaskChange(before,after,scope) {
  if (!before || scope.length!==1 || scope[0]!=='tasks') return null;
  const {tasks:old,nextTaskNumber:counter,...rest}=before;
  const {tasks,nextTaskNumber,...other}=after;
  if (JSON.stringify(rest)!==JSON.stringify(other)) return null;
  const ids=new Set();
  for (const task of tasks) {
    if (typeof task?.id!=='string' || !task.id || task.id.length>180 || ids.has(task.id)) return null;
    ids.add(task.id);
  }
  if (tasks.length===old.length+1 && old.every(t=>Number.isSafeInteger(t.number) && t.number<counter) && Number.isSafeInteger(counter) && nextTaskNumber===counter+1 &&
      tasks.at(-1).number===counter && old.every((item,i)=>JSON.stringify(item)===JSON.stringify(tasks[i]))) {
    return {action:'create',task:tasks.at(-1)};
  }
  if (tasks.length!==old.length || counter!==nextTaskNumber) return null;
  let changed;
  for (const [i,task] of tasks.entries()) {
    if (old[i]?.id!==task.id) return null;
    if (JSON.stringify(old[i])===JSON.stringify(task)) continue;
    if (changed) return null;
    changed=task;
  }
  return changed?{action:'update',task:changed}:null;
}
