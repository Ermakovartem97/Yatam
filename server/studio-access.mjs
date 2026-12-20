import { json } from './http.mjs';

const assignableStudioRoles=new Set(['admin','member','viewer']);
const workFields=new Set(['projects','ideas','tasks','transactions','services','models','nextTaskNumber','extensions','recordLinks']);
const studioManagers=new Set(['creator','admin']);
const initialStudioId='main';
const studioUuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const normalizeStudioEmail = value => typeof value==='string' ? value.trim().toLowerCase() : '';
const studioName = value => typeof value==='string' ? value.trim() : '';

async function listStudios(db,email,initialCreator) {
  const {results}=await db.prepare(`SELECT s.id, s.name, s.icon, s.archived,
    CASE WHEN COALESCE(s.creator_email, ?) = ? THEN 'creator' ELSE m.role END AS role
    FROM studios s LEFT JOIN studio_members m ON m.studio_id = s.id AND m.email = ?
    WHERE COALESCE(s.creator_email, ?) = ? OR (s.archived = 0 AND m.role IS NOT NULL)
    ORDER BY s.archived, s.name COLLATE NOCASE, s.id`).bind(initialCreator,email,email,initialCreator,email).all();
  return json({studios:results.map(studio=>({id:studio.id,name:studio.name,role:studio.role,...(studio.icon?{icon:studio.icon}:{}),archived:Boolean(studio.archived)}))});
}

async function createStudio(db,email,value) {
  const id=typeof value?.id==='string' ? value.id : '';
  const name=studioName(value?.name);
  if (!studioUuid.test(id) || !name || name.length>80) return json({message:'Укажи название студии до 80 символов.'},400);
  await db.prepare(`INSERT OR IGNORE INTO studios (id, name, creator_email) SELECT ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM studio_deleted_ids WHERE id=?)`).bind(id,name,email,id).run();
  const registered=await db.prepare('SELECT id, name FROM studios WHERE id = ? AND creator_email = ?').bind(id,email).first();
  return registered ? json({studio:registered}) : json({message:'Не удалось создать студию. Открой форму заново.'},409);
}

async function getStudioAccess(db,id,email,initialCreator,withRevision=false) {
  const row=await db.prepare(`SELECT s.id, s.name, s.icon, s.archived, s.hidden_modules, s.module_order, COALESCE(s.creator_email, ?) AS creator, m.role,
    ${withRevision?'(SELECT revision FROM workspace_modules WHERE studio_id=s.id) AS workspace_revision,':''}
    EXISTS(SELECT 1 FROM flows f WHERE f.studio=s.id AND f.state='on' AND (
      f.next<=unixepoch()*1000 OR f.next IS NULL AND (
        (json_extract(f.config,'$.trigger')='reply' AND EXISTS(
          SELECT 1 FROM studio_task_comments c WHERE c.studio_id=s.id AND c.task_id=json_extract(f.config,'$.task') AND c.sequence>f.cursor))
        OR (json_extract(f.config,'$.trigger')='steps' AND EXISTS(
          SELECT 1 FROM studio_tasks t WHERE t.studio_id=s.id AND t.task_id=json_extract(f.config,'$.task')
          AND json_array_length(t.payload,'$.subtasks')>0 AND NOT EXISTS(
            SELECT 1 FROM json_each(t.payload,'$.subtasks') step WHERE NOT json_extract(step.value,'$.done'))))
      ))) AS due
    FROM studios s LEFT JOIN studio_members m ON m.studio_id = s.id AND m.email = ? WHERE s.id = ?`).bind(initialCreator,email,id).first();
  if (!row) return {role:null};
  const role=row.creator===email ? 'creator' : row.role;
  if (!role) return {role:null};
  return {id:row.id,name:row.name,...(withRevision && role && !row.archived?{workspaceRevision:row.workspace_revision ?? 0}:{}),...(row.icon?{icon:row.icon}:{}),role,creator:row.creator,...(role==='creator' && row.due?{flowDue:true}:{}),archived:Boolean(row.archived),
    hiddenModules:JSON.parse(row.hidden_modules),moduleOrder:JSON.parse(row.module_order)};
}

async function studioAccessResponse(db,access,email) {
  const {creator,...result}=access;
  if (studioManagers.has(access.role) && !access.archived) {
    const {results}=await db.prepare(`SELECT m.email, m.role, json_extract(p.payload,'$.name') AS name,
      p.user_id IS NOT NULL AS guest FROM studio_members m
      LEFT JOIN personal_profiles p ON m.email LIKE '%@guests.yatam.invalid'
        AND p.user_id='guest:' || substr(m.email,1,instr(m.email,'@')-1)
      WHERE m.studio_id=? ORDER BY m.email`).bind(access.id).all();
    result.members=[{email:creator,role:'creator',self:email===creator},...results.map(member=>({...member,self:member.email===email}))];
  }
  return json(result);
}

