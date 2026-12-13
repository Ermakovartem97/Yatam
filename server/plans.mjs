// Only explicit list items can become steps. Model output never supplies an ID or a command.
const normal=title=>title.trim().replace(/\s+/g,' ').toLowerCase();
export function proposedSteps(answer,task) {
  const seen=new Set((task.subtasks??[]).map(step=>normal(step.title)));
  const steps=[];
  for (const line of answer.split('\n')) {
    const title=line.trim().match(/^(?:[-*•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/)?.[1].trim();
    if (!title || title.length>180 || seen.has(normal(title))) continue;
    steps.push(title);
    seen.add(normal(title));
    if (steps.length===20) break;
  }
  return steps;
}

export async function checkPlan(db,studio,user,prior,task,version,review) {
  if (typeof review.id!=='string' || version!==review.version || !Array.isArray(review.indices) ||
      !review.indices.length || review.indices.length>20 || new Set(review.indices).size!==review.indices.length) return false;
  const job=await db.prepare("SELECT answer FROM studio_connect WHERE studio_id=? AND user_id=? AND task_id=? AND id=? AND state='done' AND plan_revision IS NOT NULL AND expires_at>?")
    .bind(studio,user,task.id,review.id,Date.now()).first();
  if (!job?.answer) return false;
  const choices=proposedSteps(job.answer,prior);
  const steps=task.subtasks??[];
  const seen=new Set(steps.map(step=>normal(step.title)));
  if (seen.size!==steps.length) return false;
  return review.indices.every(i=>Number.isInteger(i) && choices[i] &&
    steps.some(s=>s.id===review.id+':'+i && s.title===choices[i] && !s.done));
}
