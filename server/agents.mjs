import { json } from './http.mjs';
import { studioManagers, studioPersonId, studioTaskAssignees, studioWriteAllowed, studioWriteParams } from './studio-access.mjs';

import { providers, validModel } from './providers.mjs';

export function connections(env,id) {
  try {
    const configured=JSON.parse(env.AI_CONNECTIONS || '{}')?.[id];
    const legacy=JSON.parse(env.OPENROUTER_STUDIOS || '{}')?.[id];
    const list=configured ?? (legacy ? {default:{...legacy,provider:'OpenRouter'}} : {});
    return Object.entries(list).filter(([alias,c])=>/^[a-zA-Z0-9_-]{1,32}$/.test(alias) &&
      providers.has(c?.provider) && typeof c.key==='string' && c.key.trim() &&
      typeof c.model==='string' && c.model.trim()).map(([alias,c])=>({alias,provider:c.provider,model:c.model,key:c.key}));
  } catch { return []; }
}

// Listing and execution use the same policy. Personal profiles have no manager override.
export async function visibleAgents(db,access,email,id=null) {
  const self=await studioPersonId(access.id,email);
  const {results}=await db.prepare(`WITH profiles AS (
    SELECT id,revision,hourly,name,persona,connection,managers_only AS managersOnly,enabled,daily,
      last_day AS lastDay,report,personal_model AS personalModel,audience,
      owner_email IS NOT NULL AS personal,
      CASE WHEN owner_email IS NULL THEN ? ELSE owner_email=? END AS editable
    FROM studio_agents WHERE studio_id=? AND (? IS NULL OR id=?))
    SELECT * FROM profiles WHERE editable OR (enabled AND
      ((audience IS NULL AND managersOnly=0) OR EXISTS(SELECT 1 FROM json_each(audience) WHERE value=?)))
    ORDER BY name`).bind(Number(studioManagers.has(access.role)),email,access.id,id,id,self).all();
  return results.map(row=>({...row,report:access.hiddenModules.includes('tasks')?null:row.report,
    audience:row.editable && row.audience?JSON.parse(row.audience):null}));
}

