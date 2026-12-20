import { checkPlan, planDecision } from './plans.mjs';
import { json } from './http.mjs';
import { studioTaskAssignees, studioWriteAllowed, studioWriteParams, workspaceModulesAllowed } from './studio-access.mjs';

// Indexed normal case, with the original lookup for ambiguous pre-migration IDs.
export const taskExists=`(EXISTS (SELECT 1 FROM studio_tasks WHERE studio_id=? AND task_id=?)
  OR EXISTS (SELECT 1 FROM studio_workspaces w, json_each(w.payload,'$.tasks') task
    WHERE w.row_mode=0 AND w.studio_id=? AND json_extract(w.payload,task.fullkey || '.id')=?))`;
export const taskParams=(studio,task)=>[studio,task,studio,task];

export function invalidSubtasks(task) {
  const steps=task?.subtasks;
  return steps!==undefined && (!Array.isArray(steps) || steps.length>50 || steps.some(step=>
    typeof step?.id!=='string' || !step.id || step.id.length>60 || typeof step.title!=='string' ||
    !step.title.trim() || step.title.length>180 || typeof step.done!=='boolean') ||
    new Set(steps.map(step=>step.id)).size!==steps.length);
}

const conflict=()=>json({code:'workspace_conflict',message:'Карточка или доска изменилась. Черновик остался в этой вкладке.'},409);

