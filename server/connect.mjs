import { json } from './http.mjs';
import { studioWriteAllowed, studioWriteParams, workspaceModulesAllowed } from './studio-access.mjs';

const allowed=`${studioWriteAllowed} AND ${workspaceModulesAllowed} AND EXISTS (
  SELECT 1 FROM studio_workspaces w, json_each(w.payload,'$.tasks') task
  WHERE w.studio_id=? AND json_extract(w.payload,task.fullkey || '.id')=?)`;
const params=(access,email,creator,task)=>[
  ...studioWriteParams(access,email,creator),access.id,0,'["tasks"]',access.id,task
];
const key='studio_id=? AND user_id=? AND task_id=?';
const token=()=>crypto.randomUUID().replaceAll('-','');
async function digest(value) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
const expired=()=>json({message:'Код уже использован, истёк или доступ изменился.'},409);
async function input(request) {
  const text=await request.text();
  if (text.length<=80000) {
    try { return JSON.parse(text); } catch { return null; }
  }
}

export async function connect(request,db,access,email,userId,creator) {
  if (access.role==='viewer' || access.hiddenModules.includes('tasks')) return json({message:'Нет доступа к задачам.'},403);
  const body=request.method==='PUT'?await input(request):null;
  const task=body?.task ?? new URL(request.url).searchParams.get('task');
  if (typeof task!=='string' || !task || task.length>180) return json({message:'Укажи задачу.'},400);
  const ids=[access.id,userId,task];
  const guard=params(access,email,creator,task);
  if (request.method==='GET') {
    const row=await db.prepare(`SELECT id,state,answer,expires_at AS expires FROM studio_connect
      WHERE ${key} AND expires_at>? AND ${allowed}`).bind(...ids,Date.now(),...guard).first();
    return json(row ?? {state:'empty'});
  }
  if (body?.action==='cancel' && typeof body.id==='string') {
    const result=await db.prepare(`DELETE FROM studio_connect WHERE ${key} AND id=?`).bind(...ids,body.id).run();
    return result.meta.changes?json({state:'empty'}):expired();
  }
  const prompt=typeof body?.prompt==='string'?body.prompt.trim():'';
  if (body?.action!=='create' || !prompt || prompt.length>6000) return json({message:'Нужен запрос до 6000 символов.'},400);
  const id=crypto.randomUUID(), code=token(), expires=Date.now()+600000;
  await db.prepare('DELETE FROM studio_connect WHERE expires_at<=?').bind(Date.now()).run();
  const result=await db.prepare(`INSERT INTO studio_connect
    (studio_id,user_id,task_id,email,role,id,state,token_hash,prompt,expires_at)
    SELECT ?,?,?,?,?,?,'pending',?,?,? WHERE ${allowed}
    ON CONFLICT(studio_id,user_id,task_id) DO NOTHING`)
    .bind(...ids,email,access.role,id,await digest(code),prompt,expires,...guard).run();
  return result.meta.changes?json({id,state:'pending',code,expires}):
    json({message:'Обнови статус или проверь, что задача сохранена.'},409);
}

// A claim consumes the code. Its replacement can only submit one result.
export async function connectClient(request,db,creator='') {
  if (request.method!=='PUT' || !request.headers.get('Content-Type')?.startsWith('application/json')) {
    return json({message:'Нужен PUT с JSON.'},400);
  }
  const body=await input(request);
  if (typeof body?.code!=='string' || !/^[a-f0-9]{32}$/.test(body.code)) return expired();
  const hash=await digest(body.code);
  const row=await db.prepare('SELECT * FROM studio_connect WHERE token_hash=?').bind(hash).first();
  if (!row) return expired();
  const guard=params({id:row.studio_id,role:row.role},row.email,creator,row.task_id);
  const claim=body.action==='claim';
  const answer=typeof body.answer==='string'?body.answer.trim():'';
  if (!claim && body.action!=='decline' && !(body.action==='finish' && answer && answer.length<=12000)) {
    return json({message:'Нужен ответ до 12 000 символов.'},400);
  }
  const receipt=claim?token():null;
  const state=claim?'claimed':body.action==='finish'?'done':'declined';
  const result=await db.prepare(`UPDATE studio_connect SET state=?,token_hash=?,prompt=NULL,answer=?,expires_at=?
    WHERE token_hash=? AND state=? AND expires_at>? AND ${allowed}`)
    .bind(state,claim?await digest(receipt):null,state==='done'?answer:null,Date.now()+(claim?1800000:86400000),
      hash,claim?'pending':'claimed',Date.now(),...guard).run();
  if (!result.meta.changes) return expired();
  return json(claim?{prompt:row.prompt,receipt}:{state});
}
