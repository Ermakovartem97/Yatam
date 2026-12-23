import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import nodemailer from 'nodemailer';
import { migrate, workerDatabase } from '../server/vercel-db.mjs';
import { createVercelHandler } from '../server/vercel-handler.mjs';
import { studioLinkHash } from '../ui/core/studio-links.js';

test('studio link fragments distinguish invitations from device transfers',()=>{
  const token='a'.repeat(43);
  assert.deepEqual(studioLinkHash('#invite/'+token),{type:'invite',token});
  assert.deepEqual(studioLinkHash('#device/'+token),{type:'device',token});
  for (const hash of ['',undefined,'#invite/'+token+'/', '#device/'+token.slice(1),'#join/'+token]) {
    assert.equal(studioLinkHash(hash),null);
  }
});

test('email sign-in through Gmail lets a new user create a studio without an invitation',async t=>{
  const client=createClient({url:'file::memory:'});
  t.after(()=>client.close());
  await migrate(client);
  const db=workerDatabase(client);
  const origin='https://studio.example.test';
  const env={STUDIO_URL:origin,TURSO_DATABASE_URL:'file:test.db',TURSO_AUTH_TOKEN:'test',
    GITHUB_CLIENT_ID:'test',GITHUB_CLIENT_SECRET:'test',STUDIO_OWNER_GITHUB_ID:'1',
    GMAIL_SMTP_USER:'fixture@gmail.com',GMAIL_SMTP_APP_PASSWORD:'abcd efgh ijkl mnop'};
  const email='recipient@example.test';
  let code;
  const smtp=t.mock.method(nodemailer,'createTransport',options=>{
    assert.equal(options.host,'smtp.gmail.com');
    assert.equal(options.secure,true);
    assert.deepEqual(options.auth,{user:env.GMAIL_SMTP_USER,pass:'abcdefghijklmnop'});
    return {sendMail:async message=>{
      assert.deepEqual(message.from,{name:'Yatam',address:env.GMAIL_SMTP_USER});
      assert.equal(message.to,email);
      assert.match(message.text,/\b\d{8}\b/);
      code=message.text.match(/\b\d{8}\b/)[0];
      return {accepted:[email]};
    }};
  });
  const handle=createVercelHandler({env,database:async()=>db});
  assert.equal((await (await handle(new Request(origin+'/api/auth/session'))).json()).emailLogin,true);
  const call=(path,body,{method=body?'PUT':'GET',cookie}={})=>handle(new Request(origin+path,{
    method,headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},
    body:body?JSON.stringify(body):undefined,
  }));
  const send=body=>call('/api/auth/email',body,{method:'POST'});
  const response=await send({action:'send',email});
  assert.equal(response.status,200);
  const {challenge}=await response.json();
  assert.match(challenge,/^[A-Za-z0-9_-]{43}$/);
  assert.equal(smtp.mock.callCount(),1);
  const signedIn=await send({action:'verify',challenge,code});
  assert.equal(signedIn.status,200);
  const cookie=signedIn.headers.get('set-cookie').split(';')[0];
  assert.deepEqual((await (await call('/api/studios',undefined,{cookie})).json()).studios,[]);
  const id=randomUUID(), name='Моя первая студия';
  assert.equal((await call('/api/studios',{id,name},{cookie})).status,200);
  const {studios}=await (await call('/api/studios',undefined,{cookie})).json();
  assert.ok(studios.some(studio=>studio.id===id && studio.name===name && studio.role==='creator'));
  assert.equal((await (await call('/api/profile',undefined,{cookie})).json()).github,undefined);
});

