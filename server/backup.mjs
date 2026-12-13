import { validDocumentArchive } from './documents.mjs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { streamBytes, json } from './http.mjs';
import { studioManagers, studioPersonId, studioWriteAllowed, studioWriteParams } from './studio-access.mjs';
import { unpackedLimit, checksum, unpackBackup } from '../ui/core/backup-format.js';
import { validRelationData } from '../ui/core/relation-data.js';
import { rewind, validUndo } from './history.mjs';
import { receive } from './transfer.mjs';
import { invalidSubtasks } from './tasks.mjs';

const denied=()=>json({message:'Нет доступа к резервной копии.'},403);
const oversized=()=>json({message:'Копия превышает доступный размер. Данные не изменены.'},413);
const invalid=()=>json({message:'Не удалось проверить копию. Исходная студия не изменена.'},400);

export async function downloadBackup(request,db,access,email,creator) {
  if (request.method!=='GET' || !studioManagers.has(access.role)) return denied();
  const id=access.id;
  // Read every section at the same database revision, including discussions added independently.
  const select=sql=>({sql,args:[id]});
  const [studio,current,history,comments,agents,documents]=await db.batch([
    {sql:`SELECT name,hidden_modules,module_order FROM studios WHERE id=? AND ${studioWriteAllowed}`,
      args:[id,...studioWriteParams(access,email,creator)]},
    select('SELECT revision,payload,change_info FROM workspace_current WHERE studio_id=?'),
    select('SELECT revision,payload,change_info,backup_day FROM studio_history WHERE studio_id=? ORDER BY revision'),
    {sql:`SELECT sequence,task_id,author_id,author_name,client_id,body,created_at,NULL AS removed_at
        FROM studio_task_comments WHERE studio_id=?
      UNION ALL SELECT sequence,task_id,author_id,author_name,client_id,body,created_at,removed_at
        FROM studio_removed_comments WHERE studio_id=? ORDER BY sequence`,args:[id,id]},
    select('SELECT id,name,persona,connection FROM studio_agents WHERE studio_id=? AND owner_email IS NULL'),
    select('SELECT id,version,title,folder,body,author,created FROM studio_documents WHERE studio_id=? AND owner IS NULL ORDER BY id,version')
  ]);
  const settings=studio.rows[0], row=current.rows[0];
  if (!settings) return denied();
  const content={studio:id,name:settings.name,created:Date.now(),hidden:JSON.parse(settings.hidden_modules),
    order:JSON.parse(settings.module_order),revision:row?.revision ?? 0,data:row?JSON.parse(row.payload):null,
    info:JSON.parse(row?.change_info || 'null'),history:history.rows,comments:comments.rows,agents:agents.rows,documents:documents.rows};
  if (!validate(content)) return json({message:'В студии есть записи старого формата. Скачай JSON и проверь данные перед переносом.'},409);
  const archive=JSON.stringify({format:'yatam-studio',version:4,sha256:await checksum(content),content});
  if (Buffer.byteLength(archive)>unpackedLimit) return oversized();
  const bytes=gzipSync(archive,{level:4});
  if (bytes.length>unpackedLimit) return oversized();
  return streamBytes(bytes,{'Content-Type':'application/octet-stream',
    'Content-Disposition':'attachment; filename="yatam-'+id+'-v'+content.revision+'.yatam"'});
}

