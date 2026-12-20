import { json } from './http.mjs';
import { unpackedLimit, partBytes } from '../ui/core/transfer-format.js';

const tooLarge=()=>json({message:'Файл или часть запроса слишком велики. Изменения не сохранены.'},413);
const invalid=()=>json({message:'Передача прервалась. Отправь данные ещё раз.'},400);

// Each part stays below the function request limit. No part changes live data.
export async function receive(request,db,user) {
  const params=new URL(request.url).searchParams;
  const id=params.get('upload');
  if (!id) {
    const bytes=Buffer.from(await request.arrayBuffer());
    return bytes.length>4200000?tooLarge():bytes;
  }
  if (!/^[a-f0-9-]{36}$/.test(id)) return invalid();
  const now=Date.now();
  if (params.has('part')) {
    const index=Number(params.get('part'));
    const bytes=Buffer.from(await request.arrayBuffer());
    if (!Number.isInteger(index) || index<0 || index>=unpackedLimit/partBytes || !bytes.length || bytes.length>partBytes) return tooLarge();
    if (!index) await db.prepare('DELETE FROM studio_upload_parts WHERE expires<=?').bind(now).run();
    const result=await db.prepare(`INSERT OR IGNORE INTO studio_upload_parts
      SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM studio_upload_parts WHERE user_id=?)<?`)
      .bind(user,id,index,now+900000,bytes,user,Math.ceil(unpackedLimit/partBytes)*2).run();
    return result.meta.changes?json({received:index}):invalid();
  }
  const count=Number(params.get('count'));
  if (!Number.isInteger(count) || count<1 || count>Math.ceil(unpackedLimit/partBytes)) return invalid();
  const buffers=[];
  for (let i=0;i<count;i++) {
    const row=await db.prepare('SELECT content FROM studio_upload_parts WHERE user_id=? AND upload_id=? AND part=? AND expires>?')
      .bind(user,id,i,now).first();
    if (!row) return invalid();
    buffers.push(Buffer.from(row.content));
  }
  const result=await db.prepare('DELETE FROM studio_upload_parts WHERE user_id=? AND upload_id=?').bind(user,id).run();
  if (result.meta.changes!==count) return invalid();
  const bytes=Buffer.concat(buffers);
  if (bytes.length>unpackedLimit) return tooLarge();
  if (await byteHash(bytes)!==params.get('sha')) return invalid();
  return bytes;
}

async function byteHash(bytes) {
  return Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
}

export async function readPage(db,id,url) {
  const params=url.searchParams;
  if (!params.has('offset')) {
    const since=params.get('since');
    // Compact boards fit in one response. Keep large payloads on the revision-pinned paging path.
    const compact=params.get('compact')==='1';
    const row=await db.prepare(`SELECT revision,task_counter,
      CASE WHEN CAST(revision AS TEXT)<>? THEN
        CASE WHEN ? AND row_mode=0 AND length(CAST(payload AS BLOB))<=1500000 THEN payload
          WHEN row_mode=1 OR json_array_length(payload,'$.tasks')=(SELECT count(*) FROM studio_tasks WHERE studio_id=?)
          THEN json_remove(payload,'$.tasks') ELSE payload END END AS base,
      CASE WHEN ? AND row_mode=1 AND CAST(revision AS TEXT)<>? THEN
        CASE WHEN length(CAST(json_remove(payload,'$.tasks') AS BLOB)) +
          (SELECT coalesce(sum(length(CAST(payload AS BLOB))+1),0) FROM studio_tasks WHERE studio_id=w.studio_id) <= 1500000
        THEN (SELECT json_group_array(json(item)) FROM
          (SELECT t.payload AS item FROM studio_tasks t WHERE t.studio_id=w.studio_id ORDER BY position))
        END END AS cards
      FROM workspace_modules w WHERE studio_id=?`).bind(since ?? '',Number(compact),id,Number(compact),since ?? '',id).first();
    const revision=row?.revision ?? 0;
    if (since===String(revision)) return json({revision,unchanged:true});
    if (!row) return json({revision,data:null});
    const data=JSON.parse(row.base);
    if (!Object.hasOwn(data,'tasks') && row.cards!==null) data.tasks=JSON.parse(row.cards);
    if (row.task_counter!==null) data.nextTaskNumber=row.task_counter;
    return json({revision,data,paged:!Object.hasOwn(data,'tasks')});
  }
  const offset=Number(params.get('offset')),revision=Number(params.get('revision'));
  if (!Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(revision)) return invalid();
  const {results}=await db.prepare(`SELECT w.revision,t.payload FROM studio_workspaces w LEFT JOIN studio_tasks t
    ON t.studio_id=w.studio_id AND t.position>=? AND w.revision=? WHERE w.studio_id=? ORDER BY t.position LIMIT 251`)
    .bind(offset,revision,id).all();
  if (results[0]?.revision!==revision) return json({code:'page_changed',message:'Доска изменилась во время загрузки.'},409);
  return json({revision,tasks:results.slice(0,250).filter(t=>t.payload).map(t=>JSON.parse(t.payload)),more:results.length>250});
}