test('GitHub users can create isolated studios, accept invitations and customise their imported profiles',async t=>{
  const client=createClient({url:'file::memory:'});
  t.after(()=>client.close());
  await migrate(client);
  await migrate(client);
  const db=workerDatabase(client);
  const origin='https://studio.example.test';
  const alias='https://yatam.example.test';
  const env={STUDIO_URL:origin,TURSO_DATABASE_URL:'file:test.db',TURSO_AUTH_TOKEN:'test',
    GITHUB_CLIENT_ID:'test',GITHUB_CLIENT_SECRET:'test',STUDIO_OWNER_GITHUB_ID:'1',
    RESEND_API_KEY:'test-email-key',YATAM_EMAIL_FROM:'Yatam <login@example.test>',
    STUDIO_ADDITIONAL_ORIGINS:' https://untrusted.example.test/path, '+alias};
  const users={
    owner:{id:1,email:'owner@example.test',name:'Name from GitHub'},
    guest:{id:2,email:'guest@example.test',login:'guest-login'},
    other:{id:3,email:'other@example.test',name:'New user',login:'other-login'},
    unverified:{id:4,email:'guest@example.test',verified:false},
    different:{id:5,email:'guest@example.test'},
    newcomer:{id:6,email:'newcomer@example.test',login:'newcomer'},
    linked:{id:7,email:'mail@example.test',login:'linked-mail'},
  };
  const mail=new Map();
  let repositoryCalls=0, repositoryVisibility='public';
  const sha='a'.repeat(40);
  const network=async (target,init)=>{
    if (target==='https://api.resend.com/emails') {
      assert.equal(init.headers.Authorization,'Bearer test-email-key');
      const {to,text,from,subject}=JSON.parse(init.body);
      if (to[0]==='owner@example.test') {
        assert.match(subject,/sign-in code/);
        assert.match(text,/10 minutes/);
      } else {
        assert.match(subject,/Код входа/);
        assert.match(text,/10 минут/);
      }
      assert.equal(from,env.YATAM_EMAIL_FROM);
      mail.set(to[0],text.match(/\b\d{8}\b/)[0]);
      return Response.json({id:'message'});
    }
    if (target.startsWith('https://api.github.com/repos/')) {
      repositoryCalls++;
      assert.equal(init.headers.Authorization,undefined);
      if (repositoryVisibility==='unavailable') return new Response(null,{status:503});
      if (target.includes('/commits?')) return Response.json([
        {sha,commit:{message:'Initial update\nDetails',author:{name:'Example',date:'2026-01-02T08:00:00Z'}}},
      ]);
      if (target.includes('/pulls?')) return Response.json([
        {number:3,title:'Update',state:'closed',merged_at:'2026-01-02T08:00:00Z',user:{login:'example'}},
      ]);
      const name=target.endsWith('/owner/private')?'private':'repo';
      return Response.json({full_name:'owner/'+name,private:name==='private' || repositoryVisibility==='private',default_branch:'main'});
    }
    if (target.endsWith('/access_token')) {
      const code=init.body.get('code');
      assert.equal(init.body.get('redirect_uri'),(code==='owner-on-alias'?alias:origin)+'/api/auth/callback');
      assert.match(init.body.get('code_verifier'),/^[a-zA-Z0-9_-]{43}$/);
      return Response.json({access_token:code==='owner-on-alias'?'owner':code});
    }
    if (target.includes('/users/')) {
      const identity=Object.values(users).find(user=>target.endsWith('/'+user.login));
      return identity ? Response.json({type:'User',id:identity.id,login:identity.login}) : new Response(null,{status:404});
    }
    const identity=users[init.headers.Authorization.slice(7)];
    return Response.json(target.endsWith('/emails') ?
      [{email:identity.email,primary:true,verified:identity.verified!==false}] : {id:identity.id,name:identity.name,login:identity.login});
  };
  const handle=createVercelHandler({env,database:async()=>db,network});
  const call=(path,{cookie,body,headers,host=origin,method=body?'PUT':'GET'}={})=>handle(new Request(host+path,{
    method,headers:{
      ...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers,
    },body:body?JSON.stringify(body):undefined,
  }));
  async function login(name,badState=false,host=origin) {
    const login=await call('/api/auth/login?studio=main',{host});
    assert.equal(login.status,303);
    const url=new URL(login.headers.get('location'));
    assert.equal(url.origin,'https://github.com');
    assert.equal(url.searchParams.get('redirect_uri'),host+'/api/auth/callback');
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    const flow=login.headers.getSetCookie()[0].split(';')[0];
    return call('/api/auth/callback?code='+name+'&state='+(badState?'false':url.searchParams.get('state')),{cookie:flow,host});
  }
  const session=res=>res.headers.getSetCookie().find(value=>value.startsWith('__Host-studio-session='))?.split(';')[0];
  assert.equal((await call('/api/studios',{headers:{'oai-authenticated-user-id':'fake','oai-authenticated-user-email':'owner@example.test'}})).status,401);
  assert.equal((await login('owner',true)).headers.get('location'),'/?login=invalid');
  const other=session(await login('other'));
  assert.ok(other);
  assert.deepEqual((await (await call('/api/studios',{cookie:other})).json()).studios,[]);
  assert.equal((await call('/api/workspace?studio=main',{cookie:other})).status,403);
  const ownId='329c0123-4988-43b4-888c-09cda82583a9';
  assert.equal((await call('/api/studios',{cookie:other,body:{name:'Own studio',id:ownId}})).status,200);
  assert.equal((await (await call('/api/access?studio='+ownId,{cookie:other})).json()).role,'creator');
  const ownerLogin=await login('owner'), owner=session(ownerLogin);
  const aliasedOwner=session(await login('owner-on-alias',false,alias));
  assert.ok(aliasedOwner);
  assert.equal((await (await call('/api/access?studio=main',{cookie:aliasedOwner,host:alias})).json()).role,'creator');
  assert.equal((await (await call('/api/auth/session',{host:'https://untrusted.example.test'})).json()).ready,false);
  assert.equal((await call('/api/auth/login',{host:'https://studio.example.test.evil.test'})).status,503);
  assert.equal(ownerLogin.headers.get('location'),'/?studio=main');
  assert.match(ownerLogin.headers.getSetCookie()[1],/Secure; HttpOnly; SameSite=Lax/);
  assert.equal((await (await call('/api/access?studio=main',{cookie:owner})).json()).role,'creator');
  const profile=(await (await call('/api/profile',{cookie:owner})).json());
  assert.deepEqual(profile,{revision:0,profile:{name:'Name from GitHub',avatar:'github'},github:{id:'1',name:'Name from GitHub'}});
  const saved={name:'Edited name',avatar:'initials',role:'',bio:'',accent:'violet',startPage:'',reduceMotion:false,searchShortcut:true};
  assert.equal((await call('/api/profile',{cookie:owner,body:{revision:0,profile:saved}})).status,200);
  const after=(await (await call('/api/profile',{cookie:session(await login('owner'))})).json());
  assert.deepEqual(after.profile,saved);
  assert.equal(after.github.name,'Name from GitHub');
  assert.equal((await call('/api/access?studio=main',{cookie:owner,body:{action:'grant',email:'guest@example.test',role:'member'}})).status,200);
  assert.equal((await login('unverified')).headers.get('location'),'/?login=invalid');
  const guest=session(await login('guest'));
  assert.ok(guest);
  assert.equal((await login('different')).headers.get('location'),'/?login=account');
  assert.equal((await (await call('/api/profile',{cookie:guest})).json()).profile.name,'guest-login');
  assert.equal((await call('/api/access?studio=main',{cookie:guest,body:{action:'rename',name:'New name'}})).status,403);
  const data={projects:[{id:'p',name:'Shared project'}],tasks:[],ideas:[],transactions:[],services:[],models:{},demo:false};
  assert.equal((await call('/api/workspace?studio=main',{cookie:guest,body:{data,revision:0,scope:['projects']}})).status,200);
  assert.deepEqual((await (await call('/api/workspace?studio=main',{cookie:owner})).json()).data,data);
  assert.equal((await call('/api/access?studio=main',{cookie:owner,body:{action:'grant',email:'guest@example.test',role:'viewer'}})).status,200);
  assert.equal((await call('/api/workspace?studio=main',{cookie:guest,body:{data,revision:1,scope:['projects']}})).status,403);
  assert.equal((await call('/api/access?studio=main',{cookie:owner,body:{action:'revoke',email:'guest@example.test'}})).status,200);
  assert.equal((await call('/api/workspace?studio=main',{cookie:guest})).status,403);
  assert.equal((await call('/api/studios',{cookie:guest})).status,200);

  const invite=(cookie,action,fields,host=origin)=>call('/api/invitations',{
    method:'POST',cookie,body:{action,...fields},host,headers:{Origin:host},
  });
  assert.equal((await invite(guest,'create',{studio:'main',role:'member'})).status,403);
  assert.equal((await invite(owner,'create',{studio:'main',role:'admin'})).status,400);
  assert.equal((await invite(owner,'create',{studio:'main',role:'member',login:'missing'})).status,404);
  const accountInvite=await invite(owner,'create',{studio:'main',role:'viewer',login:'@other-login'});
  assert.equal(accountInvite.status,201);
  assert.equal((await accountInvite.json()).token,null);
  const {invitations:[pending]}=await (await call('/api/invitations',{cookie:other})).json();
  assert.equal(pending.role,'viewer');
  assert.equal((await invite(guest,'accept',{id:pending.id})).status,404);
  assert.equal((await invite(other,'accept',{id:pending.id})).status,200);
  assert.equal((await (await call('/api/access?studio=main',{cookie:other})).json()).role,'viewer');
  assert.deepEqual((await (await call('/api/invitations',{cookie:other})).json()).invitations,[]);

  const {id:linkId,token}=await (await invite(owner,'create',{studio:'main',role:'member'})).json();
  assert.match(token,/^[a-zA-Z0-9_-]{43}$/);
  const list=await (await call('/api/invitations?studio=main',{cookie:owner})).json();
  assert.equal(list.invitations.length,1);
  assert.equal(list.invitations[0].id,linkId);
  assert.ok(!JSON.stringify(list).includes(token));
  assert.equal((await (await invite(guest,'inspect',{token})).json()).invitation.role,'member');
  const newcomer=session(await login('newcomer'));
  const redeemed=await Promise.all([invite(guest,'accept',{token}),invite(newcomer,'accept',{token})]);
  assert.deepEqual(redeemed.map(response=>response.status).sort(),[200,404]);
  const winner=redeemed[0].status===200?guest:newcomer;
  assert.equal((await invite(winner,'accept',{token})).status,200);
  assert.equal((await (await call('/api/access?studio=main',{cookie:winner})).json()).role,'member');

  const revokedLink=await (await invite(owner,'create',{studio:'main',role:'viewer'})).json();
  const {invitations:[revocable]}=await (await call('/api/invitations?studio=main',{cookie:owner})).json();
  assert.equal((await invite(owner,'revoke',{id:revocable.id})).status,200);
  assert.equal((await invite(guest,'inspect',{token:revokedLink.token})).status,404);
  assert.equal((await invite(undefined,'guest-accept',{token:revokedLink.token,name:'Проверка'})).status,404);

  const guestLink=await (await invite(owner,'create',{studio:'main',role:'viewer'})).json();
  const preview=await (await invite(undefined,'guest-inspect',{token:guestLink.token})).json();
  assert.deepEqual(await (await invite(undefined,'guest-inspect',{token:guestLink.token},alias)).json(),preview);
  assert.deepEqual(Object.keys(preview.invitation).sort(),['name','role']);
  assert.equal(preview.invitation.role,'viewer');
  assert.equal((await invite(undefined,'accept',{token:guestLink.token})).status,401);
  assert.equal((await invite(other,'guest-accept',{token:guestLink.token,name:'Другой'})).status,409);
  assert.equal((await invite(undefined,'guest-accept',{token:guestLink.token,name:' '})).status,400);
  const claims=await Promise.all([
    invite(undefined,'guest-accept',{token:guestLink.token,name:'Марина'},alias),
    invite(undefined,'guest-accept',{token:guestLink.token,name:'Марина'},alias),
  ]);
  assert.deepEqual(claims.map(response=>response.status).sort(),[200,404]);
  const acceptedGuest=claims.find(response=>response.ok);
  const namedGuest=session(acceptedGuest);
  assert.ok(namedGuest);
  assert.match(acceptedGuest.headers.getSetCookie()[0],/Secure; HttpOnly; SameSite=Lax/);
  assert.deepEqual(await acceptedGuest.json(),{studioId:'main'});
  const guestProfile=await (await call('/api/profile',{cookie:namedGuest})).json();
  assert.deepEqual(guestProfile.profile,{name:'Марина',avatar:'initials'});
  assert.equal((await (await call('/api/auth/session',{cookie:namedGuest})).json()).guest,true);
  assert.equal((await call('/api/workspace?studio=main',{cookie:namedGuest})).status,200);
  assert.equal((await call('/api/workspace?studio=main',{cookie:namedGuest,body:{data,revision:1,scope:['projects']}})).status,403);
  assert.equal((await call('/api/workspace?studio='+ownId,{cookie:namedGuest})).status,403);
  assert.equal((await call('/api/studios',{cookie:namedGuest,body:{name:'Forbidden',id:'8f6070d0-ccd7-4627-80f7-72a166340a78'}})).status,403);
  const guestMember=(await (await call('/api/access?studio=main',{cookie:owner})).json()).members.find(member=>member.guest);
  assert.equal(guestMember.name,'Марина');
  assert.equal(guestMember.role,'viewer');
  const device=(cookie,action,fields,headers={Origin:origin},host=origin)=>call('/api/auth/session',{
    method:'POST',cookie,body:{action,...fields},headers,host,
  });
  const createDevice=cookie=>device(cookie,'create-device-link',{studio:'main'});
  const useDevice=(token,cookie)=>device(cookie,'accept-device-link',{token});
  assert.equal((await createDevice(owner)).status,403);
  assert.equal((await device(namedGuest,'create-device-link',{studio:ownId})).status,403);
  assert.equal((await device(namedGuest,'create-device-link',{studio:'main'},{})).status,403);
  const original=await (await createDevice(namedGuest)).json();
  const next=await createDevice(namedGuest);
  assert.equal(next.status,201);
  const {token:deviceToken,expiresAt:deviceExpiry}=await next.json();
  assert.match(deviceToken,/^[A-Za-z0-9_-]{43}$/);
  assert.ok(deviceExpiry>Date.now() && deviceExpiry<=Date.now()+600_000);
  assert.equal((await useDevice(original.token)).status,404);
  assert.equal((await useDevice(deviceToken,other)).status,409);
  assert.equal((await device(undefined,'accept-device-link',{token:deviceToken},{Origin:origin},alias)).status,403);
  const deviceClaims=await Promise.all([
    device(undefined,'accept-device-link',{token:deviceToken},{Origin:alias},alias),
    device(undefined,'accept-device-link',{token:deviceToken},{Origin:alias},alias),
  ]);
  assert.deepEqual(deviceClaims.map(response=>response.status).sort(),[200,404]);
  const deviceClaim=deviceClaims.find(response=>response.ok);
  const addedDevice=session(deviceClaim);
  assert.ok(addedDevice && addedDevice!==namedGuest);
  assert.deepEqual(await deviceClaim.json(),{studioId:'main'});
  assert.deepEqual(await (await call('/api/profile',{cookie:addedDevice,host:alias})).json(),guestProfile);
  assert.equal((await (await call('/api/access?studio=main',{cookie:addedDevice})).json()).role,'viewer');
  assert.equal((await call('/api/workspace?studio=main',{cookie:namedGuest})).status,200);
  const expiredDevice=await (await createDevice(addedDevice)).json();
  await db.prepare('UPDATE studio_guest_device_links SET expires_at=?').bind(Date.now()-1000).run();
  assert.equal((await useDevice(expiredDevice.token)).status,404);
  const signedOutDevice=await (await createDevice(addedDevice)).json();
  assert.equal((await call('/api/auth/logout',{cookie:addedDevice,method:'POST',headers:{Origin:origin}})).status,303);
  assert.equal((await useDevice(signedOutDevice.token)).status,404);
  assert.equal((await invite(undefined,'guest-inspect',{token:guestLink.token})).status,404);
  const expiring=await (await invite(owner,'create',{studio:'main',role:'member'})).json();
  await db.prepare('UPDATE studio_invitations SET expires_at=? WHERE id=?').bind(Date.now()-1000,expiring.id).run();
  assert.equal((await invite(undefined,'guest-accept',{token:expiring.token,name:'Марина'})).status,404);
  const removedDevice=await (await createDevice(namedGuest)).json();
  assert.equal((await call('/api/access?studio=main',{cookie:owner,body:{action:'revoke',email:guestMember.email}})).status,200);
  assert.equal((await useDevice(removedDevice.token)).status,404);
  assert.equal((await call('/api/workspace?studio=main',{cookie:namedGuest})).status,403);

  const emailAuth=(body,headers={Origin:origin})=>call('/api/auth/email',{body,method:'POST',headers});
  assert.equal((await (await call('/api/auth/session')).json()).emailLogin,true);
  assert.equal((await emailAuth({action:'send',email:'mail@example.test'},{})).status,403);
  assert.equal((await emailAuth({action:'send',email:'bad addr@example.test'})).status,400);
  const email='mail@example.test';
  const sent=await emailAuth({action:'send',email:'MAIL@example.test'});
  assert.equal(sent.status,200);
  const {challenge}=await sent.json();
  assert.match(challenge,/^[A-Za-z0-9_-]{43}$/);
  assert.equal((await emailAuth({action:'send',email})).status,429);
  const code=mail.get(email);
  const wrong=(code.startsWith('0')?'1':'0')+code.slice(1);
  assert.equal((await emailAuth({action:'verify',challenge,code:wrong})).status,400);
  const verified=await Promise.all([emailAuth({action:'verify',challenge,code}),emailAuth({action:'verify',challenge,code})]);
  assert.deepEqual(verified.map(response=>response.status).sort(),[200,400]);
  const emailSession=session(verified.find(response=>response.ok));
  assert.ok(emailSession);
  assert.deepEqual((await (await call('/api/studios',{cookie:emailSession})).json()).studios,[]);
  const emailInvite=await (await invite(owner,'create',{studio:'main',role:'member'})).json();
  assert.equal((await invite(emailSession,'accept',{token:emailInvite.token})).status,200);
  assert.equal((await (await call('/api/access?studio=main',{cookie:emailSession})).json()).role,'member');
  assert.equal((await call('/api/profile',{cookie:emailSession,body:{revision:0,profile:saved}})).status,200);
  const linkedSession=session(await login('linked'));
  assert.ok(linkedSession);
  const linkedProfile=await (await call('/api/profile',{cookie:linkedSession})).json();
  assert.deepEqual(linkedProfile.profile,saved);
  assert.equal(linkedProfile.github.id,'7');

  const ownerMail=await (await emailAuth({action:'send',email:'owner@example.test'},{Origin:origin,'X-Yatam-Language':'en'})).json();
  const ownerEmailSession=session(await emailAuth({action:'verify',challenge:ownerMail.challenge,code:mail.get('owner@example.test')}));
  assert.equal((await (await call('/api/access?studio=main',{cookie:ownerEmailSession})).json()).role,'creator');
  const locked=await (await emailAuth({action:'send',email:'locked@example.test'})).json();
  const validLockedCode=mail.get('locked@example.test');
  const invalidLockedCode=(validLockedCode.startsWith('0')?'1':'0')+validLockedCode.slice(1);
  for (let attempt=0;attempt<5;attempt++) {
    assert.equal((await emailAuth({action:'verify',challenge:locked.challenge,code:invalidLockedCode})).status,400);
  }
  assert.equal((await emailAuth({action:'verify',challenge:locked.challenge,code:validLockedCode})).status,400);

  const github='/api/project-github?studio=main&project=p';
  const validate=(cookie,repository)=>call(github,{cookie,method:'POST',body:{repository},headers:{Origin:origin}});
  assert.equal((await call(github)).status,401);
  assert.equal((await call(github,{cookie:owner})).status,404);
  assert.equal((await validate(other,'owner/repo')).status,403);
  assert.equal((await validate(owner,'https://example.test/owner/repo')).status,400);
  assert.equal((await validate(owner,'owner/private')).status,404);
  assert.deepEqual(await (await validate(owner,'https://github.com/owner/repo.git')).json(),{repository:'owner/repo',branch:'main'});
  const linked={...data,projects:[{...data.projects[0],githubRepository:'owner/repo'}]};
  assert.equal((await call('/api/workspace?studio=main',{cookie:owner,body:{data:linked,revision:1,scope:['projects']}})).status,200);
  const result=await call(github,{cookie:other});
  assert.equal(result.status,200);
  const activity=await result.json();
  assert.equal(activity.commits[0].sha,sha);
  assert.equal(activity.commits[0].message,'Initial update');
  assert.equal(activity.pulls[0].status,'merged');
  const calls=repositoryCalls;
  assert.deepEqual(await (await call(github+'&refresh=1',{cookie:owner})).json(),activity);
  assert.equal(repositoryCalls,calls);
  assert.equal((await call(github.replace('project=p','project=unknown'),{cookie:owner})).status,404);
  await db.prepare('UPDATE studio_github_cache SET updated_at=?').bind(Date.now()-6*60*1000).run();
  repositoryVisibility='unavailable';
  assert.equal((await (await call(github,{cookie:owner})).json()).stale,true);
  repositoryVisibility='private';
  assert.equal((await call(github,{cookie:owner})).status,404);
  repositoryVisibility='unavailable';
  assert.equal((await call(github,{cookie:owner})).status,503);
  assert.equal((await call('/api/workspace?studio=main',{cookie:owner,body:{data,revision:2,scope:['projects']}})).status,200);
  assert.equal((await call(github,{cookie:owner})).status,404);

  const logout=(site,mode='navigate')=>call('/api/auth/logout',{cookie:owner,method:'POST',
    headers:{Origin:'null','Sec-Fetch-Site':site,'Sec-Fetch-Mode':mode}});
  assert.equal((await logout('cross-site')).status,403);
  assert.equal((await logout('same-origin','no-cors')).status,403);
  assert.equal((await call('/api/studios',{cookie:owner})).status,200);
  assert.equal((await logout('same-origin')).status,303);
  assert.equal((await call('/api/studios',{cookie:owner})).status,401);
});
