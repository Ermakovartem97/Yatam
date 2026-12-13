import { json } from './http.mjs';
import { providers, validKey, modelCatalog } from './providers.mjs';

const encode=bytes=>btoa(String.fromCharCode(...bytes));
const decode=str=>Uint8Array.from(atob(str),ch=>ch.charCodeAt(0));
const utf8=new TextEncoder();

async function vault(secret) {
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) return null;
  const bytes=Uint8Array.from(secret.match(/../g),pair=>parseInt(pair,16));
  return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']);
}

function params(userId,provider,revision,iv) {
  return {name:'AES-GCM',iv,additionalData:utf8.encode(JSON.stringify(['yatam-v1',userId,provider,revision]))};
}

async function seal(master,userId,provider,revision,key) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt(params(userId,provider,revision,iv),master,utf8.encode(key));
  return encode(iv)+'.'+encode(new Uint8Array(cipher));
}

async function decrypt(master,{user_id,provider,revision,sealed}) {
  if (!master) return null;
  try {
    const [iv,cipher]=sealed.split('.');
    const plain=await crypto.subtle.decrypt(params(user_id,provider,revision,decode(iv)),master,decode(cipher));
    return new TextDecoder().decode(plain);
  } catch { return null; }
}

async function rewrap(db,master,previous,row) {
  const key=await decrypt(previous,row);
  if (!key) return null;
  const {user_id,provider,revision,sealed}=row;
  const result=await db.prepare(`UPDATE personal_connections SET sealed=?
    WHERE user_id=? AND provider=? AND revision=? AND sealed=?`)
    .bind(await seal(master,user_id,provider,revision,key),user_id,provider,revision,sealed).run();
  return result.meta.changes?key:null;
}

export async function savedKey(env,userId,provider,revision) {
  const master=await vault(env.AI_VAULT_KEY);
  if (!master || typeof revision!=='string') return null;
  const row=await env.DB.prepare('SELECT * FROM personal_connections WHERE user_id=? AND provider=? AND revision=?')
    .bind(userId,provider,revision).first();
  if (!row) return null;
  return await decrypt(master,row) ?? rewrap(env.DB,master,await vault(env.AI_VAULT_PREVIOUS_KEY),row);
}

export async function rotateVault(env) {
  const master=await vault(env.AI_VAULT_KEY),previous=await vault(env.AI_VAULT_PREVIOUS_KEY);
  if (!master || !previous || env.AI_VAULT_KEY.toLowerCase()===env.AI_VAULT_PREVIOUS_KEY.toLowerCase())
    throw Error('Нужны два разных ключа хранилища.');
  const result={current:0,migrated:0,failed:0};
  let cursor=0;
  while (true) {
    const {results}=await env.DB.prepare('SELECT rowid AS cursor,* FROM personal_connections WHERE rowid>? ORDER BY rowid LIMIT 100').bind(cursor).all();
    if (!results.length) return result;
    for (const row of results) {
      cursor=row.cursor;
      if (await decrypt(master,row)) result.current++;
      else if (await rewrap(env.DB,master,previous,row)) result.migrated++;
      else result.failed++;
    }
  }
}

export async function personalConnections(request,env,userId) {
  const db=env.DB;
  const master=await vault(env.AI_VAULT_KEY);
  if (request.method==='GET') {
    const {results}=await db.prepare(`SELECT provider,revision,catalog,updated_at AS updatedAt
      FROM personal_connections WHERE user_id=? ORDER BY provider`).bind(userId).all();
    return json({ready:Boolean(master),providers:[...providers.keys()],saved:results.map(({catalog,...row})=>({...row,...JSON.parse(catalog)}))});
  }
  const input=await request.json().catch(()=>null);
  const {provider,revision,action}=input ?? {};
  if (!providers.has(provider) || !['save','refresh','remove'].includes(action) ||
      !(revision===null || typeof revision==='string' && /^[a-f0-9-]{36}$/.test(revision))) {
    return json({message:'Проверь данные подключения.'},400);
  }
  const stale=()=>json({message:'Подключение изменилось. Открой раздел заново.'},409);
  if (action==='remove') {
    const result=await db.prepare('DELETE FROM personal_connections WHERE user_id=? AND provider=? AND revision=?')
      .bind(userId,provider,revision).run();
    return result.meta.changes?json({removed:true}):stale();
  }
  if (!master) return json({message:'Хранилище ключей не настроено на сервере.'},503);
  const key=action==='save'?input.key:await savedKey(env,userId,provider,revision);
  if (!validKey(key)) return json({message:'Проверь API-ключ или подключи провайдера заново.'},400);
  const catalog=await modelCatalog(env.network,provider,key);
  if (catalog.error) return json({message:catalog.error},422);
  if (catalog.suggested && action==='save' && input.acceptSuggested!==true) return json({confirmSuggested:true});
  const next=crypto.randomUUID();
  const sealed=await seal(master,userId,provider,next,key);
  const fields=[next,sealed,JSON.stringify(catalog),Date.now(),userId,provider];
  const result=revision ? await db.prepare(`UPDATE personal_connections SET revision=?,sealed=?,catalog=?,updated_at=?
    WHERE user_id=? AND provider=? AND revision=?`).bind(...fields,revision).run() :
    await db.prepare(`INSERT OR IGNORE INTO personal_connections(revision,sealed,catalog,updated_at,user_id,provider)
      VALUES (?,?,?,?,?,?)`).bind(...fields).run();
  return result.meta.changes?json({saved:true}):stale();
}
