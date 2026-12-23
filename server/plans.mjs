import { json } from './http.mjs';
import { studioPersonId, studioTaskAssignees } from './studio-access.mjs';

// Only explicit list items can become steps. Model output never supplies an ID or a command.
function* planLines(answer) {
  let fence='';
  for (const line of answer.split('\n')) {
    const marker=line.trimStart().match(/^`{3,}|^~{3,}/)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim()===marker) fence='';
    } else if (marker) fence=marker;
    else yield line;
  }
}

const normal=title=>title.trim().replace(/\s+/g,' ').toLowerCase();
export function proposedSteps(answer,task) {
  const seen=new Set((task.subtasks??[]).map(step=>normal(step.title)));
  const steps=[];
  for (const line of planLines(answer)) {
    const title=line.trim().match(/^(?:[-*•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/)?.[1].trim();
    if (!title || /^\[[ xX]\]$/.test(title) || title.length>180 || seen.has(normal(title))) continue;
    steps.push(title);
    seen.add(normal(title));
    if (steps.length===20) break;
  }
  return steps;
}

export function proposedFields(answer,task) {
  const changes={};
  const names={Title:'title',Description:'description',Priority:'priority',Название:'title',Описание:'description',Приоритет:'priority'};
  const priorities={low:'low',normal:'normal',high:'high',низкий:'low',обычный:'normal',высокий:'high'};
  for (const line of planLines(answer)) {
    const pair=line.trim().match(/^(Title|Description|Priority|Название|Описание|Приоритет):\s*(.+)$/);
    if (!pair) continue;
    const field=names[pair[1]];
    let value=pair[2].trim();
    if (field==='priority') value=priorities[value.toLowerCase()];
    if (field==='title') value=value.replace(/\s+/g,' ');
    const before=task[field]??(field==='priority'?'normal':'');
    if (typeof value==='string' && value && value!==before && value.length<=(field==='description'?1000:180))
      changes[field]={before,after:value};
  }
  return changes;
}

export async function checkPlan(db,studio,user,prior,task,version,review) {
  const fields=review.fields??[];
  if (!Array.isArray(fields) || fields.length>3 || new Set(fields).size!==fields.length) return false;
  if (typeof review.id!=='string' || version!==review.version || !Array.isArray(review.indices) ||
      (!review.indices.length && !fields.length) || review.indices.length>20 || new Set(review.indices).size!==review.indices.length) return false;
  const job=await db.prepare("SELECT answer FROM studio_connect WHERE studio_id=? AND user_id=? AND task_id=? AND id=? AND state='done' AND plan_revision IS NOT NULL AND expires_at>?")
    .bind(studio,user,task.id,review.id,Date.now()).first();
  if (!job?.answer) return false;
  const changes=proposedFields(job.answer,prior);
  if (!fields.every(key=>typeof key==='string' && Object.hasOwn(changes,key) && task[key]===changes[key].after)) return false;
  if (fields.length && await db.prepare(`SELECT 1 FROM studio_workspaces w,
    json_each(w.payload,'$.recordLinks') l,json_each(w.payload,'$.linkRules') r,json_each(r.value,'$.fields') f
    WHERE w.studio_id=? AND json_extract(l.value,'$.to.module')='tasks' AND json_extract(l.value,'$.to.id')=?
      AND json_extract(l.value,'$.rule')=json_extract(r.value,'$.id') AND json_extract(f.value,'$.mode')='live'
      AND json_extract(f.value,'$.to') IN (SELECT value FROM json_each(?)) LIMIT 1`)
    .bind(studio,task.id,JSON.stringify(fields)).first()) return false;
  const choices=proposedSteps(job.answer,prior);
  const steps=task.subtasks??[];
  const titles=steps.map(step=>normal(step.title));
  return review.indices.every(i=>Number.isInteger(i) && choices[i] && titles.filter(t=>t===normal(choices[i])).length===1 &&
    steps.some(s=>s.id===review.id+':'+i && s.title===choices[i] && !s.done));
}

// Construct decision metadata from the live job, never from a client-supplied label or author.
export async function planDecision(studio,email,user,task,id,review=null) {
  const author=await studioPersonId(studio,email);
  return {
    sql:`INSERT INTO plan_decisions(job,studio_id,task_id,actor,executor,agent_revision,decision,task_revision,fields,steps,decided_at)
      SELECT c.id,c.studio_id,c.task_id,?,
        CASE WHEN a.owner_email IS NOT NULL THEN 'Личный агент'
             WHEN a.audience IS NOT NULL OR a.managers_only=1 THEN 'Агент с ограниченным доступом'
             ELSE COALESCE(a.name,'') END ||
        CASE WHEN r.id IS NOT NULL THEN ' · API' WHEN c.engine='opencode' THEN ' · OpenCode' ELSE ' · Codex' END,
        c.agent_revision,CASE WHEN ? THEN 'accepted' WHEN c.state='done' THEN 'rejected'
          WHEN c.state IN ('error','unknown','declined') THEN 'error' ELSE 'cancelled' END,
        CASE WHEN ? THEN (SELECT t.revision FROM studio_tasks t WHERE t.studio_id=c.studio_id AND t.task_id=c.task_id) END,?,?,?
      FROM studio_connect c LEFT JOIN studio_agents a ON a.studio_id=c.studio_id AND a.id=c.agent_id
      LEFT JOIN ai_runs r ON r.id=c.id AND r.studio_id=c.studio_id
      WHERE c.studio_id=? AND c.user_id=? AND c.task_id=? AND c.id=? AND c.plan_revision IS NOT NULL`,
    args:[author,Number(Boolean(review)),Number(Boolean(review)),JSON.stringify(review?.fields??[]),review?.indices.length??0,Date.now(),studio,user,task,id]
  };
}

export async function planJournal(db,access,email,userId,task) {
  if (access.hiddenModules.includes('tasks')) return json({message:'Модуль задач выключен.'},403);
  if (!task || task.length>180) return json({message:'Укажи задачу.'},400);
  const {results}=await db.prepare(`SELECT d.actor,d.executor,d.agent_revision AS version,d.task_revision AS revision,d.decision,d.fields,d.steps,
    d.decided_at AS at,CASE WHEN r.payer='studio' THEN r.tokens END AS tokens
    FROM plan_decisions d JOIN studio_tasks t ON t.studio_id=d.studio_id AND t.task_id=d.task_id
    LEFT JOIN ai_runs r ON r.studio_id=d.studio_id AND r.id=d.job
    WHERE d.studio_id=? AND d.task_id=? AND d.decided_at>? ORDER BY d.decided_at DESC LIMIT 50`)
    .bind(access.id,task,Date.now()-30*86400000).all();
  const people=results.length?await studioTaskAssignees(db,access,email,userId):[];
  return json({entries:results.map(({actor,fields,executor,...row})=>{
    const person=people.find(p=>p.id===actor);
    return {...row,author:person?.self?'Ты':(person?.name||'Бывший участник')+' · '+actor.slice(0,6),
      executor:executor.replace(/^ · /,''),fields:JSON.parse(fields)};
  })});
}
