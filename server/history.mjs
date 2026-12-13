import { json } from './http.mjs';
import { studioManagers, studioWriteAllowed, studioWriteParams } from './studio-access.mjs';

export const workspaceLimit=3500000;

export async function history(request,db,access,email,initialCreator) {
  if (!studioManagers.has(access.role)) return json({message:'История доступна руководителям студии.'},403);
  const id=access.id;
  if (request.method==='GET') {
    const {results}=await db.prepare(`SELECT revision, change_info, length(CAST(payload AS BLOB)) AS bytes, NULL AS backupDay
      FROM workspace_current WHERE studio_id=?
      UNION ALL SELECT revision, change_info, NULL, backup_day FROM studio_history WHERE studio_id=?
      ORDER BY revision DESC`).bind(id,id).all();
    return json({limit:workspaceLimit,versions:results.map(({revision,change_info,bytes,backupDay})=>
      ({revision,bytes,backupDay,...JSON.parse(change_info || '{}')}))});
  }
  const input=await request.json().catch(()=>null);
  const {revision,restore}=input ?? {};
  if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(restore) || restore<1 || restore>=revision) {
    return json({message:'Выбери предыдущую версию.'},400);
  }
  const info=JSON.stringify({at:Date.now(),author:email,restored:restore});
  const result=await db.prepare(`UPDATE studio_workspaces SET row_mode=0,task_counter=NULL,revision=revision+1, change_info=?,
    payload=(SELECT payload FROM studio_history WHERE studio_id=? AND revision=?)
    WHERE studio_id=? AND revision=? AND ${studioWriteAllowed}
      AND EXISTS (SELECT 1 FROM studio_history WHERE studio_id=? AND revision=?)`)
    .bind(info,id,restore,id,revision,...studioWriteParams(access,email,initialCreator),id,restore).run();
  if (!result.meta.changes) return json({message:'Версии или доступ изменились. Обнови историю.'},409);
  return json({revision:revision+1});
}
