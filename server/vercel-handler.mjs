import { connectClient } from './connect.mjs';
import { dailyReports } from './daily.mjs';
import worker from './workspace.mjs';
import { getDatabase } from './vercel-db.mjs';
import { activeSession, authRoute, issueSession, sessionGitHubProfile } from './vercel-auth.mjs';
import { emailAuthRoute, emailLoginEnabled } from './vercel-email-auth.mjs';
import { invitationRoute } from './vercel-invitations.mjs';
import { projectGitHubRoute } from './project-github.mjs';
import { guestDeviceRoute } from './vercel-guest-devices.mjs';

const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});

export function createVercelHandler({env=process.env,database=getDatabase,network=fetch}={}) {
  const primary=env.STUDIO_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://'+env.VERCEL_PROJECT_PRODUCTION_URL : '');
  const origins=new Set([primary,...(env.STUDIO_ADDITIONAL_ORIGINS ?? '').split(',').map(value=>value.trim())
    .filter(value=>value.startsWith('https://') && URL.canParse(value) && new URL(value).origin===value)]);
  const configured=Boolean(primary && env.TURSO_DATABASE_URL && env.TURSO_AUTH_TOKEN &&
    env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && /^[1-9][0-9]*$/.test(env.STUDIO_OWNER_GITHUB_ID ?? ''));
  return async request=>{
    const url=new URL(request.url);
    const origin=url.origin;
    const sessionInfo=url.pathname==='/api/auth/session' && request.method==='GET';
    const ready=configured && origins.has(origin);
    try {
      if (sessionInfo && !ready) return json({provider:'github',ready:false});
      if (!ready) return json({message:'Развёртывание студии ещё настраивается.'},503);
      if (url.pathname==='/api/health' && request.method==='GET' &&
          (request.headers.has('Authorization') || request.headers.get('User-Agent')==='vercel-cron/1.0')) {
        if (!env.CRON_SECRET && !request.headers.has('Authorization')) return json({scheduled:false});
        if (!env.CRON_SECRET || request.headers.get('Authorization')!=='Bearer '+env.CRON_SECRET) {
          return json({message:'Нет доступа к расписанию.'},401);
        }
        return await dailyReports(await database(env),env,network);
      }
      if (url.pathname==='/api/auth/email') return await emailAuthRoute(request,origin,env,database,network,issueSession);
      const auth=await authRoute(request,url,origin,env,database,network);
      if (auth) return auth;
      const db=await database(env);
      if (url.pathname==='/api/workspace' && url.searchParams.get('view')==='connect-client') {
        return await connectClient(request,db);
      }
      const session=await activeSession(db,request);
      const guest=Boolean(session?.user_id.startsWith('guest:'));
      if (sessionInfo) return json({provider:'github',ready:true,emailLogin:emailLoginEnabled(env),authenticated:Boolean(session),guest});
      if (url.pathname==='/api/auth/session' && request.method==='POST') return await guestDeviceRoute(request,origin,db,session);
      if (url.pathname==='/api/invitations') return await invitationRoute(request,url,db,session,network);
      if (!session) return json({message:'Войди в Yatam.',code:'sign_in_required'},401);
      if (guest && url.pathname==='/api/studios' && request.method==='PUT') {
        return json({message:'Гостевой доступ позволяет подключаться к студиям по приглашению.'},403);
      }
      if (url.pathname==='/api/project-github') return await projectGitHubRoute(request,url,db,session.email,network,'',env);
      const headers=new Headers(request.headers);
      headers.set('oai-authenticated-user-id',session.user_id);
      headers.set('oai-authenticated-user-email',session.email);
      const github=url.pathname==='/api/profile' && !url.searchParams.has('view') && request.method==='GET'
        ? await sessionGitHubProfile(db,session,network) : undefined;
      return worker.fetch(new Request(request,{headers}),{DB:db,network,AI_VAULT_KEY:env.AI_VAULT_KEY, AI_VAULT_PREVIOUS_KEY:env.AI_VAULT_PREVIOUS_KEY,cronReady:Boolean(env.CRON_SECRET),AI_CONNECTIONS:env.AI_CONNECTIONS, OPENROUTER_STUDIOS:env.OPENROUTER_STUDIOS,STUDIO_EMPTY_START:true,STUDIO_GITHUB_PROFILE:github});
    } catch (error) {
      // Avoid recording OAuth codes, cookies or provider connection strings.
      console.error('Studio request failed:',error.name);
      return sessionInfo ? json({provider:'github',ready:true,unavailable:true},503) :
        json({message:'Студия временно недоступна.'},503);
    }
  };
}
