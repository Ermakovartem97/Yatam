import { savedKey } from './personal-connections.mjs';
import { json } from './http.mjs';
import { studioPersonId, studioWriteAllowed, studioWriteParams } from './studio-access.mjs';
import { connections, visibleAgents } from './agents.mjs';

import { providers, validKey, authHeaders } from './providers.mjs';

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
  const id=crypto.randomUUID(),started=Date.now(),hour=Math.floor(started/3600000);
  const guard=actor?studioWriteAllowed:"EXISTS(SELECT 1 FROM studios WHERE id=? AND ai_auto=1 AND archived=0)";
  const args=actor?studioWriteParams(actor.access,actor.email,actor.initialCreator):[studio];
  const result=await db.prepare(`INSERT INTO ai_runs(id,studio_id,payer,agent,provider,model,scheduled,started)
    SELECT ?,?,?,?,?,?,?,? WHERE ${guard}
    AND NOT EXISTS(SELECT 1 FROM studios s,json_each(s.hidden_modules) WHERE s.id=? AND value='tasks')
    AND (SELECT count(*) FROM ai_runs WHERE studio_id=? AND payer=? AND started>=?)
      + COALESCE((SELECT requests FROM studio_ai_usage WHERE studio_id=? AND hour=? AND ?='studio'),0)
      < CASE WHEN ?='studio' THEN (SELECT ai_hourly FROM studios WHERE id=?) ELSE 30 END
    AND (? IS NULL OR (SELECT count(*) FROM ai_runs WHERE studio_id=? AND payer=? AND started>=? AND agent=?)
      < (SELECT hourly FROM studio_agents WHERE studio_id=? AND id=? AND revision=? AND enabled=1))`)
    .bind(id,studio,payer,agent?.id??'',config.provider,config.model,Number(!actor),started,...args,studio,
      studio,payer,hour*3600000,studio,hour,payer,payer,studio,agent?.id??null,studio,payer,hour*3600000,
      agent?.id??null,studio,agent?.id??null,agent?.revision??null).run();
  if (!result.meta.changes) return {error:errors.quota,status:429};
  const {answer,outcome,tokens}=await generate(network,config,agent?.persona,prompt);
  await db.prepare('UPDATE ai_runs SET duration=?,outcome=?,tokens=? WHERE id=?')
    .bind(Date.now()-started,outcome,Number.isSafeInteger(tokens) && tokens>=0?tokens:null,id).run();
  return answer?{answer}:{error:errors[outcome],status:502};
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
    const response=await network(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
      headers,body:JSON.stringify(body)});
    if (response.ok) {
      const result=await response.json();
      const answer=claude?result.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n'):
        result.choices?.[0]?.message?.content;
      const usage=result.usage;
      const tokens=usage?.total_tokens ?? (usage?.input_tokens+usage?.output_tokens);
      if (typeof answer==='string' && answer.trim()) return {answer:answer.slice(0,12000),outcome:'done',tokens};
      return {outcome:'failed',tokens};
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
  const result=await runAgent(env.DB,env.network,config,agent,input.prompt,access.id,{access,email,initialCreator});
  return result.answer?json({answer:result.answer}):json({message:result.error},result.status);
}