export async function agents(request,env,access,email,initialCreator,userId) {
  const manager=studioManagers.has(access.role);
  const denied=()=>json({message:'Нет доступа к настройкам агента.'},403);
  if (access.role==='viewer') return denied();
  const db=env.DB;
  const list=connections(env,access.id);
  if (request.method==='GET') {
    const credentials=env.AI_VAULT_KEY ? (await db.prepare('SELECT provider,revision FROM personal_connections WHERE user_id=?').bind(userId).all()).results : [];
    const self=await studioPersonId(access.id,email);
    const scope=new URL(request.url).searchParams.get('log');
    const policy=scope==='studio' && access.role==='creator'?await db.prepare('SELECT ai_hourly AS hourly,ai_auto AS automatic FROM studios WHERE id=?').bind(access.id).first():null;
    const runs=scope==='personal' || (scope==='studio' && manager)?(await db.prepare(`SELECT agent,provider,model,scheduled,started,duration,outcome,tokens,cost,
      CASE WHEN ? THEN task_ref END AS task,CASE WHEN ? THEN project_ref END AS project,payer='studio' AS shared
      FROM ai_runs WHERE studio_id=? AND payer=? AND started>=?
      ORDER BY started DESC`).bind(Number(!access.hiddenModules.includes('tasks')),Number(!access.hiddenModules.includes('projects')),access.id,scope==='studio'?'studio':self,Date.now()-30*86400000).all()).results:[];
    return json({policy,runs,credentials,self,canSchedule:access.role==='creator' && Boolean(env.cronReady),
      agents:await visibleAgents(db,access,email),providers:[...providers.keys()],
      connections:list.map(({alias,model,provider})=>({alias,model,provider}))});
  }
  const input=await request.json().catch(()=>null);
  if (input?.action==='policy') {
    if (access.role!=='creator') return denied();
    if (!Number.isInteger(input.hourly) || input.hourly<0 || input.hourly>30 || typeof input.automatic!=='boolean')
      return json({message:'Выбери от 0 до 30 запусков в час.'},400);
    const result=await db.prepare(`UPDATE studios SET ai_hourly=?,ai_auto=? WHERE id=? AND ${studioWriteAllowed}`)
      .bind(input.hourly,Number(input.automatic),access.id,...studioWriteParams(access,email,initialCreator)).run();
    return result.meta.changes?json({saved:true}):denied();
  }
  const {id,revision,name,persona,connection,managersOnly,enabled,personalModel}=input ?? {};
  const personal=input?.personal===true;
  if (!personal && !manager) return denied();
  const owner=personal?email:null;
  if (!Number.isSafeInteger(revision) || revision<0 || (revision && (typeof id!=='string' || !/^[0-9a-f-]{36}$/.test(id)))) {
    return json({message:'Проверь версию агента.'},400);
  }
  const daily=input.daily===true && enabled===true;
  if (daily && (personal || access.role!=='creator' || !env.cronReady || access.hiddenModules.includes('tasks'))) {
    return json({message:'Расписание доступно создателю только для агента студии с подключёнными задачами и CRON_SECRET.'},403);
  }
  if (daily && await db.prepare('SELECT 1 FROM studio_agents WHERE studio_id=? AND daily=1 AND id<>?')
    .bind(access.id,revision?id:'').first()) return json({message:'Сначала отключи расписание у другого агента.'},409);
  const allowed=studioWriteParams(access,email,initialCreator);
  const match=`studio_id=? AND id=? AND revision=? AND owner_email IS ? AND ${studioWriteAllowed}`;
  let result;
  if (input.remove===true && revision) {
    result=await db.prepare('DELETE FROM studio_agents WHERE '+match).bind(access.id,id,revision,owner,...allowed).run();
  } else {
    const validConnection=personal ? providers.has(connection) && validModel(personalModel) :
      typeof connection==='string' && /^[a-zA-Z0-9_-]{1,32}$/.test(connection) &&
      (!enabled || list.some(c=>c.alias===connection));
    if (typeof name!=='string' || !name.trim() || name.length>48 ||
        typeof persona!=='string' || !persona.trim() || persona.length>1800 ||
        typeof enabled!=='boolean' || typeof managersOnly!=='boolean' || !validConnection) {
      return json({message:'Проверь имя, инструкции и подключение. Для личного агента укажи API-идентификатор модели.'},400);
    }
    const audience=input.audience ?? (personal && !input.shareTeam ? [] : null);
    if (audience!==null) {
      if (!Array.isArray(audience) || audience.length>100) return json({message:'Проверь список доступа.'},400);
      if (audience.length) {
        const people=await studioTaskAssignees(db,access,email,userId,false,true);
        const ids=new Set(people.map(person=>person.id));
        if (audience.some(person=>!ids.has(person))) return json({message:'Состав команды изменился. Проверь доступ.'},409);
      }
    }
    const hourly=input.hourly ?? 30;
    if (!Number.isInteger(hourly) || hourly<0 || hourly>30) return json({message:'Проверь лимит запусков.'},400);
    const fields=[hourly,name.trim(),persona.trim(),connection,Number(!personal && managersOnly),Number(enabled),Number(daily),
      personal?personalModel:null,audience===null?null:JSON.stringify([...new Set(audience)])];
    result=revision ? await db.prepare(`UPDATE OR IGNORE studio_agents SET hourly=?,name=?,persona=?,connection=?,managers_only=?,enabled=?,daily=?,report=NULL,
      personal_model=?,audience=?,revision=revision+1 WHERE ${match}`)
      .bind(...fields,access.id,id,revision,owner,...allowed).run() :
      await db.prepare(`INSERT OR IGNORE INTO studio_agents(studio_id,id,revision,hourly,name,persona,connection,managers_only,enabled,daily,personal_model,audience,owner_email)
        SELECT ?,?,1,?,?,?,?,?,?,?,?,?,? WHERE ${studioWriteAllowed} AND (SELECT count(*) FROM studio_agents WHERE studio_id=? AND owner_email IS ?)<12`)
        .bind(access.id,crypto.randomUUID(),...fields,owner,...allowed,access.id,owner).run();
  }
  if (!result.meta.changes) return json({message:'Проверь права и обнови список. Лимит — 12 профилей на владельца в студии.'},409);
  return json({saved:true});
}
