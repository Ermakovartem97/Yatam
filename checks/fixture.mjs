import { createClient } from '@libsql/client';
import { issueSession } from '../server/vercel-auth.mjs';
import { migrate, workerDatabase } from '../server/vercel-db.mjs';
import { createVercelHandler } from '../server/vercel-handler.mjs';

export const origin='https://yatam.example.test';
export const env={STUDIO_URL:origin,TURSO_DATABASE_URL:'file:test.db',TURSO_AUTH_TOKEN:'test',
  GITHUB_CLIENT_ID:'test',GITHUB_CLIENT_SECRET:'test',STUDIO_OWNER_GITHUB_ID:'1'};
export const empty=()=>({projects:[],ideas:[],tasks:[],transactions:[],services:[],models:{},demo:false});
export const project={id:'project',name:'Сайт',stage:'development'};
export const task={id:'task',title:'Проверить форму',project:'project',stage:'todo',number:1,owner:'Марина'};
export const idea={id:'idea',title:'Форма заявки',description:'Собрать обратную связь',stage:'new'};

export async function setup(t,{members=[],localFile,...options}={}) {
  const client=createClient({url:localFile?'file:'+localFile:'file::memory:'});
  t.after(()=>client.close());
  await migrate(client);
  const db=workerDatabase(client);
  const handle=createVercelHandler({env,database:async()=>db,...options});
  const identities={};
  for (const role of ['owner','admin','member','viewer','stranger',...members]) {
    const email=role+'@example.test', id='email:'+role;
    await db.prepare('INSERT INTO studio_auth_accounts (email,user_id) VALUES (?,?)').bind(email,id).run();
    identities[role]=(await issueSession(db,new Request(origin),email,id)).split(';')[0];
  }
  await db.prepare("UPDATE studios SET creator_email='owner@example.test' WHERE id='main'").run();
  for (const role of ['admin','member','viewer',...members]) {
    await db.prepare("INSERT INTO studio_members (studio_id,email,role) VALUES ('main',?,?)").bind(role+'@example.test',members.includes(role)?'member':role).run();
  }
  const call=(path,who='owner',body,method=body?'PUT':'GET',headers={})=>handle(new Request(origin+path,{
    method,
    headers:{Origin:origin,...(identities[who]?{Cookie:identities[who]}:{}),
      ...(body?{'Content-Type':'application/json'}:{}),...headers},
    body:body instanceof Uint8Array?body:body?JSON.stringify(body):undefined,
  }));
  const workspace=(who='owner',studio='main',suffix='')=>call('/api/workspace?studio='+studio+suffix,who);
  const write=(data,revision=0,scope=['projects'],who='owner',studio='main')=>
    call('/api/workspace?studio='+studio,who,{data,revision,scope});
  const access=(body,who='owner',studio='main')=>call('/api/access?studio='+studio,who,body);
  return {db,call,workspace,write,access,reconnect:()=>client.reconnect()};
}
