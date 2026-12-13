import { json } from './http.mjs';
import { studioManagers, studioWriteAllowed, studioWriteParams } from './studio-access.mjs';

// Daily and multi-module checkpoints are complete. A card edit stores the inverse
// operation [id, old position, old payload, old counter] against the next revision.
export function validUndo(value) {
  if (!Array.isArray(value) || value.length!==4) return false;
  const [id,index,task,counter]=value;
  return typeof id==='string' && id.length>0 && id.length<=180 &&
    (counter===null || Number.isSafeInteger(counter)) &&
    (task===null ? index===null : task.id===id && Number.isSafeInteger(index) && index>=0);
}

export function rewind(data,undo) {
  if (!validUndo(undo)) throw Error('Invalid undo');
  const [id,index,task,counter]=undo;
  const at=data.tasks.findIndex(item=>item.id===id);
  if (at!==-1) data.tasks.splice(at,1);
  if (!task && at===-1 || task && index>data.tasks.length) throw Error('Missing task revision');
  if (task) data.tasks.splice(index,0,task);
  if (counter===null) delete data.nextTaskNumber;
  else data.nextTaskNumber=counter;
}

async function materialize(db,id,revision,restore) {
  const versions=await db.prepare(`SELECT revision,payload FROM studio_history WHERE studio_id=? AND revision>=?
    AND revision<=COALESCE((SELECT min(revision) FROM studio_history WHERE studio_id=? AND revision>=?
      AND substr(payload,1,1)<>'['),?) ORDER BY revision`).bind(id,restore,id,restore,revision).all();
  const undo=[];
  let data;
  for (const row of versions.results) {
    if (row.revision!==restore+undo.length) return null;
    const value=JSON.parse(row.payload);
    if (!Array.isArray(value)) { data=value; break; }
    undo.push(value);
  }
  if (!data) {
    if (restore+undo.length!==revision) return null;
    const row=await db.prepare('SELECT payload FROM workspace_current WHERE studio_id=? AND revision=?').bind(id,revision).first();
    if (!row) return null;
    data=JSON.parse(row.payload);
  }
  for (const entry of undo.reverse()) rewind(data,entry);
  return JSON.stringify(data);
}

export async function history(request,db,access,email,initialCreator) {
  if (!studioManagers.has(access.role)) return json({message:'История доступна руководителям студии.'},403);
  const id=access.id;
  if (request.method==='GET') {
    const {results}=await db.prepare(`SELECT revision, change_info, length(CAST(payload AS BLOB)) AS bytes, NULL AS backupDay
      FROM workspace_current WHERE studio_id=?
      UNION ALL SELECT revision, change_info, NULL, backup_day FROM studio_history WHERE studio_id=?
      ORDER BY revision DESC`).bind(id,id).all();
    return json({versions:results.map(({revision,change_info,bytes,backupDay})=>
      ({revision,bytes,backupDay,...JSON.parse(change_info || '{}')}))});
  }
  const input=await request.json().catch(()=>null);
  const {revision,restore}=input ?? {};
  if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(restore) || restore<1 || restore>=revision) {
    return json({message:'Выбери предыдущую версию.'},400);
  }
  const payload=await materialize(db,id,revision,restore);
  if (!payload) return json({message:'История изменилась. Обнови список версий.'},409);
  const info=JSON.stringify({at:Date.now(),author:email,restored:restore});
  const result=await db.prepare(`UPDATE studio_workspaces SET row_mode=0,task_counter=NULL,revision=revision+1, change_info=?,
    payload=?
    WHERE studio_id=? AND revision=? AND ${studioWriteAllowed}
      AND EXISTS (SELECT 1 FROM studio_history WHERE studio_id=? AND revision=?)`)
    .bind(info,payload,id,revision,...studioWriteParams(access,email,initialCreator),id,restore).run();
  if (!result.meta.changes) return json({message:'Версии или доступ изменились. Обнови историю.'},409);
  return json({revision:revision+1});
}
