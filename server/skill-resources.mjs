import { getStudioAccess } from './studio-access.mjs';
import { repoGrants,repositorySnapshot } from './project-github.mjs';
import { checksum } from '../ui/core/transfer-format.js';
import { json } from './http.mjs';
import { visibleAgents } from './agents.mjs';

export const resourceUri=id=>id.startsWith('github:')?'yatam://github/'+encodeURIComponent(id.slice(7)):'yatam://documents/'+id;
export const readSkill=(ctx,id)=>ctx.db.prepare(`SELECT * FROM skill_versions
  WHERE studio_id=? AND owner=? AND id=? ORDER BY version DESC LIMIT 1`).bind(ctx.access.id,ctx.userId,id).first();

export async function allowedAgent(ctx,id) {
  const agent=(await visibleAgents(ctx.db,ctx.access,ctx.email,id))[0];
  return agent?.enabled ? agent : null;
}

// Both the in-process client and the authenticated HTTP transport use this dispatcher.
export async function resourceMessage(ctx,key,version,message) {
  const {id,method,params}=message ?? {};
  const frame={jsonrpc:'2.0',id:id??null};
  const fail=(code,message)=>({...frame,error:{code,message}});
  if (message?.jsonrpc!=='2.0' || typeof method!=='string') return fail(-32600,'Неверный запрос.');
  if (method==='initialize') return {...frame,result:{protocolVersion:'2025-11-25',capabilities:{resources:{}},
    serverInfo:{name:'yatam',version:'1.7.0'}}};
  if (method==='notifications/initialized' && id===undefined) return null;
  if (method==='ping') return {...frame,result:{}};
  if (!['resources/list','resources/read'].includes(method)) return fail(-32601,'Доступно только чтение ресурсов.');
  const denied=()=>fail(-32002,'Источник недоступен. Обнови навык.');
  const skill=await readSkill(ctx,key);
  if (!skill || skill.version!==version || !await allowedAgent(ctx,skill.agent)) return denied();
  const sources=JSON.parse(skill.sources);
  const target=method==='resources/read'?sources.find(s=>resourceUri(s)===params?.uri):null;
  if (method==='resources/read' && !target) return denied();
  const git=sources.find(id=>id.startsWith('github:'));
  const grant=git && (await repoGrants(ctx)).find(r=>r.key===git);
  const github=grant && {uri:resourceUri(git),mimeType:'application/json',name:'GitHub · '+grant.repository};
  if (target && target===git) {
    if (!grant) return denied();
    const snapshot=await repositorySnapshot(ctx,grant).catch(()=>null);
    const access=await getStudioAccess(ctx.db,ctx.access.id,ctx.email,ctx.initialCreator);
    if (!snapshot || !access.role || access.role==='viewer' || access.archived || access.hiddenModules.includes('skills')) return denied();
    const fresh={...ctx,access};
    if ((await readSkill(fresh,key))?.version!==version ||
        !(await repoGrants(fresh)).some(r=>r.key===git) || !await allowedAgent(fresh,skill.agent)) return denied();
    return {...frame,result:{contents:[{...github,text:JSON.stringify(snapshot),version:await checksum(snapshot)}]}};
  }
  if (ctx.access.hiddenModules.includes('documents'))
    return target?denied():{...frame,result:{resources:github?[github]:[]}};
  const {results}=await ctx.db.prepare(`SELECT id,title,version${target?',body':''} FROM studio_documents d
    WHERE studio_id=? AND owner IS NULL AND id IN (SELECT value FROM json_each(?))
    AND version=(SELECT max(version) FROM studio_documents WHERE studio_id=d.studio_id AND id=d.id)`)
    .bind(ctx.access.id,JSON.stringify(target?[target]:sources)).all();
  const meta=d=>({uri:resourceUri(d.id),mimeType:'text/markdown',name:d.title,version:d.version});
  if (!target) return {...frame,result:{resources:[...results.map(meta),...(github?[github]:[])]}};
  if (!results.length) return denied();
  return {...frame,result:{contents:[{...meta(results[0]),text:results[0].body}]}};
}

export async function resourceServer(ctx,request,url) {
  if (request.method==='GET') return new Response(null,{status:405,headers:{Allow:'POST'}});
  if (request.method!=='POST') return json({message:'Используй POST.'},405);
  const msg=await request.json().catch(()=>null);
  const reply=await resourceMessage(ctx,url.searchParams.get('skill')||'',Number(url.searchParams.get('version')),msg);
  return reply?json(reply):new Response(null,{status:202});
}