// The snapshot and the task operation are committed in one database batch.
// A random write ID gates every dependent statement if another transaction wins.
export async function writeTask(db,access,email,userId,creator,input,publication) {
  const {revision,task,action,before=null,review}=input ?? {};
  const studio=access.id;
  const create=action==='create', remove=action==='delete', move=action==='move';
  if (access.hiddenModules.includes('tasks')) return json({code:'module_disabled',modules:['tasks'],message:'Модуль задач выключен.'},409);
  if (!Number.isSafeInteger(revision) || revision<0 || (!create && revision===0) ||
      !['create','update','delete','move'].includes(action) ||
      typeof task?.id!=='string' || !task.id || task.id.length>180 ||
      (before!==null && (typeof before!=='string' || before===task.id)) ||
      (!remove && (typeof task.title!=='string' || !task.title.trim() || invalidSubtasks(task)))) {
    return json({message:'Проверь задачу и её шаги.'},400);
  }
  if (review && action!=='update') return conflict();
  const permissions=[...studioWriteParams(access,email,creator),studio,0,'["tasks"]'];
  const guard=`${studioWriteAllowed} AND ${workspaceModulesAllowed}`;
  const info=JSON.stringify({at:Date.now(),author:email,modules:['tasks'],card:task.id,operation:crypto.randomUUID()});
  const eligible=async()=>!task.assigneeId || (await studioTaskAssignees(db,access,email,userId)).some(p=>p.id===task.assigneeId);
  const unavailable=()=>json({message:'Выбери участника студии.'},400);
  if (create && revision===0) {
    if (!await eligible()) return unavailable();
    const data={projects:[],ideas:[],tasks:[{...task,number:1}],nextTaskNumber:2,transactions:[],services:[],models:{},demo:false};
    if (task.project || !['todo','doing','done'].includes(task.stage)) return conflict();
    const first=await db.prepare(`INSERT OR IGNORE INTO studio_workspaces(studio_id,revision,payload,change_info)
      SELECT ?,1,?,? WHERE ${guard}`).bind(studio,JSON.stringify(data),info,...permissions).run();
    if (first.meta.changes) return json({revision:1,data});
  }

  // A burst of ten independent edits can take ten turns at the workspace revision.
  // Only retry a lost compare-and-swap. A newer task revision still conflicts immediately.
  for (let attempt=0;attempt<10;attempt++) {
    const row=await db.prepare(`SELECT w.revision AS current,t.revision,t.position,t.payload,
        a.position AS anchor,COALESCE(w.task_counter,json_extract(w.payload,'$.nextTaskNumber'),1) AS counter,
        json_extract(w.payload,'$.taskColumns') AS columns,
        (SELECT count(*) FROM studio_tasks WHERE studio_id=w.studio_id) AS total,
        CASE WHEN w.row_mode=0 THEN json_array_length(w.payload,'$.tasks') END AS expected,
        CASE WHEN (SELECT verified FROM studio_record_state WHERE studio_id=w.studio_id)=1 THEN
          EXISTS(SELECT 1 FROM studio_records WHERE studio_id=w.studio_id AND kind='projects' AND record_id=?)
          ELSE EXISTS(SELECT 1 FROM json_each(w.payload,'$.projects') p WHERE json_extract(p.value,'$.id')=?) END AS project_exists,
        EXISTS(SELECT 1 FROM json_each(w.payload,'$.recordLinks') l WHERE
          (json_extract(l.value,'$.from.module')='tasks' AND json_extract(l.value,'$.from.id')=?) OR
          (json_extract(l.value,'$.to.module')='tasks' AND json_extract(l.value,'$.to.id')=?)) AS linked
      FROM studio_workspaces w LEFT JOIN studio_tasks t ON t.studio_id=w.studio_id AND t.task_id=?
      LEFT JOIN studio_tasks a ON a.studio_id=w.studio_id AND a.task_id=? WHERE w.studio_id=?`)
      .bind(typeof task.project==='string'?task.project:null,typeof task.project==='string'?task.project:null,task.id,task.id,task.id,before,studio).first();
    if (!create && row?.revision>revision) return json({code:'workspace_conflict',current:JSON.parse(row.payload),message:'Задачу уже изменили. Твои правки остались в черновике.'},409);
    if (!row || row.current<revision || (row.expected!==null && row.expected!==row.total) ||
        (create ? row.payload!==null : !row.payload) ||
        (move && before!==null && row.anchor===null) || (remove && row.linked)) return conflict();
    const prior=row.payload && JSON.parse(row.payload);
    if (review && !await checkPlan(db,studio,userId,prior,task,row.revision,review))
      return json({message:'План изменился или закрыт. Обнови задачу и повторно проверь выбранные шаги.'},409);
    if (!remove) {
      if (task.assigneeId!==prior?.assigneeId && !await eligible()) return unavailable();
      if (task.project && task.project!==prior?.project && !row.project_exists) return conflict();
      const columns=row.columns?JSON.parse(row.columns).map(c=>c.id):['todo','doing','done'];
      if (task.stage && task.stage!==prior?.stage && !columns.includes(task.stage)) return conflict();
    }
    let number=row.counter;
    if (create) {
      const highest=await db.prepare("SELECT max(json_extract(payload,'$.number')) AS n FROM studio_tasks WHERE studio_id=?").bind(studio).first();
      number=Math.max(1,number,(highest.n ?? 0)+1);
      if (!Number.isSafeInteger(number+1)) return conflict();
    }
    const payload=JSON.stringify(create?{...task,number}:task);
    const next=row.current+1;
    const batch=[{sql:`UPDATE studio_workspaces SET revision=?,row_mode=1,change_info=?,
      task_counter=CASE WHEN ? THEN ? ELSE task_counter END
      WHERE studio_id=? AND revision=? AND ${guard}`,
      args:[next,info,Number(create),number+1,studio,row.current,...permissions]}];
    function add(sql,...args) {
      batch.push({sql:sql+' AND EXISTS (SELECT 1 FROM studio_workspaces WHERE studio_id=? AND change_info=?)',
        args:[...args,studio,info]});
    }
    if (publication) {
      batch[0].sql+=' AND '+publication.guard;
      batch[0].args.push(...publication.args);
      add('UPDATE flow_runs SET published=1 WHERE id=?',publication.id);
    }
    if (create) {
      add('INSERT INTO studio_tasks(studio_id,task_id,position,revision,payload) SELECT ?,?,?,?,? WHERE 1',
        studio,task.id,row.total,next,payload);
    } else if (remove) {
      add('DELETE FROM studio_task_comments WHERE studio_id=? AND task_id=?',studio,task.id);
      add('DELETE FROM studio_tasks WHERE studio_id=? AND task_id=?',studio,task.id);
      add('UPDATE studio_tasks SET position=position-1 WHERE studio_id=? AND position>?',studio,row.position);
    } else {
      let position=row.position;
      if (move) {
        const anchor=row.anchor ?? row.total;
        position=anchor>row.position?anchor-1:anchor;
        add('UPDATE studio_tasks SET position=position+? WHERE studio_id=? AND position BETWEEN ? AND ? AND task_id<>?',
          position>row.position?-1:1,studio,Math.min(position,row.position),Math.max(position,row.position),task.id);
      }
      add('UPDATE studio_tasks SET payload=?,position=?,revision=?,change_info=NULL WHERE studio_id=? AND task_id=?',
        payload,position,next,studio,task.id);
    }
    if (review) {
      // The same transaction consumes the live result, archives it and saves the task.
      batch[0].sql+=" AND EXISTS(SELECT 1 FROM studio_connect WHERE studio_id=? AND user_id=? AND task_id=? AND id=? AND state='done' AND expires_at>?)";
      batch[0].args.push(studio,userId,task.id,review.id,Date.now());
      const decision=await planDecision(studio,email,userId,task.id,review.id,review);
      add(decision.sql,...decision.args);
      add('DELETE FROM studio_connect WHERE studio_id=? AND user_id=? AND task_id=? AND id=?',studio,userId,task.id,review.id);
      add("UPDATE connect_history SET state='accepted',ended_at=? WHERE studio_id=? AND user_id=? AND id=?",Date.now(),studio,userId,review.id);
    }
    const [saved]=await db.batch(batch);
    if (!saved.rowsAffected) continue;
    if (revision===row.current && (!create || number===task.number)) return json({revision:next});
    const latest=await db.prepare('SELECT revision,payload FROM workspace_current WHERE studio_id=?').bind(studio).first();
    return json({revision:latest.revision,data:JSON.parse(latest.payload)});
  }
  return conflict();
}
