import { proposedSteps } from './plans.mjs';
import { taskExists, taskParams } from './tasks.mjs';
import { visibleAgents } from './agents.mjs';
import { json } from './http.mjs';
import { studioWriteAllowed, studioWriteParams, workspaceModulesAllowed } from './studio-access.mjs';

const allowed=`${studioWriteAllowed} AND ${workspaceModulesAllowed} AND ${taskExists}`;
const params=(access,email,creator,task)=>[
  ...studioWriteParams(access,email,creator),access.id,0,'["tasks"]',...taskParams(access.id,task)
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
    const now=Date.now();
    const {results}=await db.prepare(`WITH jobs AS (SELECT id,state,label,answer,plan_revision AS planRevision,expires_at AS expires,created_at AS created,
      started_at AS started,finished_at AS ended FROM studio_connect WHERE ${key} AND ${allowed}
      UNION ALL SELECT id,state,label,NULL,NULL,NULL,created_at,started_at,ended_at FROM connect_history
      WHERE ${key} AND ended_at>? AND ${allowed} ORDER BY expires DESC,ended DESC LIMIT 21)
      SELECT jobs.*,r.outcome,r.agent,r.model,r.tokens FROM jobs
      LEFT JOIN ai_runs r ON r.id=jobs.id AND r.studio_id=? ORDER BY expires DESC,ended DESC`)
      .bind(...ids,...guard,...ids,now-30*86400000,...guard,access.id).all();
    const live=results[0]?.expires!=null && results[0].expires>now ? results.shift():null;
    if (live?.outcome) live.api=true;
    if (live?.planRevision!=null && live.state==='done') {
      const row=await db.prepare('SELECT revision,payload FROM studio_tasks WHERE studio_id=? AND task_id=?').bind(access.id,task).first();
      if (row) {
        const card=JSON.parse(row.payload);
        live.review={version:row.revision,changed:row.revision!==live.planRevision,
          existing:(card.subtasks??[]).map(s=>s.title),choices:proposedSteps(live.answer,card)};
      }
    }
    const history=results.slice(0,20).map(({state,created,started,ended,expires,label,model,tokens})=>({
      ...(model?{model,tokens}:{}),
      state:state==='claimed'?'unknown':state==='pending'?'expired':state,created,started,label,ended:ended??expires
    }));
    return json({...live,state:live?.state??'empty',history});
  }
  if (body?.action==='cancel' && typeof body.id==='string') {
    if (body.state==='claimed' && body.api===true) {
      const [removed]=await db.batch([
        {sql:`DELETE FROM studio_connect WHERE ${key} AND id=? AND state='claimed'
          AND EXISTS(SELECT 1 FROM ai_runs WHERE id=studio_connect.id) AND ${allowed}`,args:[...ids,body.id,...guard]},
        {sql:`UPDATE connect_history SET state='cancelled' WHERE ${key} AND id=? AND changes()=1`,args:[...ids,body.id]}
      ]);
      return removed.rowsAffected?json({state:'empty'}):expired();
    }
    if (body.reject===true && body.state==='done') {
      const [removed]=await db.batch([
        {sql:`DELETE FROM studio_connect WHERE ${key} AND id=? AND state='done' AND plan_revision IS NOT NULL AND ${allowed}`,
          args:[...ids,body.id,...guard]},
        {sql:`UPDATE connect_history SET state='rejected',ended_at=? WHERE ${key} AND id=? AND state='done' AND changes()=1`,
          args:[Date.now(),...ids,body.id]}
      ]);
      return removed.rowsAffected?json({state:'empty'}):expired();
    }
    const result=await db.prepare(`DELETE FROM studio_connect WHERE ${key} AND id=? AND (? IS NULL OR state=?)`)
      .bind(...ids,body.id,body.state??null,body.state??null).run();
    return result.meta.changes?json({state:'empty'}):expired();
  }
  // Project files require a separate local grant. This client accepts text only.
  if (body && ['path','folder','cwd','directory','projectPath','files'].some(k=>Object.hasOwn(body,k)))
    return json({message:'Доступ к папкам проекта закрыт.'},403);
  if (body?.agent && !body.device) return json({message:'Для инструкций агента выбери личный компьютер.'},400);
  const prompt=typeof body?.prompt==='string'?body.prompt.trim():'';
  if (body?.action!=='create' || !prompt || prompt.length>6000) return json({message:'Нужен запрос до 6000 символов.'},400);
  const engine=body.engine===undefined?'codex':body.engine;
  if (!['codex','opencode'].includes(engine) || engine==='opencode' && !body.device)
    return json({message:'Выбери поддерживаемую программу на подключённом компьютере.'},400);
  let device=null, agent=null, label=null;
  if (body.device!==undefined) {
    if (typeof body.device!=='string') return expired();
    device=await db.prepare('SELECT id,name,opencode FROM connect_devices WHERE id=? AND user_id=? AND last_seen>0')
      .bind(body.device,userId).first();
    if (!device) return json({message:'Нет доступа к компьютеру.'},403);
    if (engine==='opencode' && !device.opencode) return json({message:'OpenCode недоступен. Проверь диагностику Connect.'},409);
    if (body.agent) {
      if (typeof body.agent!=='string') return expired();
      [agent]=await visibleAgents(db,access,email,body.agent);
      if (!agent?.enabled || body.revision!==agent.revision) return json({message:'Агент изменился. Открой задачу заново.'},409);
    }
    label=(engine==='opencode'?(agent?agent.name+' · ':'')+'OpenCode':agent?.name || 'Codex')+' · '+device.name;
  }
  const plan=body.plan===true;
  const snapshot=plan && await db.prepare('SELECT revision FROM studio_tasks WHERE studio_id=? AND task_id=?').bind(access.id,task).first();
  if (plan && (!snapshot || !Number.isSafeInteger(body.version) || body.version<snapshot.revision))
    return json({message:'Задача изменилась. Открой её заново и проверь текст поручения.'},409);
  const id=crypto.randomUUID(), code=device?undefined:token(), expires=Date.now()+(device?1800000:600000);
  await db.prepare('DELETE FROM studio_connect WHERE expires_at<=?').bind(Date.now()).run();
  const result=await db.prepare(`INSERT INTO studio_connect
    (studio_id,user_id,task_id,email,role,id,state,token_hash,prompt,expires_at,device_id,label,agent_id,agent_revision,created_at,engine,plan_revision)
    SELECT ?,?,?,?,?,?,'pending',?,?,?,?,?,?,?,?,?,? WHERE ${allowed}
      AND (? IS NULL OR EXISTS (SELECT 1 FROM connect_devices WHERE id=? AND user_id=?))
      AND (? IS NULL OR EXISTS (SELECT 1 FROM studio_agents WHERE studio_id=? AND id=? AND revision=? AND enabled=1))
    ON CONFLICT(studio_id,user_id,task_id) DO NOTHING`)
    .bind(...ids,email,access.role,id,code?await digest(code):null,agent?agent.persona+'\n\n'+prompt:prompt,expires,
      device?.id??null,label,agent?.id??null,agent?.revision??null,Date.now(),engine,plan?snapshot.revision:null,...guard,device?.id??null,device?.id??null,userId,
      agent?.id??null,access.id,agent?.id??null,agent?.revision??null).run();
  return result.meta.changes?json({id,state:'pending',label,code,expires}):
    json({message:'Обнови статус или проверь, что задача сохранена.'},409);
}