export async function studioPersonId(studio,email) {
  const key=new TextEncoder().encode(studio+'\0'+email);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',key)).slice(0,16),
    byte=>byte.toString(16).padStart(2,'0')).join('');
}

async function studioTaskAssignees(db,access,email,userId,includeAppearance=false,editorsOnly=false) {
  const {results}=await db.prepare(`WITH team(email,role) AS (
    SELECT ?, 'creator' UNION ALL
    SELECT email,role FROM studio_members WHERE studio_id=? AND email<>?
  )
  SELECT team.email,team.role,COALESCE(NULLIF(TRIM(json_extract(p.payload,'$.name')),''),
    NULLIF(TRIM(a.display_name),''),'') AS name,
    json_extract(p.payload,'$.avatar') AS avatar,
    json_extract(p.payload,'$.avatarColor') AS avatar_color,
    CASE WHEN ? AND json_extract(p.payload,'$.avatar')='photo' THEN json_extract(p.payload,'$.avatarPhoto') END AS photo,
    COALESCE(a.github_id,a.user_id) AS github
  FROM team LEFT JOIN studio_auth_accounts a ON a.email=team.email
  LEFT JOIN personal_profiles p ON p.user_id=COALESCE(a.user_id,CASE WHEN team.email=? THEN ? END)
  WHERE team.email<>''`)
    .bind(access.creator,access.id,access.creator,Number(includeAppearance),email,userId).all();
  const members=editorsOnly?results.filter(row=>row.role!=='viewer' && row.email!==email):results;
  return Promise.all(members.map(async member=>{
    const id=await studioPersonId(access.id,member.email);
    const roleLabel={creator:'Создатель',admin:'Администратор',member:'Участник',viewer:'Наблюдатель'}[member.role];
    const person={id,name:member.name || roleLabel,self:member.email===email};
    if (includeAppearance) {
      const githubId=/^github:([1-9][0-9]*)$/.exec(member.github)?.[1];
      const avatar=member.avatar ?? (githubId?'github':null);
      if (avatar) person.appearance={avatar,avatarColor:member.avatar_color,
        ...(avatar==='github' && githubId?{githubId}:{}),...(member.photo?{avatarPhoto:member.photo}:{})};
    }
    return person;
  }));
}

// Recheck the actor and the same studio at the point of mutation.
const studioWriteAllowed=`EXISTS (SELECT 1 FROM studios s WHERE s.id = ? AND s.archived = 0 AND
  (COALESCE(s.creator_email, ?) = ? OR EXISTS (SELECT 1 FROM studio_members m WHERE m.studio_id = s.id AND m.email = ? AND m.role = ?)))`;
const studioWriteParams = (access,email,initialCreator) => [access.id,initialCreator,email,email,access.role];
const workspaceModulesAllowed=`NOT EXISTS (
  SELECT 1 FROM studios s, json_each(s.hidden_modules) hidden WHERE s.id = ?
  AND (? = 1 OR hidden.value IN (SELECT value FROM json_each(?)))
)`;

