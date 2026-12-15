import { repoGrantSql } from './project-github.mjs';
import { savedKey } from './personal-connections.mjs';
import { json } from './http.mjs';
import { studioPersonId, studioWriteAllowed, studioWriteParams } from './studio-access.mjs';
import { connections, visibleAgents } from './agents.mjs';

import { providers, validKey, authHeaders } from './providers.mjs';

const validId=id=>typeof id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const errors={
  key:'Ключ отклонён. Проверь подключение.',
  model:'Модель недоступна. Проверь её ID и права подключения.',
  budget:'У провайдера закончился баланс или квота.',
  limit:'Провайдер ограничил частоту запросов.',
  failed:'Провайдер не вернул ответ. Запрос мог быть оплачен.',
  quota:'Лимит запусков на этот час исчерпан или доступ изменился.'
};

// Reserve before the network call. An ambiguous timeout still consumes a slot.
export async function runAgent(db,network,config,agent,prompt,studio,actor=null) {
  const payer=agent?.personal?await studioPersonId(studio,actor.email):'studio';
  const plan=actor?.plan;
  const requestId=plan?.id ?? actor?.requestId;
  const id=actor?.skill?.runId ?? (requestId?await studioPersonId(studio,JSON.stringify([actor.userId,requestId])):crypto.randomUUID());
  const started=Date.now(),hour=Math.floor(started/3600000);
  let allowed=actor?studioWriteAllowed:"EXISTS(SELECT 1 FROM studios WHERE id=? AND ai_auto=1 AND archived=0)";
  const args=actor?studioWriteParams(actor.access,actor.email,actor.initialCreator):[studio];
  // Recheck the same permission at reservation and delivery. A paid call cannot be undone.
  allowed+=" AND NOT EXISTS(SELECT 1 FROM studios s,json_each(s.hidden_modules) WHERE s.id=? AND value=?)";
  args.push(studio,actor?.skill?'skills':'tasks');
  const credential=actor?.credential ?? actor?.skill?.credential;
  if (credential) {
    allowed+=' AND EXISTS(SELECT 1 FROM personal_connections WHERE user_id=? AND provider=? AND revision=?)';
    args.push(actor.userId,config.provider,credential);
  }
  const source=plan?.task ?? actor?.source ?? config.flow?.task ?? null;
  const task=typeof source==='string' && source?await db.prepare("SELECT task_id,json_extract(payload,'$.project') AS project FROM studio_tasks WHERE studio_id=? AND task_id=?").bind(studio,source).first():null;
  const reserve={sql:`INSERT OR IGNORE INTO ai_runs(id,studio_id,payer,agent,provider,model,scheduled,started,task_ref,project_ref)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${allowed}
    AND (SELECT count(*) FROM ai_runs WHERE studio_id=? AND payer=? AND started>=?)
      + COALESCE((SELECT requests FROM studio_ai_usage WHERE studio_id=? AND hour=? AND ?='studio'),0)
      < CASE WHEN ?='studio' THEN (SELECT ai_hourly FROM studios WHERE id=?) ELSE 30 END
    AND (? IS NULL OR (SELECT count(*) FROM ai_runs WHERE studio_id=? AND payer=? AND started>=? AND agent=?)
      < (SELECT hourly FROM studio_agents WHERE studio_id=? AND id=? AND revision=? AND enabled=1))`,
    args:[id,studio,payer,agent?.id??'',config.provider,config.model,Number(!actor),started,task?.task_id??null,task?.project||config.flow?.project||null,...args,
      studio,payer,hour*3600000,studio,hour,payer,payer,studio,agent?.id??null,studio,payer,hour*3600000,
      agent?.id??null,studio,agent?.id??null,agent?.revision??null]};
  if (config.flow) {
    reserve.sql+=' AND '+config.flow.guard;
    reserve.args.push(...config.flow.args);
  }
  if (actor?.skill) {
    const {id,version,documents}=actor.skill;
    reserve.sql+=` AND (SELECT max(version) FROM skill_versions WHERE studio_id=? AND owner=? AND id=?)=?`;
    reserve.args.push(studio,actor.userId,id,version);
    const grant=actor.skill.grant;
    if (grant) {
      reserve.sql+=` AND NOT EXISTS(SELECT 1 FROM studios s,json_each(s.hidden_modules) WHERE s.id=? AND value='projects')
        AND EXISTS(SELECT 1 FROM (${repoGrantSql}) WHERE grant_id=? AND repository=? AND id=?)`;
      reserve.args.push(studio,studio,grant.grant_id,grant.repository,grant.id);
    }
    if (documents.length) {
      reserve.sql+=` AND NOT EXISTS(SELECT 1 FROM studios s,json_each(s.hidden_modules) WHERE s.id=? AND value='documents')`;
      reserve.args.push(studio);
      for (const doc of documents) {
        reserve.sql+=' AND (SELECT max(version) FROM studio_documents WHERE studio_id=? AND id=? AND owner IS NULL)=?';
        reserve.args.push(studio,doc.id,doc.version);
      }
    }
  }
  if (plan) {
    // The request ID survives a closed or cancelled plan in the usage ledger.
    const scope=[studio,actor.userId,plan.task];
    reserve.sql+=` AND EXISTS(SELECT 1 FROM studio_tasks WHERE studio_id=? AND task_id=? AND revision<=?)
      AND NOT EXISTS(SELECT 1 FROM studio_connect WHERE studio_id=? AND user_id=? AND task_id=?)`;
    reserve.args.push(studio,plan.task,plan.version,...scope);
    const [_,run]=await db.batch([
      {sql:'DELETE FROM studio_connect WHERE studio_id=? AND user_id=? AND task_id=? AND expires_at<=?',args:[...scope,started]},
      reserve,
      {sql:`INSERT INTO studio_connect(studio_id,user_id,task_id,email,role,id,state,expires_at,
        label,agent_id,agent_revision,created_at,started_at,plan_revision)
        SELECT ?,?,?,?,?,?,'claimed',?,?,?,?,?,?,revision FROM studio_tasks
        WHERE studio_id=? AND task_id=? AND changes()=1`,
       args:[...scope,actor.email,actor.access.role,id,started+86400000,
         (agent?.name || 'Помощник студии')+' · '+config.provider,agent?.id??null,agent?.revision??null,started,started,studio,plan.task]}
    ]);
    if (!run.rowsAffected) return {error:'Запуск не выполнен. Проверь статус поручения, версию задачи и лимит API.',status:409};
  } else if (!(await db.prepare(reserve.sql).bind(...reserve.args).run()).meta.changes) {
    if (requestId && await db.prepare('SELECT 1 FROM ai_runs WHERE id=? AND studio_id=?').bind(id,studio).first())
      return {error:'Запрос уже зарегистрирован. Повторного запуска не было. Проверь журнал расходов.',status:409,duplicate:true};
    return {error:errors.quota,status:429};
  }
  const {answer,outcome,tokens,cost}=await generate(network,config,agent?.persona,prompt);
  const finished=Date.now();
  const updates=[{sql:'UPDATE ai_runs SET duration=?,outcome=?,tokens=?,cost=? WHERE id=?',
    args:[finished-started,outcome,Number.isSafeInteger(tokens) && tokens>=0?tokens:null,cost??null,id]}];
  if (agent && (actor || config.flow)) {
    allowed+=' AND EXISTS(SELECT 1 FROM studio_agents WHERE studio_id=? AND id=? AND revision=? AND enabled=1)';
    args.push(studio,agent.id,agent.revision);
  }
  if (plan) updates.push({sql:`UPDATE studio_connect SET state=?,answer=?,finished_at=?
    WHERE studio_id=? AND user_id=? AND task_id=? AND id=? AND state='claimed' AND ${allowed}`,
    args:[answer?'done':'error',answer??null,finished,studio,actor.userId,plan.task,id,...args]},
    {sql:"UPDATE studio_connect SET state='error',finished_at=? WHERE studio_id=? AND id=? AND state='claimed'",args:[finished,studio,id]});
  else if (actor || config.flow) updates.push({sql:'SELECT 1 WHERE '+allowed,args});
  const [,saved]=await db.batch(updates);
  if ((actor || config.flow) && !(plan?saved.rowsAffected:saved.rows.length))
    return {error:'Поручение отменено или доступ изменился. Ответ не выдан. Запрос мог быть оплачен.',status:409,started,cost};
  if (!answer) return {error:errors[outcome],status:502,started,cost};
  return actor?.skill || config.flow?{answer,duration:finished-started,started,cost}:{answer};
}

