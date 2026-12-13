import { desk } from './desk.mjs';
import { flows } from './flows.mjs';
import { skills } from './skills.mjs';
import { resourceServer } from './skill-resources.mjs';
import { documents } from './documents.mjs';
import { writeRecord } from './records.mjs';
import { readPage, receive } from './transfer.mjs';
import { downloadBackup, restoreBackup } from './backup.mjs';
import { writeTask, invalidSubtasks } from './tasks.mjs';
import { connect, connectClient, devices } from './connect.mjs';
import { personalConnections } from './personal-connections.mjs';
import { headers, json } from './http.mjs';
import { changeStudioAccess, createStudio, getStudioAccess, initialStudioId, listStudios,
  memberChangedStructure, normalizeStudioEmail, studioAccessResponse, studioManagers, studioTaskAssignees,
  studioWriteAllowed, studioWriteParams, workspaceModulesAllowed } from './studio-access.mjs';
import { personalProfile } from './studio-profile.mjs';
import { history } from './history.mjs';
import { agents } from './agents.mjs';
import { assistant } from './assistant.mjs';
import { planJournal } from './plans.mjs';
import { taskComments } from './task-comments.mjs';
import { validRelationData } from '../ui/core/relation-data.js';
import { changedWorkspaceModules } from '../ui/core/workspace-scope.js';