async function changeStudioAccess(db,access,email,change,initialCreator) {
  if (!studioManagers.has(access.role)) return json({message:'Управлять доступом может создатель или администратор.'},403);
  const {action}=change ?? {};
  if (action==='purge') {
    if (access.role!=='creator') return json({message:'Безвозвратно удалить студию может только её создатель.'},403);
    if (!access.archived) return json({message:'Сначала перенеси студию в архив.'},409);
    if (change.confirmName!==access.name) return json({message:'Введи точное название студии.'},400);
    const result=await db.prepare(`DELETE FROM studios
      WHERE id=? AND archived=1 AND COALESCE(creator_email,?)=? AND name=?`)
      .bind(access.id,initialCreator,email,change.confirmName).run();
    return result.meta.changes?null:json({message:'Студия изменилась. Обнови страницу перед повторной попыткой.'},409);
  }
  if (action==='archive' || action==='restore') {
    if (access.role!=='creator') return json({message:'Удалить или восстановить студию может только создатель.'},403);
    await db.prepare('UPDATE studios SET archived = ? WHERE id = ? AND COALESCE(creator_email, ?) = ?').bind(action==='archive'?1:0,access.id,initialCreator,email).run();
    return null;
  }
  if (access.archived) return json({message:'Студия удалена. Сначала восстанови её.'},410);

  const allowed=studioWriteParams(access,email,initialCreator);
  const blocked=()=>json({message:'Права уже изменились. Обнови страницу.'},403);
  if (action==='modules') {
    const {hiddenModules,moduleOrder}=change;
    const validList=value=>value===undefined || Array.isArray(value) && value.length<=80 &&
      value.every(id=>typeof id==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(id));
    if (hiddenModules===undefined && moduleOrder===undefined || !validList(hiddenModules) || !validList(moduleOrder)) {
      return json({message:'Проверь список разделов.'},400);
    }
    const encoded=value=>value===undefined ? null : JSON.stringify([...new Set(value)]);
    const expected=change.expected;
    if (expected && (!Array.isArray(expected.hiddenModules) || !validList(expected.hiddenModules) ||
      !Array.isArray(expected.moduleOrder) || !validList(expected.moduleOrder))) return json({message:'Проверь настройки модулей.'},400);
    const result=await db.prepare(`UPDATE studios SET hidden_modules = COALESCE(?, hidden_modules),
      module_order = COALESCE(?, module_order) WHERE id = ? AND ${studioWriteAllowed}
      AND (? IS NULL OR hidden_modules = ?) AND (? IS NULL OR module_order = ?)`).bind(
        encoded(hiddenModules),encoded(moduleOrder),access.id,...allowed,
        expected && hiddenModules!==undefined ? encoded(expected.hiddenModules) : null,encoded(expected?.hiddenModules),
        expected && moduleOrder!==undefined ? encoded(expected.moduleOrder) : null,encoded(expected?.moduleOrder),
      ).run();
    if (result.meta.changes) return null;
    return expected ? json({message:'Настройки модулей уже изменились. Проверь список и повтори действие.'},409) : blocked();
  }
  if (action==='rename') {
    const name=studioName(change.name);
    if (!name || name.length>80) return json({message:'Укажи название студии до 80 символов.'},400);
    const icon=change.icon;
    if (icon!==undefined && (typeof icon!=='string' || icon.length>24 || icon && !/^[\p{Extended_Pictographic}\p{L}\p{N}]/u.test(icon) ||
      icon && [...new Intl.Segmenter().segment(icon)].length!==1)) return json({message:'Выбери один эмодзи, букву или цифру.'},400);
    const result=await db.prepare(`UPDATE studios SET name = ?, icon = COALESCE(?,icon) WHERE id = ? AND ${studioWriteAllowed}`).bind(name,icon??null,access.id,...allowed).run();
    return result.meta.changes ? null : blocked();
  }

  const target=normalizeStudioEmail(change?.email);
  if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(target) || target.length>254) return json({message:'Укажи email аккаунта.'},400);
  if (target===access.creator || target===email) return json({message:'Роль создателя и собственный доступ защищены.'},403);
  if (action==='revoke') {
    const person=await studioPersonId(access.id,target);
    await db.batch([
      {sql:`UPDATE studio_agents SET audience=(SELECT json_group_array(value) FROM json_each(audience) WHERE value<>?),
        revision=revision+1 WHERE studio_id=? AND EXISTS(SELECT 1 FROM json_each(audience) WHERE value=?) AND ${studioWriteAllowed}`,
        args:[person,access.id,person,...allowed]},
      {sql:`DELETE FROM studio_members WHERE studio_id=? AND email=? AND ${studioWriteAllowed}`,args:[access.id,target,...allowed]}
    ]);
    return null;
  }
  if (action==='grant' && assignableStudioRoles.has(change.role)) {
    const result=await db.prepare(`INSERT INTO studio_members (studio_id, email, role) SELECT ?, ?, ? WHERE ${studioWriteAllowed}
      ON CONFLICT(studio_id,email) DO UPDATE SET role = excluded.role`).bind(access.id,target,change.role,...allowed).run();
    return result.meta.changes ? null : blocked();
  }
  return json({message:'Выбери доступную роль.'},400);
}

function memberChangedStructure(before,after) {
  return [...new Set([...Object.keys(before),...Object.keys(after)])].some(key=>
    !workFields.has(key) && JSON.stringify(before[key])!==JSON.stringify(after[key]));
}
export { changeStudioAccess, createStudio, getStudioAccess, initialStudioId, listStudios,
  memberChangedStructure, normalizeStudioEmail, studioAccessResponse, studioManagers, studioTaskAssignees,
  studioWriteAllowed, studioWriteParams, workspaceModulesAllowed };