// A claim consumes the code. Its replacement can only submit one result.
export async function connectClient(request,db,creator='') {
  if (request.method!=='PUT' || !request.headers.get('Content-Type')?.startsWith('application/json')) {
    return json({message:'Нужен PUT с JSON.'},400);
  }
  const body=await input(request);
  if (typeof body?.secret==='string' && /^[a-f0-9]{64}$/.test(body.secret)) return deviceRequest(db,body,creator);
  if (typeof body?.code!=='string' || !/^[a-f0-9]{32}$/.test(body.code)) return expired();
  const hash=await digest(body.code);
  const row=await db.prepare('SELECT * FROM studio_connect WHERE token_hash=?').bind(hash).first();
  if (!row) return expired();
  const guard=params({id:row.studio_id,role:row.role},row.email,creator,row.task_id);
  // Grant at most one start. A lost response must never grant a second execution.
  if (body.action==='start') {
    const now=Date.now();
    const result=await db.prepare(`UPDATE studio_connect SET started_at=?,expires_at=?
      WHERE token_hash=? AND state='claimed' AND started_at IS NULL AND expires_at>? AND ${allowed}`)
      .bind(now,now+86400000,hash,now,...guard).run();
    return result.meta.changes?json({started:true}):expired();
  }
  if (body.action==='verify' && row.device_id) {
    const active=await db.prepare(`SELECT 1 FROM studio_connect WHERE token_hash=? AND state='claimed' AND started_at IS NULL
      AND expires_at>? AND ${allowed}`).bind(hash,Date.now(),...guard).first();
    return active?json({active:true}):expired();
  }
  const claim=body.action==='claim';
  const answer=typeof body.answer==='string'?body.answer.trim():'';
  if (!claim && body.action!=='unknown' && body.action!=='decline' && !(body.action==='finish' && answer && answer.length<=12000)) {
    return json({message:'Нужен ответ до 12 000 символов.'},400);
  }
  const receipt=claim?token():null;
  const state=claim?'claimed':body.action==='finish'?'done':body.action==='unknown'?'unknown':'declined';
  const result=await db.prepare(`UPDATE studio_connect SET state=?,token_hash=?,prompt=NULL,answer=?,expires_at=?,finished_at=?
    WHERE token_hash=? AND state=? AND expires_at>? AND ${allowed}`)
    .bind(state,claim?await digest(receipt):hash,state==='done'?answer:null,Date.now()+(claim?1800000:86400000),
      claim?null:Date.now(),hash,claim?'pending':'claimed',Date.now(),...guard).run();
  if (!result.meta.changes) {
    // A retry can acknowledge the exact same result, never replace it or extend its lifetime.
    if (!claim && await db.prepare(`SELECT 1 FROM studio_connect WHERE token_hash=? AND started_at IS NOT NULL AND state=? AND answer IS ?
        AND expires_at>? AND ${allowed}`).bind(hash,state,state==='done'?answer:null,Date.now(),...guard).first()) return json({state});
    return expired();
  }
  return json(claim?{prompt:row.prompt,receipt}:{state});
}

