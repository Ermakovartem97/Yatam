import { json } from './http.mjs';
import { studioTaskAssignees,studioWriteAllowed,studioWriteParams,workspaceModulesAllowed } from './studio-access.mjs';

const validId=id=>typeof id==='string' && /^[a-f0-9-]{36}$/.test(id);
const valid=d=>typeof d?.title==='string' && d.title.trim() && d.title.length<=160 &&
  typeof d.body==='string' && d.body.length<=100000 && typeof d.folder==='string' &&
  d.folder.length<=160 && (!d.folder || d.folder.split('/').every(part=>part.trim()===part && part.length));
const missing=()=>json({message:'Документ недоступен.'},404);
const conflict=()=>json({message:'Документ изменился. Твой текст остался в редакторе. Сохрани копию или открой последнюю версию.'},409);
const invalid=()=>json({message:'Проверь название, путь папки и текст документа.'},400);

export function validDocumentArchive(rows) {
  const versions=new Map();
  return Array.isArray(rows) && rows.every(d=>{
    if (!valid(d) || !validId(d.id) || d.owner!=null || typeof d.author!=='string' || !d.author ||
        !Number.isSafeInteger(d.created) || Math.abs(d.created)>8640000000000000 ||
        d.version!==(versions.get(d.id) ?? 0)+1) return false;
    versions.set(d.id,d.version);
    return true;
  });
}

// Visibility belongs to the entire version chain. Publishing creates a fresh chain.
export async function documents(request,url,db,access,email,userId,creator) {
  if (access.hiddenModules.includes('documents')) return json({message:'Модуль документов выключен.'},403);
  const scope='studio_id=? AND (owner IS NULL OR owner=?)';
  const params=[access.id,userId];
  const columns='id,version,owner IS NOT NULL AS personal,title,folder,author,created';
  const read=(id,version)=>db.prepare(`SELECT ${columns},body FROM studio_documents WHERE ${scope}
    AND id=? AND (? IS NULL OR version=?) ORDER BY version DESC LIMIT 1`).bind(...params,id,version,version).first();
  if (request.method==='GET') {
    const id=url.searchParams.get('id');
    if (id===null) {
      const q=url.searchParams.get('q')?.trim().toLowerCase() ?? '';
      const {results}=await db.prepare(`SELECT ${columns}${q?',body':''} FROM studio_documents d WHERE ${scope}
        AND version=(SELECT max(version) FROM studio_documents v WHERE v.studio_id=d.studio_id AND v.id=d.id)
        ORDER BY created DESC`).bind(...params).all();
      return json({documents:q?results.filter(d=>[d.title,d.body,d.folder].some(text=>text.toLowerCase().includes(q)))
        .map(({body,...summary})=>summary):results});
    }
    if (!validId(id)) return missing();
    const version=url.searchParams.has('version')?Number(url.searchParams.get('version')):null;
    if (version!==null && !Number.isSafeInteger(version)) return missing();
    const document=await read(id,version);
    if (!document) return missing();
    const {results:history}=await db.prepare(`SELECT version,author,created FROM studio_documents
      WHERE ${scope} AND id=? ORDER BY version DESC`).bind(...params,id).all();
    return json({document,history});
  }
  const input=await request.json().catch(()=>null);
  if (!input || !Number.isSafeInteger(input.version) || input.version<0) return invalid();
  const next=input.version+1;
  const uuidV4=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  if (input.clientId!==undefined && (next!==1 || typeof input.clientId!=='string' || !uuidV4.test(input.clientId))) return invalid();
  const id=next===1?(input.clientId ?? crypto.randomUUID()):input.id;
  if (!validId(id)) return missing();
  const current=next===1?null:await read(id,null);
  if (next>1 && !current) return missing();
  if (current && current.version!==input.version) return conflict();
  if (current && input.personal!==undefined || !current && typeof input.personal!=='boolean') return invalid();
  const personal=current?current.personal:input.personal;
  let doc=input;
  if (input.restore!==undefined) {
    if (!current || !Number.isSafeInteger(input.restore)) return invalid();
    doc=await read(id,input.restore);
    if (!doc) return missing();
  }
  if (!valid(doc)) return invalid();
  const author=(await studioTaskAssignees(db,access,email,userId)).find(person=>person.self);
  if (!author) return json({message:'Не удалось определить автора.'},403);
  const result=await db.prepare(`INSERT OR IGNORE INTO studio_documents
    (studio_id,id,version,owner,title,folder,body,author,created)
    SELECT ?,?,?,?,?,?,?,?,? WHERE ${studioWriteAllowed} AND ${workspaceModulesAllowed}
    AND COALESCE((SELECT max(version) FROM studio_documents WHERE studio_id=? AND id=?),0)=?`)
    .bind(access.id,id,next,personal?userId:null,doc.title.trim(),doc.folder,doc.body,author.name,Date.now(),
      ...studioWriteParams(access,email,creator),access.id,0,'["documents"]',access.id,id,input.version).run();
  if (result.meta.changes) return json({id,version:next});
  // A retry must never overwrite a later version or expose a private document.
  if (input.clientId) {
    const saved=await read(id,null);
    if (saved?.version===1 && Boolean(saved.personal)===personal && saved.author===author.name &&
        saved.title===doc.title.trim() && saved.folder===doc.folder && saved.body===doc.body)
      return json({id,version:1});
  }
  return conflict();
}