export default {
  async fetch(request, env, assets) {
    const url = new URL(request.url);
    const userId = request.headers.get('oai-authenticated-user-id');
    if (!userId) {
      return json({ message: 'Войди, чтобы открыть рабочее пространство.' }, 401);
    }

    if (!['/api/workspace','/api/profile','/api/health','/api/access','/api/studios'].includes(url.pathname)) {
      const asset = assets && Object.hasOwn(assets, url.pathname) && assets[url.pathname];
      if (!asset || !['HEAD', 'GET'].includes(request.method)) return new Response(null, { status: 404 });
      return new Response(request.method === 'HEAD' ? null : asset[1], {
        headers: { ...headers, 'Content-Type': asset[0] + '; charset=utf-8' },
      });
    }

    try {
      const db = env.DB;
      const email=normalizeStudioEmail(request.headers.get('oai-authenticated-user-email'));
      const initialCreator=normalizeStudioEmail(env.STUDIO_CREATOR_EMAIL);
      if (!email) return json({message:'Не удалось определить email аккаунта.'},401);
      if (request.method !== 'GET') {
        const mcp=url.pathname==='/api/workspace' && url.searchParams.get('view')==='mcp' && request.method==='POST';
        if (request.method !== 'PUT' && !mcp) return json({ message: 'Метод недоступен.' }, 405);
        if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) {
          return json({ message: 'Запрос с другого сайта.' }, 403);
        }
        if (url.pathname==='/api/studios' && url.searchParams.get('view')==='restore' &&
            request.headers.get('Content-Type')==='application/octet-stream') return await restoreBackup(request,db,email,userId);
        if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
          return json({ message: 'Ожидался JSON.' }, 415);
        }
      }
      if (url.pathname==='/api/profile' && url.searchParams.get('view')==='devices') return await devices(request,db,userId,email);
      if (url.pathname==='/api/profile' && url.searchParams.get('view')==='connections') return await personalConnections(request,env,userId);
      if (url.pathname==='/api/profile') return await personalProfile(request,db,userId,env.STUDIO_GITHUB_PROFILE);
      if (url.pathname==='/api/studios') {
        if (request.method==='GET') return await listStudios(db,email,initialCreator);
        const body=await request.text();
        if (body.length>8192) return json({message:'Слишком длинный запрос.'},413);
        let value;
        try { value=JSON.parse(body); } catch { return json({message:'Неверный формат данных.'},400); }
        return await createStudio(db,email,value);
      }
      const studioId=url.searchParams.get('studio') ?? initialStudioId;
      const access=await getStudioAccess(db,studioId,email,initialCreator);
      if (url.pathname === '/api/access') {
        if (request.method==='GET' && url.searchParams.get('view')==='task-assignees') {
          if (!access.role || access.archived || access.hiddenModules.includes('tasks')) {
            return json({message:'Список участников недоступен.'},403);
          }
          return json({assignees:await studioTaskAssignees(db,access,email,userId,true)});
        }
        if (request.method==='GET') return await studioAccessResponse(db,access,email);
        if (!studioManagers.has(access.role)) return json({message:'Управлять доступом может создатель или администратор.'},403);
        const body=await request.text();
        if (body.length>8192) return json({message:'Слишком длинный запрос.'},413);
        let change;
        try { change=JSON.parse(body); } catch { return json({message:'Неверный формат данных.'},400); }
        if (change?.action==='purge' && request.headers.get('Origin')!==url.origin) {
          return json({message:'Запрос с другого сайта.'},403);
        }
        const rejected=await changeStudioAccess(db,access,email,change,initialCreator);
        return rejected ?? await studioAccessResponse(db,await getStudioAccess(db,studioId,email,initialCreator),email);
      }
      if (!access.role) return json({message:'Попроси создателя студии добавить email твоего аккаунта.'},403);
      if (access.archived) {
        return json({message:'Студия удалена.'},410);
      }
      if (request.method==='PUT' && access.role==='viewer' && !(url.pathname==='/api/workspace' && url.searchParams.get('view')==='desk')) return json({message:'У тебя доступ только на просмотр.'},403);
      if (url.pathname==='/api/workspace') {
        const view=url.searchParams.get('view');
        if (view==='desk') return await desk({db,email,userId,access},request,url);
        if (view==='flows') return await flows({db,env,email,userId,access,initialCreator},request);
        if (view==='skills' || view==='mcp') {
          if (access.role==='viewer' || access.hiddenModules.includes('skills')) return json({message:'Нет доступа к навыкам.'},403);
          const ctx={db,env,email,userId,access,initialCreator};
          return view==='mcp'?await resourceServer(ctx,request,url):await skills(ctx,request,url);
        }
        if (view==='documents') return await documents(request,url,db,access,email,userId,initialCreator);
        if (view==='connect-client') return await connectClient(request,db,initialCreator);
        if (view==='plan-journal' && request.method==='GET') return await planJournal(db,access,email,userId,url.searchParams.get('task'));
        if (view==='connect') return await connect(request,db,access,email,userId,initialCreator);
        if (view==='page' && request.method==='GET') return await readPage(db,studioId,url);
        if (view==='backup') return await downloadBackup(request,db,access,email,initialCreator);
        if (view==='history') return await history(request,db,access,email,initialCreator);
        if (view==='agent-people' && request.method==='GET' && access.role!=='viewer') {
          return json({people:await studioTaskAssignees(db,access,email,userId,false,true)});
        }
        if (view==='agents') return await agents(request,env,access,email,initialCreator,userId);
        if (view==='assistant') return await assistant(request,env,access,email,initialCreator,userId);
      }
      if (url.pathname==='/api/workspace' && url.searchParams.get('view')==='task-comments') {
        return await taskComments(request,url,db,access,email,userId,initialCreator);
      }
      if (url.pathname === '/api/health') {
        if (request.method !== 'GET') return json({message:'Метод недоступен.'},405);
        await db.prepare('SELECT revision FROM workspace_current WHERE studio_id = ?').bind(studioId).first();
        return json({status:'ok'});
      }
      if (request.method === 'GET') {
        const since=url.searchParams.get('since');
        const row = await db.prepare(`SELECT revision,
          CASE WHEN CAST(revision AS TEXT) = ? THEN NULL ELSE payload END AS payload
          FROM workspace_current WHERE studio_id = ?`).bind(since,studioId).first();
        if (since!==null && since===String(row?.revision ?? 0)) return json({revision:row?.revision ?? 0,unchanged:true});
        return json(row ? { revision: row.revision, data: JSON.parse(row.payload) } : { revision: 0, data: null });
      }
      const bytes=await receive(request,db,userId);
      if (bytes instanceof Response) return bytes;
      const body=bytes.toString('utf8');
      let input;
      try { input = JSON.parse(body); } catch { return json({ message: 'Неверный формат данных.' }, 400); }
      if (url.pathname==='/api/workspace' && url.searchParams.get('view')==='task') {
        return await writeTask(db,access,email,userId,initialCreator,input);
      }
      if (url.pathname==='/api/workspace' && url.searchParams.get('view')==='record') {
        return await writeRecord(db,access,email,initialCreator,input);
      }
      const { revision, data, scope } = input ?? {};
      let prior, retained;
      if (input?.keepTasks===true && data && typeof data==='object' && !Object.hasOwn(data,'tasks') && Number.isSafeInteger(revision)) {
        prior=await db.prepare('SELECT revision,payload FROM workspace_current WHERE studio_id=? AND revision=?')
          .bind(studioId,revision).first();
        if (!prior) return json({code:'workspace_conflict',message:'Студия изменилась. Черновик остался в этой вкладке.'},409);
        retained=JSON.parse(prior.payload);
        data.tasks=retained.tasks;
      }
      if (!Number.isSafeInteger(revision) || revision < 0 ||
          !['projects', 'tasks', 'ideas', 'transactions', 'services'].every(key => Array.isArray(data?.[key])) ||
          !data.models || typeof data.models !== 'object' || Array.isArray(data.models) || !validRelationData(data)) {
        return json({ message: 'Неверный формат данных.' }, 400);
      }
      if (scope!==undefined && (!Array.isArray(scope) || scope.length>80 ||
        !scope.every(id=>typeof id==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(id)))) {
        return json({message:'Неверный список модулей.'},400);
      }
      if (data.tasks.some(invalidSubtasks)) return json({message:'Проверь подзадачи. Можно добавить до 50 шагов.'},400);
      prior ??= await db.prepare('SELECT revision, payload FROM workspace_current WHERE studio_id = ?').bind(studioId).first();
      const previous=prior ? retained ?? JSON.parse(prior.payload) : {
        projects:[],services:[],tasks:[],ideas:[],transactions:[],models:{},
        nextTaskNumber:data.nextTaskNumber===undefined ? undefined : 1,
        demo:studioId===initialStudioId && env.STUDIO_EMPTY_START!==true,
      };
      if (access.role!=='creator') {
        if (access.role==='member' && memberChangedStructure(previous,data)) return json({message:'Настройки пространства меняет создатель или администратор.'},403);
        if (previous.demo!==data.demo) return json({message:'Очистить всё пространство может только создатель.'},403);
      }
      // Only the local demo starts with sample records that have never been saved.
      const changed=!prior && previous.demo ? [] : changedWorkspaceModules(previous,data);
      const scopes=[...new Set([...(scope ?? []),...changed])];
      const unavailable=access.hiddenModules.filter(id=>scopes.includes(id));
      const moduleUnavailable=ids=>json({code:'module_disabled',modules:ids,
        message:'Один из нужных модулей выключен. Изменения остались в открытой вкладке.'},409);
      if (unavailable.length) return moduleUnavailable(unavailable);
      if (scope===undefined && access.hiddenModules.length) {
        return json({code:'module_settings_changed',message:'Настройки модулей изменились. Скопируй черновик и обнови вкладку.'},409);
      }
      if (data.recordLinks && JSON.stringify(data.recordLinks)!==JSON.stringify(previous.recordLinks)) {
        const ids=[...new Set(data.recordLinks.flatMap(link=>[link.from,link.to])
          .filter(point=>point.module==='documents').map(point=>point.id))];
        if (ids.length) {
          const visible=await db.prepare(`SELECT count(*) AS total FROM studio_documents WHERE studio_id=?
            AND owner IS NULL AND version=1 AND id IN (SELECT value FROM json_each(?))`)
            .bind(studioId,JSON.stringify(ids)).first();
          if (visible.total!==ids.length) return json({message:'Связи доступны только для документов студии.'},400);
        }
      }
      if (data.tasks.some(task=>task?.assigneeId)) {
        const oldAssignees=new Map((previous.tasks ?? []).filter(Boolean).map(task=>[task.id,task.assigneeId]));
        const assigned=data.tasks.filter(task=>task?.assigneeId && oldAssignees.get(task.id)!==task.assigneeId);
        if (assigned.length) {
          const eligible=new Set((await studioTaskAssignees(db,access,email,userId)).map(person=>person.id));
          if (assigned.some(task=>!eligible.has(task.assigneeId))) {
            return json({message:'Исполнитель больше не доступен. Открой задачу заново и выбери участника студии.'},400);
          }
        }
      }
      const payload = JSON.stringify(data);
      const info=JSON.stringify({at:Date.now(),author:email,modules:changed});
      const allowed=studioWriteParams(access,email,initialCreator);
      const activeModules=[studioId,scope===undefined?1:0,JSON.stringify(scopes)];
      const result = revision === 0
        ? await db.prepare(`INSERT OR IGNORE INTO studio_workspaces (studio_id, revision, payload, change_info) SELECT ?, 1, ?, ? WHERE ${studioWriteAllowed} AND ${workspaceModulesAllowed}`).bind(studioId,payload,info,...allowed,...activeModules).run()
        : await db.prepare(`UPDATE studio_workspaces SET row_mode=0,task_counter=NULL,revision = revision + 1, payload = ?, change_info = ? WHERE studio_id = ? AND revision = ? AND ${studioWriteAllowed} AND ${workspaceModulesAllowed}`).bind(payload,info,studioId,revision,...allowed,...activeModules).run();
      if (!result.meta.changes) {
        const latest=await getStudioAccess(db,studioId,email,initialCreator);
        if (!latest.role || latest.role==='viewer' || latest.archived) return json({message:'Доступ к редактированию изменился.'},403);
        const blocked=latest.hiddenModules.filter(id=>scope===undefined || scopes.includes(id));
        if (blocked.length) return moduleUnavailable(blocked);
        return json({code:'workspace_conflict',message:'Данные изменились в другой сессии. Черновик остался в этой вкладке.'},409);
      }
      return json({ revision: revision + 1 });
    } catch (error) {
      console.error('Workspace request failed:',error.name);
      return json({ message: 'Хранилище временно недоступно.' }, 503);
    }
  },
};
