import { json } from './http.mjs';
import { workspaceLimit } from './history.mjs';
import { studioTaskAssignees, studioWriteAllowed, studioWriteParams, workspaceModulesAllowed } from './studio-access.mjs';

// Indexed normal case, with the original lookup for ambiguous pre-migration IDs.
export const taskExists=`(EXISTS (SELECT 1 FROM studio_tasks WHERE studio_id=? AND task_id=?)
  OR EXISTS (SELECT 1 FROM studio_workspaces w, json_each(w.payload,'$.tasks') task
    WHERE w.studio_id=? AND json_extract(w.payload,task.fullkey || '.id')=?))`;
export const taskParams=(studio,task)=>[studio,task,studio,task];

export function invalidSubtasks(task) {
  const steps=task?.subtasks;
  return steps!==undefined && (!Array.isArray(steps) || steps.length>50 || steps.some(step=>
    typeof step?.id!=='string' || !step.id || step.id.length>60 || typeof step.title!=='string' ||
    !step.title.trim() || step.title.length>180 || typeof step.done!=='boolean') ||
    new Set(steps.map(step=>step.id)).size!==steps.length);
}

const conflict=()=>json({code:'workspace_conflict',message:'Карточка или доска изменилась. Черновик остался в этой вкладке.'},409);

// A task revision is the workspace revision at its last edit. Unrelated edits do not invalidate it.
export async function writeTask(db,access,email,userId,creator,input) {
  const {revision,task,action}=input ?? {};
  const studio=access.id;
  if (access.hiddenModules.includes('tasks')) return json({code:'module_disabled',modules:['tasks'],message:'Модуль задач выключен.'},409);
  if (!Number.isSafeInteger(revision) || revision<1 || !['create','update'].includes(action) ||
      typeof task?.id!=='string' || !task.id || task.id.length>180 || typeof task.title!=='string' ||
      !task.title.trim() || invalidSubtasks(task)) return json({message:'Проверь задачу и её шаги.'},400);

  const update=action==='update';
  const row=update?await db.prepare('SELECT revision,payload FROM studio_tasks WHERE studio_id=? AND task_id=?')
    .bind(studio,task.id).first():null;
  if (update && (!row || row.revision>revision)) return conflict();
  const prior=row && JSON.parse(row.payload);
  if (task.assigneeId && task.assigneeId!==prior?.assigneeId) {
    const people=await studioTaskAssignees(db,access,email,userId);
    if (!people.some(person=>person.id===task.assigneeId)) return json({message:'Выбери участника студии.'},400);
  }
  const guard=`${studioWriteAllowed} AND ${workspaceModulesAllowed}`;
  const permissions=[...studioWriteParams(access,email,creator),studio,0,'["tasks"]'];
  const payload=JSON.stringify(task);
  const info=JSON.stringify({at:Date.now(),author:email,modules:['tasks'],taskWrite:update?task.id:undefined});
  const bytes=new TextEncoder().encode(payload).length;
  // Validate references against the current board even when a different card was saved first.
  const context=`revision>=?
    AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(payload,'$.projects') p WHERE json_extract(p.value,'$.id')=?))
    AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(COALESCE(json_extract(payload,'$.taskColumns'),
      '[{"id":"todo"},{"id":"doing"},{"id":"done"}]')) c WHERE json_extract(c.value,'$.id')=?))`;
  const project=task.project && task.project!==prior?.project?task.project:null;
  const stage=task.stage && task.stage!==prior?.stage?task.stage:null;
  if ([project,stage].some(value=>value!==null && typeof value!=='string')) return conflict();
  const checks=[revision,project,project,stage,stage];
  let result;
  if (update) {
    const growth=bytes-new TextEncoder().encode(row.payload).length;
    result=await db.prepare(`UPDATE studio_tasks SET payload=?,change_info=?,
        revision=(SELECT revision+1 FROM studio_workspaces WHERE studio_id=?)
      WHERE studio_id=? AND task_id=? AND revision=? AND ${guard}
        AND EXISTS (SELECT 1 FROM studio_workspaces WHERE studio_id=? AND ${context}
          AND length(CAST(payload AS BLOB))+?<=?)
      RETURNING revision`)
      .bind(payload,info,studio,studio,task.id,row.revision,...permissions,studio,...checks,growth,workspaceLimit).first();
  } else {
    // Allocate the number and append in one statement, even for two creators with the same base.
    result=await db.prepare(`UPDATE studio_workspaces SET revision=revision+1, change_info=?,
      payload=json_set(payload,'$.tasks[#]',json_set(?,'$.number',json_extract(payload,'$.nextTaskNumber')),
        '$.nextTaskNumber',json_extract(payload,'$.nextTaskNumber')+1)
      WHERE studio_id=? AND ${guard} AND ${context}
        AND json_type(payload,'$.nextTaskNumber')='integer'
        AND json_extract(payload,'$.nextTaskNumber') BETWEEN 1 AND 9007199254740990
        AND NOT EXISTS (SELECT 1 FROM json_each(payload,'$.tasks') t
          WHERE json_extract(t.value,'$.id')=? OR json_extract(t.value,'$.number')>=json_extract(payload,'$.nextTaskNumber'))
        AND length(CAST(payload AS BLOB))+?<=?
      RETURNING revision, json_extract(payload,'$.nextTaskNumber')-1 AS number`)
      .bind(info,payload,studio,...permissions,...checks,task.id,bytes+32,workspaceLimit).first();
  }
  if (!result) return conflict();
  if (result.revision===revision+1 && (update || result.number===task.number)) return json({revision:result.revision});
  // Never attach a newer revision to a stale local copy.
  const latest=await db.prepare('SELECT revision,payload FROM studio_workspaces WHERE studio_id=?').bind(studio).first();
  return json({revision:latest.revision,data:JSON.parse(latest.payload)});
}