function validData(data) {
  return ['tasks','ideas','projects','services','transactions'].every(key=>Array.isArray(data?.[key]) &&
    // Legacy IDs may contain Unicode. Only the original ASCII control range is excluded.
    // eslint-disable-next-line no-control-regex
    data[key].every(item=>item && typeof item.id==='string' && item.id.length>0 && item.id.length<=180 && !/[<>"'\x00-\x1f]/.test(item.id))) &&
    data.models && typeof data.models==='object' && !Array.isArray(data.models) &&
    validRelationData(data) && !data.tasks.some(invalidSubtasks);
}

function validate(copy) {
  if (!validDocumentArchive(copy.documents ?? [])) return false;
  const {revision,data,comments,history,agents,hidden,order}=copy;
  const modules=ids=>Array.isArray(ids) && ids.length<=80 && ids.every(v=>typeof v==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(v));
  if (!Number.isSafeInteger(revision) || revision<0 || revision>=Number.MAX_SAFE_INTEGER ||
      !modules(hidden) || !modules(order) || ![comments,history,agents].every(Array.isArray) ||
      !(revision?validData(data):data===null && !comments.length && !history.length)) return false;
  const tasks=new Set(data?.tasks.map(t=>t.id));
  const info=value=>!value || ((!value.modules || modules(value.modules)) && (!value.at || Number.isFinite(new Date(value.at).getTime())));
  if (!info(copy.info) || history.length>27 || agents.length>12) return false;
  let next=revision, snapshot=data && structuredClone(data);
  for (const version of [...history].reverse()) {
    if (!Number.isSafeInteger(version.revision) || version.revision<1 || version.revision>=revision ||
        (version.backup_day!==null && !/^\d{4}-\d\d-\d\d$/.test(version.backup_day)) ||
        !info(JSON.parse(version.change_info || 'null'))) return false;
    const value=JSON.parse(version.payload);
    if (Array.isArray(value)) {
      if (version.revision!==next-1 || version.backup_day || !validUndo(value) ||
          (value[2] && (value.length===4 && invalidSubtasks(value[2]) || /[<>"']/.test(value[0])))) return false;
      rewind(snapshot,value);
    } else {
      if (!validData(value)) return false;
      snapshot=value;
    }
    next=version.revision;
  }
  if (!agents.every(a=>[a.id,a.name,a.persona,a.connection].every(s=>typeof s==='string' && s.length>0) &&
      /^[a-z0-9-]{1,80}$/i.test(a.id) && a.persona.length<=1800 && a.name.length<=48 && /^[a-zA-Z0-9_-]{1,32}$/.test(a.connection))) return false;
  return comments.every(c=>[c.task_id,c.author_id,c.author_name,c.client_id,c.body].every(s=>typeof s==='string') &&
    c.body.length<=2000 && Number.isSafeInteger(c.created_at) &&
    (c.removed_at===null?tasks.has(c.task_id):Number.isSafeInteger(c.removed_at) && c.removed_at>=0 && c.removed_at<revision));
}

export async function restoreBackup(request,db,email,userId) {
  if (request.method!=='PUT' || userId.startsWith('guest:')) return denied();
  const name=new URL(request.url).searchParams.get('name')?.trim();
  if (!name || name.length>80) return invalid();
  const raw=await receive(request,db,userId);
  if (raw instanceof Response) return raw;
  if (raw.length>unpackedLimit) return oversized();
  let copy;
  try {
    const bytes=raw[0]===31 && raw[1]===139?gunzipSync(raw,{maxOutputLength:unpackedLimit}):raw;
    copy=await unpackBackup(JSON.parse(bytes.toString('utf8')));
    if (!validate(copy)) return invalid();
  } catch { return invalid(); }
  const id=crypto.randomUUID();
  const statements=[];
  const add=(sql,...args)=>statements.push({sql,args});
  add('INSERT INTO studios (id,name,creator_email,hidden_modules,module_order) VALUES (?,?,?,?,?)',
    id,name,email,JSON.stringify(copy.hidden),JSON.stringify(copy.order));
  const original=typeof copy.studio==='string' && await studioPersonId(copy.studio,email);
  const self=await studioPersonId(id,email);
  function payload(data) {
    for (const task of Array.isArray(data)?(data.length===4?[data[2]]:[]):data.tasks) if (original && task?.assigneeId===original) task.assigneeId=self;
    return JSON.stringify(data);
  }
  // Allocate fresh comment sequences before creating the workspace so archived rows
  // can be separated without firing the live discussion archive trigger.
  for (const archived of [false,true]) {
    const group=copy.comments.filter(c=>(c.removed_at!==null)===archived);
    if (!group.length) continue;
    const entries=group.map(c=>[c.task_id,c.author_id===original?self:c.author_id,c.author_name,c.client_id,c.body,c.created_at,c.removed_at]);
    const encoded=JSON.stringify(entries);
    add(`INSERT INTO studio_task_comments(studio_id,task_id,author_id,author_name,client_id,body,created_at)
      SELECT ?,value->>0,value->>1,value->>2,value->>3,value->>4,value->>5 FROM json_each(?) ORDER BY key`,id,encoded);
    if (archived) {
      add(`INSERT INTO studio_removed_comments SELECT c.*,j.value->>6 FROM studio_task_comments c JOIN json_each(?) j
        ON c.task_id=j.value->>0 AND c.author_id=j.value->>1 AND c.client_id=j.value->>3 WHERE c.studio_id=?`,encoded,id);
      add('DELETE FROM studio_task_comments WHERE studio_id=? AND sequence IN (SELECT sequence FROM studio_removed_comments WHERE studio_id=?)',id,id);
    }
  }
  for (const doc of copy.documents ?? []) add(`INSERT INTO studio_documents
    (studio_id,id,version,title,folder,body,author,created) VALUES (?,?,?,?,?,?,?,?)`,
    id,doc.id,doc.version,doc.title,doc.folder,doc.body,doc.author,doc.created);
  if (copy.data) add('INSERT INTO studio_workspaces(studio_id,revision,payload,change_info) VALUES (?,?,?,?)',
    id,copy.revision,payload(copy.data),JSON.stringify(copy.info ?? null));
  for (const h of copy.history) add('INSERT INTO studio_history(studio_id,revision,payload,change_info,backup_day) VALUES (?,?,?,?,?)',
    id,h.revision,payload(JSON.parse(h.payload)),h.change_info,h.backup_day);
  for (const a of copy.agents) add(`INSERT INTO studio_agents(studio_id,id,revision,name,persona,connection,managers_only,enabled,daily)
    VALUES (?,?,1,?,?,?,1,0,0)`,id,a.id,a.name,a.persona,a.connection);
  try { await db.batch(statements); }
  catch { return json({message:'Не удалось создать копию. Проверь файл и список студий.'},409); }
  return json({studio:{id,name}},201);
}