async function generate(network,config,persona,prompt) {
  const base=providers.get(config.provider);
  if (!base) return {outcome:'failed'};
  const claude=config.provider==='Claude';
  const url=base+(claude?'/messages':'/chat/completions');
  const headers={'Content-Type':'application/json',...authHeaders(config.provider,config.key)};
  const messages=[{role:'user',content:prompt}];
  const body={model:config.model,messages,[config.provider==='OpenAI'?'max_completion_tokens':'max_tokens']:900};
  if (claude && persona) body.system=persona;
  else if (persona) messages.unshift({role:'system',content:persona});
  try {
    const response=await network(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(config.flow?Math.max(1,Math.min(25000,config.flow.deadline-Date.now())):25000),
      headers,body:JSON.stringify(body)});
    if (response.ok) {
      const result=await response.json();
      const answer=claude?result.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n'):
        result.choices?.[0]?.message?.content;
      const usage=result.usage;
      const tokens=usage?.total_tokens ?? (usage?.input_tokens+usage?.output_tokens);
      const cost=config.provider==='OpenRouter' && Number.isFinite(usage?.cost) && usage.cost>=0?usage.cost:null;
      if (typeof answer==='string' && answer.trim()) return {answer:answer.slice(0,12000),outcome:'done',tokens,cost};
      return {outcome:'failed',tokens,cost};
    } else {
      const code=await response.json().then(data=>data?.error?.code).catch(()=>null);
      if (code==='insufficient_quota') return {outcome:'budget'};
      return {outcome:({401:'key',402:'budget',403:'key',404:'model',429:'limit'})[response.status] ||
        (code==='model_not_found'?'model':'failed')};
    }
  } catch { /* Do not log prompts, credentials or provider responses. */ }
  return {outcome:'failed'};
}

