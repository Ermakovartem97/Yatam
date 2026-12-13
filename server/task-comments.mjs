import { taskExists, taskParams } from './tasks.mjs';
import { json } from './http.mjs';
import { studioTaskAssignees, studioWriteAllowed, studioWriteParams, workspaceModulesAllowed } from './studio-access.mjs';

const commentsPageSize=40;

export async function taskComments(request,url,db,access,email,userId,initialCreator) {
  if (access.hiddenModules.includes('tasks')) return json({message:'Модуль задач выключен.'},403);
  const task=url.searchParams.get('task');
  if (!task || task.length>180) return json({message:'Укажи задачу.'},400);
  const exists=await db.prepare(`SELECT 1 WHERE ${taskExists}`).bind(...taskParams(access.id,task)).first();
  if (!exists) return json({message:'Сначала сохрани задачу, чтобы открыть обсуждение.'},404);

  if (request.method==='GET') {
    const before=url.searchParams.get('before');
    const after=url.searchParams.get('after');
    const cursor=before ?? after;
    if (before!==null && after!==null || cursor!==null && (!/^[1-9]\d*$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))) {
      return json({message:'Неверная страница обсуждения.'},400);
    }
    const forward=after!==null;
    const {results}=await db.prepare(`SELECT sequence AS id, author_id AS authorId, author_name AS authorName,
      body, created_at AS createdAt FROM studio_task_comments
      WHERE studio_id=? AND task_id=? AND (? IS NULL OR sequence ${forward?'>':'<'} ?)
      ORDER BY sequence ${forward?'ASC':'DESC'} LIMIT ?`)
      .bind(access.id,task,cursor,Number(cursor),commentsPageSize+1).all();
    const comments=results.slice(0,commentsPageSize);
    if (!forward) comments.reverse();
    return json({comments,hasMore:results.length>commentsPageSize});
  }

  const raw=await request.text();
  if (raw.length>14000) return json({message:'Комментарий слишком длинный.'},413);
  let input;
  try { input=JSON.parse(raw); } catch { return json({message:'Неверный формат комментария.'},400); }
  const body=typeof input?.body==='string'?input.body.trim():'';
  const clientId=input?.clientId;
  if (!body || body.length>2000 || typeof clientId!=='string' || !/^[0-9a-f-]{36}$/.test(clientId)) {
    return json({message:'Введи комментарий до 2000 символов.'},400);
  }
  const people=await studioTaskAssignees(db,access,email,userId);
  const author=people.find(person=>person.self);
  if (!author) return json({message:'Доступ к обсуждению изменился.'},403);
  const insert={sql:`INSERT OR IGNORE INTO studio_task_comments
    (studio_id,task_id,author_id,author_name,client_id,body,created_at)
    SELECT ?,?,?,?,?,?,? WHERE ${studioWriteAllowed} AND ${workspaceModulesAllowed} AND ${taskExists}`,
    args:[access.id,task,author.id,author.name,clientId,body,Date.now(),
      ...studioWriteParams(access,email,initialCreator),access.id,0,'["tasks"]',...taskParams(access.id,task)]};
  const mentions=body.includes('@')?people.filter(p=>!p.self && body.split('@'+p.name).slice(1).some(rest=>
    rest.startsWith('·'+p.id.slice(0,6)) || (/^(?:$|[\s,.!?;:])/u.test(rest) && people.filter(x=>x.name===p.name).length===1))):[];
  if (mentions.length) {
    await db.batch([insert,{sql:`INSERT OR IGNORE INTO comment_mentions(sequence,person)
      SELECT c.sequence,j.value FROM studio_task_comments c,json_each(?) j
      WHERE changes()=1 AND c.studio_id=? AND c.task_id=? AND c.author_id=? AND c.client_id=?`,
      args:[JSON.stringify(mentions.map(p=>p.id)),access.id,task,author.id,clientId]}]);
  } else await db.prepare(insert.sql).bind(...insert.args).run();
  const comment=await db.prepare(`SELECT sequence AS id,author_id AS authorId,author_name AS authorName,
    body,created_at AS createdAt FROM studio_task_comments WHERE studio_id=? AND task_id=? AND author_id=? AND client_id=?`)
    .bind(access.id,task,author.id,clientId).first();
  if (!comment) return json({message:'Доступ к обсуждению изменился. Черновик остался в форме.'},409);
  if (comment.body!==body) return json({message:'Этот комментарий уже был отправлен.'},409);
  return json({comment},201);
}
