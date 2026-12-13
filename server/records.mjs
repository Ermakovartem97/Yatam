import { recordModules } from '../ui/core/record-change.js';
import { json } from './http.mjs';
import { studioWriteAllowed,studioWriteParams,workspaceModulesAllowed } from './studio-access.mjs';

const conflict=()=>json({code:'workspace_conflict',message:'Запись или её связи изменились. Черновик остался в этой вкладке.'},409);

function dependent(data,kind,id) {
  if (data.recordLinks?.some(l=>[l.from,l.to].some(p=>p.module===kind && p.id===id))) return true;
  if (kind==='projects') return Object.hasOwn(data.models,id) ||
    ['tasks','services','transactions'].some(k=>data[k].some(item=>item.project===id));
  if (kind==='services') return data.services.some(s=>s.parent===id) || data.transactions.some(t=>t.service===id);
  return false;
}

export async function writeRecord(db,access,email,creator,input) {
  const {revision,kind,id,action,value}=input ?? {};
  const create=action==='create',remove=action==='delete';
  if (!Number.isSafeInteger(revision) || revision<1 || typeof kind!=='string' || !Object.hasOwn(recordModules,kind) ||
      typeof id!=='string' || !id || id.length>180 || !['create','update','delete'].includes(action) ||
      (!remove && (!value || typeof value!=='object' || Array.isArray(value) || kind!=='models' && value.id!==id))) {
    return json({message:'Проверь формат записи.'},400);
  }
  const studio=access.id,modules=[recordModules[kind]];
  if (access.hiddenModules.includes(modules[0])) return json({code:'module_disabled',modules,message:'Модуль выключен.'},409);
  const info=JSON.stringify({at:Date.now(),author:email,modules,kind,record:id,operation:crypto.randomUUID()});
  for (let attempt=0;attempt<5;attempt++) {
    const row=await db.prepare(`SELECT w.revision AS current,s.baseline,s.verified,r.revision,r.position,r.payload,
      (SELECT count(*) FROM studio_records WHERE studio_id=w.studio_id AND kind=?) AS total
      FROM studio_workspaces w JOIN studio_record_state s ON s.studio_id=w.studio_id
      LEFT JOIN studio_records r ON r.studio_id=w.studio_id AND r.kind=? AND r.record_id=?
      WHERE w.studio_id=?`).bind(kind,kind,id,studio).first();
    if (!row || revision>row.current || revision<row.baseline) return conflict();
    if (!row.verified) return json({code:'document_required',message:'Нужен совместимый формат.'},409);
    if (create ? row.payload!==null : !row.payload || row.revision>revision) return conflict();
    if (remove) {
      if (revision!==row.current) return conflict();
      const snapshot=await db.prepare('SELECT payload FROM workspace_current WHERE studio_id=? AND revision=?')
        .bind(studio,revision).first();
      if (!snapshot || dependent(JSON.parse(snapshot.payload),kind,id)) return conflict();
    } else {
      const prior=row.payload && JSON.parse(row.payload);
      const references=kind==='models'?[['projects',id]]:
        kind==='transactions' || kind==='services'?[['projects',value.project,prior?.project],
          ['services',value.service || value.parent,prior?.service || prior?.parent]]:[];
      for (const [type,key,old] of references) {
        if (key && key!==old && !await db.prepare('SELECT 1 FROM studio_records WHERE studio_id=? AND kind=? AND record_id=?')
          .bind(studio,type,key).first()) return conflict();
      }
    }
    const next=row.current+1;
    // The same write token protects every dependent statement on a failed compare-and-swap.
    const batch=[{sql:`UPDATE studio_workspaces SET revision=?,change_info=?
      WHERE studio_id=? AND revision=? AND ${studioWriteAllowed} AND ${workspaceModulesAllowed}`,
      args:[next,info,studio,row.current,...studioWriteParams(access,email,creator),studio,0,JSON.stringify(modules)]}];
    const add=(sql,...args)=>batch.push({
      sql:sql+' AND EXISTS (SELECT 1 FROM studio_workspaces WHERE studio_id=? AND change_info=?)',
      args:[...args,studio,info]});
    if (remove) {
      add('DELETE FROM studio_records WHERE studio_id=? AND kind=? AND record_id=?',studio,kind,id);
      add('UPDATE studio_records SET position=position-1 WHERE studio_id=? AND kind=? AND position>?',studio,kind,row.position);
    } else if (create) {
      add('INSERT INTO studio_records SELECT ?,?,?,?,?,? WHERE 1',studio,kind,id,row.total,next,JSON.stringify(value));
    } else {
      add('UPDATE studio_records SET payload=?,revision=? WHERE studio_id=? AND kind=? AND record_id=?',
        JSON.stringify(value),next,studio,kind,id);
    }
    const [saved]=await db.batch(batch);
    if (!saved.rowsAffected) continue;
    if (revision===row.current) return json({revision:next});
    const latest=await db.prepare('SELECT revision,payload FROM workspace_current WHERE studio_id=?').bind(studio).first();
    return json({revision:latest.revision,data:JSON.parse(latest.payload)});
  }
  return conflict();
}
