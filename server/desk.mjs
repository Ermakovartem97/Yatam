import { json } from './http.mjs';
import { studioPersonId } from './studio-access.mjs';

const categories=['assigned','mention','reply','due','review','error'];
const date=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s);
const invalid=()=>json({message:'Обнови входящие и повтори действие.'},400);

export async function desk({db,email,userId,access},request,url) {
  const studio=access.id,owner=userId,day=url.searchParams.get('day');
  const enabled=id=>!access.hiddenModules.includes(id);
  const inbox=enabled('inbox'),tasks=enabled('tasks');
  if (!date(day) || !inbox && !tasks) return invalid();
  const self=await studioPersonId(studio,email);
  if (request.method==='PUT') {
    const {kind,key,stamp}=await request.json().catch(()=>null) ?? {};
    if (typeof key!=='string' || !key || key.length>256 || typeof stamp!=='string' || stamp.length>600 ||
      !(tasks && kind==='focus' && (!stamp || stamp===day) || inbox && (kind==='seen' || kind==='mute' && categories.includes(key)))) return invalid();
    if (stamp) await db.prepare(`INSERT INTO desk_items(studio,owner,kind,key,stamp) VALUES(?,?,?,?,?)
      ON CONFLICT(studio,owner,kind,key) DO UPDATE SET stamp=excluded.stamp`).bind(studio,owner,kind,key,stamp).run();
    else await db.prepare('DELETE FROM desk_items WHERE studio=? AND owner=? AND kind=? AND key=?').bind(studio,owner,kind,key).run();
    return json({saved:true});
  }
  const {results}=await db.prepare('SELECT kind,key,stamp FROM desk_items WHERE studio=? AND owner=?').bind(studio,owner).all();
  const focus=tasks?results.filter(x=>x.kind==='focus' && x.stamp===day).map(x=>x.key):[];
  if (!inbox || url.searchParams.has('focus')) return json({focus});
  const muted=results.filter(x=>x.kind==='mute').map(x=>x.key);
  const seen=new Map(results.filter(x=>x.kind==='seen').map(x=>[x.key,x.stamp]));
  const grouped=new Map();
  function add(key,kind,value,time,detail={}) {
    if (muted.includes(kind)) return;
    const row=grouped.get(key) ?? {key,events:{},time:0,...detail};
    row.events[kind]=String(value);
    row.time=Math.max(time || 0,row.time);
    grouped.set(key,row);
  }
  if (tasks) {
    const [workspace,comments,jobs,errors,drafts]=await Promise.all([
      db.prepare("SELECT row_mode,json_extract(payload,'$.taskColumns') AS columns,CASE WHEN row_mode=0 THEN json_extract(payload,'$.tasks') END AS legacy FROM studio_workspaces WHERE studio_id=?").bind(studio).first(),
      db.prepare(`WITH involved AS (SELECT task_id,min(sequence) AS first_post FROM studio_task_comments
        WHERE studio_id=? AND author_id=? GROUP BY task_id)
        SELECT c.task_id, m.person IS NOT NULL AS mention, i.task_id IS NOT NULL AS involved,
          max(c.sequence) AS seq,c.created_at FROM studio_task_comments c
        LEFT JOIN comment_mentions m ON m.sequence=c.sequence AND m.person=?
        LEFT JOIN involved i ON i.task_id=c.task_id WHERE c.studio_id=? AND c.author_id<>?
        AND (i.task_id IS NULL OR c.sequence>i.first_post OR m.person IS NOT NULL)
        GROUP BY c.task_id,mention ORDER BY seq`).bind(studio,self,self,studio,self).all(),
      db.prepare(`SELECT id,task_id,state,finished_at FROM studio_connect
        WHERE studio_id=? AND user_id=? AND state IN ('done','error','unknown') AND expires_at>?`).bind(studio,userId,Date.now()).all(),
      db.prepare(`SELECT task_ref,id,max(started) AS at FROM ai_runs
        WHERE studio_id=? AND payer IN (?,?) AND task_ref IS NOT NULL AND (scheduled=0 OR ?=1) AND started>? GROUP BY task_ref
        HAVING outcome IS NOT NULL AND outcome<>'done'`)
        .bind(studio,self,['creator','admin'].includes(access.role)?'studio':self,Number(enabled('flows')),Date.now()-30*86400000).all(),
      enabled('flows') && access.role==='creator' ? db.prepare(`SELECT r.id,r.started,r.status,json_extract(f.config,'$.trigger') AS trigger,
          json_extract(f.config,'$.output') AS output FROM flow_runs r JOIN flows f ON f.id=r.flow
          WHERE f.studio=? AND f.owner=? AND r.published=0 AND (r.status='draft' OR r.status='review' AND f.current_run=r.id)
          ORDER BY r.started DESC LIMIT 50`).bind(studio,email).all() : null,
    ]);
    const done=new Set(JSON.parse(workspace?.columns || 'null')?.filter(c=>c.done).map(c=>c.id) ?? ['done']);
    const list=workspace?.row_mode?(await db.prepare(`SELECT task_id AS id,json_extract(payload,'$.stage') AS stage,
      json_extract(payload,'$.assigneeId') AS assigneeId,json_extract(payload,'$.due') AS due FROM studio_tasks WHERE studio_id=?`).bind(studio).all()).results:
      JSON.parse(workspace?.legacy || '[]');
    const byId=new Map(list.map(t=>[t.id,t]));
    function taskEvent(id,kind,value,at) {
      if (byId.has(id)) add('task/'+id,kind,value,at,{task:id});
    }
    for (const t of byId.values()) {
      if (t.assigneeId!==self || done.has(t.stage)) continue;
      taskEvent(t.id,'assigned',self);
      if (date(t.due) && t.due<=day) taskEvent(t.id,'due',t.due+'-'+day);
    }
    for (const r of comments.results) {
      if (r.mention || r.involved || byId.get(r.task_id)?.assigneeId===self)
        taskEvent(r.task_id,r.mention?'mention':'reply',r.seq,r.created_at);
    }
    for (const r of jobs.results) taskEvent(r.task_id,r.state==='done'?'review':'error',r.id,r.finished_at);
    for (const r of errors.results) taskEvent(r.task_ref,'error',r.id,r.at);
    if (drafts) {
      for (const r of drafts.results) if (r.output!=='document' || enabled('documents'))
        add('flow/'+r.id,r.status==='draft'?'review':'error',r.id,r.started,{route:'flows/'+r.id,trigger:r.trigger});
    }
  }
  if (enabled('documents') && enabled('skills') && access.role!=='viewer') {
    const reviews=await db.prepare(`SELECT r.document,d.title,r.id,r.started FROM skill_results r JOIN studio_documents d
      ON d.studio_id=r.studio_id AND d.id=r.document AND d.version=r.source_version
      WHERE r.studio_id=? AND r.accepted=0 AND d.owner IS NULL AND
        d.version=(SELECT max(version) FROM studio_documents WHERE studio_id=d.studio_id AND id=d.id)
      ORDER BY r.started DESC LIMIT 50`).bind(studio).all();
    for (const r of reviews.results) add('doc/'+r.id,'review',r.id,r.started,{route:'documents/'+r.document+'/discussion',title:r.title});
  }
  const items=Array.from(grouped.values(),r=>{
    const stamp=JSON.stringify(r.events);
    return {...r,stamp,read:seen.get(r.key)===stamp};
  }).sort((a,b)=>a.read-b.read || b.time-a.time);
  return json({items,muted,focus});
}