export async function assistant(request,env,access,email,initialCreator,userId) {
  if (access.role==='viewer' || access.hiddenModules.includes('tasks')) return json({message:'Нет доступа к помощнику.'},403);
  const input=request.method==='GET'?{}:await request.json().catch(()=>null);
  const agent=input?.agent ? (await visibleAgents(env.DB,access,email,String(input.agent)))[0] : null;
  if (input?.agent && (!agent?.enabled || agent.revision!==input.revision)) return json({message:'Агент изменился или недоступен. Обнови список.'},409);
  if (!agent?.personal && (input?.key || input?.credential)) return json({message:'Личный ключ не используется для подключений студии.'},400);
  const config=agent?.personal ? {provider:agent.connection,model:agent.personalModel,key:input.key} :
    connections(env,access.id).find(c=>c.alias===(agent?.connection ?? 'default'));
  if (!config) return json({message:'Подключение для этой студии ещё не настроено.'},503);
  if (request.method==='GET') return json({model:config.model});
  if (typeof input?.prompt!=='string' || !input.prompt.trim() || input.prompt.length>6000) {
    return json({message:'Введи запрос до 6000 символов.'},400);
  }
  if (input.model!==config.model || input.provider!==config.provider) return json({message:'Подключение изменилось. Открой помощника заново.'},409);
  if (agent?.personal && input.credential) {
    config.key=await savedKey(env,userId,agent.connection,input.credential);
    if (!config.key) return json({message:'Перепроверь подключение в профиле и открой помощника заново.'},409);
  }
  if (!validKey(config.key)) return json({message:'Введи свой API-ключ выбранного провайдера.'},400);
  const plan=input.plan;
  if (plan===undefined ? !validId(input.requestId) : input.requestId!==undefined)
    return json({message:'Неверный идентификатор запроса.'},400);
  if (plan!==undefined && (!plan || typeof plan.task!=='string' || !plan.task || plan.task.length>180 ||
      !validId(plan.id) || !Number.isSafeInteger(plan.version) || plan.version<1))
    return json({message:'Открой сохранённую задачу и проверь параметры плана.'},400);
  const result=await runAgent(env.DB,env.network,config,agent,input.prompt,access.id,{access,email,initialCreator,userId,plan,credential:input.credential,requestId:input.requestId,source:input.source});
  if (plan && result.answer) return json({saved:true});
  return result.answer?json({answer:result.answer}):json({message:result.error,registered:result.started!=null || !!result.duplicate},result.status);
}