export async function devices(request,db,user,email) {
  if (request.method==='GET') {
    const {results}=await db.prepare(`SELECT id,name,last_seen AS seen,opencode FROM connect_devices
      WHERE user_id=? AND last_seen>0 ORDER BY last_seen DESC`).bind(user).all();
    return json({devices:results.map(({opencode,...d})=>opencode?{...d,opencode:true}:d),account:email});
  }
  const body=await input(request);
  if (body?.action==='remove' && typeof body.id==='string') {
    await db.prepare('DELETE FROM connect_devices WHERE id=? AND user_id=?').bind(body.id,user).run();
    return json({removed:true});
  }
  const name=typeof body?.name==='string'?body.name.trim():'';
  if (body?.action!=='pair' || typeof body.hash!=='string' || !/^[a-f0-9]{64}$/.test(body.hash) ||
      !name || name.length>48) return json({message:'Открой подключение из приложения.'},400);
  await db.prepare('DELETE FROM connect_devices WHERE last_seen=0 AND created_at<?').bind(Date.now()-300000).run();
  const deviceId=crypto.randomUUID();
  const result=await db.prepare(`INSERT OR IGNORE INTO connect_devices(id,user_id,account,name,secret_hash,created_at)
    SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM connect_devices WHERE user_id=?)<20`)
    .bind(deviceId,user,email,name,body.hash,Date.now(),user).run();
  return result.meta.changes?json({paired:true,id:deviceId}):json({message:'Проверь список устройств или начни подключение заново.'},409);
}

async function deviceRequest(db,body,creator) {
  const hash=await digest(body.secret);
  const device=await db.prepare('SELECT * FROM connect_devices WHERE secret_hash=?').bind(hash).first();
  const denied=()=>json({message:'Устройство отключено.'},401);
  if (!device) return denied();
  const {id,user_id:user,last_seen:seen}=device;
  if (body.action==='inspect' && !seen && device.created_at>Date.now()-300000) {
    return json({id,account:device.account,name:device.name});
  }
  if (body.id!==id) return denied();
  if (body.action==='remove') {
    await db.prepare('DELETE FROM connect_devices WHERE id=?').bind(id).run();
    return json({removed:true});
  }
  const supports=Number(body.opencode===true);
  if (body.action==='activate' && !seen) {
    const result=await db.prepare('UPDATE connect_devices SET last_seen=?,opencode=? WHERE id=? AND last_seen=0 AND created_at>?')
      .bind(Date.now(),supports,id,Date.now()-300000).run();
    return result.meta.changes?json({active:true}):denied();
  }
  if (!seen || body.action!=='poll') return denied();
  if (Date.now()-seen>60000 || supports!==device.opencode) await db.prepare('UPDATE connect_devices SET last_seen=?,opencode=? WHERE id=?').bind(Date.now(),supports,id).run();
  const row=await db.prepare(`SELECT * FROM studio_connect WHERE device_id=? AND user_id=? AND state='pending'
    AND expires_at>? AND (engine='codex' OR ?=1) ORDER BY expires_at LIMIT 1`).bind(id,user,Date.now(),supports).first();
  if (!row) return json({idle:true});
  const guard=params({id:row.studio_id,role:row.role},row.email,creator,row.task_id);
  const receipt=token();
  const result=await db.prepare(`UPDATE studio_connect SET state='claimed',prompt=NULL,token_hash=?,expires_at=?
    WHERE id=? AND device_id=? AND state='pending' AND expires_at>? AND ${allowed}`)
    .bind(await digest(receipt),Date.now()+1800000,row.id,id,Date.now(),...guard).run();
  if (!result.meta.changes) {
    await db.prepare("DELETE FROM studio_connect WHERE id=? AND state='pending'").bind(row.id).run();
    return json({idle:true});
  }
  return json({receipt,prompt:row.prompt,label:row.label,engine:row.engine});
}
