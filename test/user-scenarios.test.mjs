import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { issueSession } from '../server/vercel-auth.mjs';
import { setup, origin, env, empty, project, task, idea } from '../checks/fixture.mjs';
import localWorker from '../dist/server/index.js';

const savedProfile={name:'Марина',role:'Дизайнер',bio:'',accent:'violet',startPage:'tasks',
  reduceMotion:true,searchShortcut:true,theme:'terminal'};

const scenarios=[
  ['01. Открыть локальную Студию и загрузить интерфейс',async()=>{
    for (const path of ['/','/app.js','/app.css','/core/navigation.js']) {
      const request=new Request(origin+path,{headers:{'oai-authenticated-user-id':'local'}});
      const response=await localWorker.fetch(request,{});
      assert.equal(response.status,200,path);
      assert.ok((await response.text()).length>100,path);
    }
  }],
  ['02. Создать рабочую студию и увидеть себя её создателем',async({call,workspace,access})=>{
    const id=randomUUID();
    assert.equal((await call('/api/studios','owner',{id,name:'Новая студия'})).status,200);
    const {studios}=await (await call('/api/studios')).json();
    assert.ok(studios.some(studio=>studio.id===id && studio.role==='creator'));
    assert.equal((await (await access(undefined,'owner',id)).json()).role,'creator');
    assert.deepEqual(await (await workspace('owner',id)).json(),{revision:0,data:null});
  }],
  ['03. Переключаться между студиями с отдельными проектами',async({call,workspace,write})=>{
    const id=randomUUID();
    assert.equal((await call('/api/studios','owner',{id,name:'Вторая'})).status,200);
    assert.equal((await write({...empty(),projects:[project]})).status,200);
    assert.equal((await write({...empty(),projects:[{...project,name:'Другой сайт'}]},0,['projects'],'owner',id)).status,200);
    assert.equal((await (await workspace()).json()).data.projects[0].name,'Сайт');
    assert.equal((await (await workspace('owner',id)).json()).data.projects[0].name,'Другой сайт');
  }],
  ['04. Участник видит доступную студию, посторонний её не открывает',async({call,workspace})=>{
    const {studios}=await (await call('/api/studios','member')).json();
    assert.deepEqual(studios.map(studio=>studio.role),['member']);
    assert.equal((await workspace('stranger')).status,403);
    assert.equal((await workspace('anonymous')).status,401);
  }],
  ['05. Администратор переименовывает студию, участник не может',async({access})=>{
    assert.equal((await access({action:'rename',name:'Новое имя'},'member')).status,403);
    assert.equal((await access({action:'rename',name:'Команда дизайна'},'admin')).status,200);
    assert.equal((await (await access(undefined,'member')).json()).name,'Команда дизайна');
  }],
  ['06. Создатель архивирует и восстанавливает студию с её данными',async({access,workspace,write,call})=>{
    assert.equal((await write({...empty(),projects:[project]})).status,200);
    assert.equal((await access({action:'archive'},'admin')).status,403);
    assert.equal((await access({action:'archive'})).status,200);
    assert.equal((await workspace()).status,410);
    assert.deepEqual((await (await call('/api/studios','viewer')).json()).studios,[]);
    assert.equal((await access({action:'restore'})).status,200);
    assert.deepEqual((await (await workspace()).json()).data.projects,[project]);
  }],
  ['07. Добавить задачу в проект с исполнителем и номером',async({write,workspace})=>{
    const data={...empty(),projects:[project],tasks:[task],nextTaskNumber:2};
    assert.equal((await write(data,0,['projects','tasks'],'member')).status,200);
    assert.deepEqual((await (await workspace('member')).json()).data.tasks,[task]);
  }],
  ['08. Переместить задачу в другую колонку и сохранить порядок',async({write,workspace})=>{
    const data={...empty(),projects:[project],tasks:[task,{...task,id:'second',number:2}]};
    assert.equal((await write(data,0,['projects','tasks'])).status,200);
    const moved=[{...data.tasks[1],stage:'doing'},task];
    assert.equal((await write({...data,tasks:moved},1,['tasks'],'member')).status,200);
    assert.deepEqual((await (await workspace()).json()).data.tasks,moved);
  }],
  ['09. Сохранить только первую из двух одновременных правок',async({write,workspace})=>{
    const data={...empty(),projects:[project]};
    assert.equal((await write(data)).status,200);
    const updates=['Первая вкладка','Вторая вкладка'].map(name=>write({...data,projects:[{...project,name}]},1));
    const result=await Promise.all(updates);
    assert.deepEqual(result.map(response=>response.status).sort(),[200,409]);
    assert.equal((await result.find(response=>response.status===409).json()).code,'workspace_conflict');
    const saved=await (await workspace()).json();
    assert.equal(saved.revision,2);
    assert.equal(saved.data.projects[0].name,result[0].ok?'Первая вкладка':'Вторая вкладка');
  }],
  ['10. Сохранить идею с полями и перевести её в проработку',async({write,workspace})=>{
    const customFields=[{id:'audience',name:'Аудитория',value:'Команды до пяти человек'}];
    const data={...empty(),ideas:[{...idea,customFields}]};
    assert.equal((await write(data,0,['ideas'])).status,200);
    const updated={...data.ideas[0],stage:'testing'};
    assert.equal((await write({...data,ideas:[updated]},1,['ideas'],'member')).status,200);
    assert.deepEqual((await (await workspace()).json()).data.ideas,[updated]);
  }],
  ['11. Создать проект из идеи и сохранить связь с ней',async({write,workspace})=>{
    const data={...empty(),ideas:[idea]};
    assert.equal((await write(data,0,['ideas'])).status,200);
    const linked={...project,name:idea.title,description:idea.description};
    const link={rule:'idea-project',from:{module:'ideas',id:idea.id},to:{module:'projects',id:linked.id}};
    assert.equal((await write({...data,projects:[linked],recordLinks:[link]},1,['ideas','projects'],'member')).status,200);
    const {data:result}=await (await workspace()).json();
    assert.deepEqual(result.projects,[linked]);
    assert.deepEqual(result.recordLinks,[link]);
  }],
  ['12. Записать сервисы проекта и связи между ними',async({write,workspace})=>{
    const services=[{id:'frontend',project:'project',name:'Vercel',role:'front',parent:''},
      {id:'model',parent:'frontend',project:'project',name:'OpenRouter',role:'ai'}];
    assert.equal((await write({...empty(),projects:[project],services})).status,200);
    assert.deepEqual((await (await workspace()).json()).data.services,services);
  }],
  ['13. Записать доход и расход по проекту',async({write,workspace})=>{
    const transactions=[{id:'income',project:'project',type:'revenue',amount:12000,date:'2026-12-10'},
      {id:'expense',project:'project',type:'expense',amount:4000,date:'2026-12-10'}];
    assert.equal((await write({...empty(),projects:[project],transactions},0,['projects','finance'],'member')).status,200);
    assert.deepEqual((await (await workspace()).json()).data.transactions,transactions);
  }],
  ['14. Сохранить финансовую модель отдельно для каждого проекта',async({write,workspace})=>{
    const base={traffic:1000,growth:10,conversion:2,price:1500,fee:3,unit:100,fixed:10000,start:'2026-12'};
    const models={project:{base},other:{base:{...base,price:2000,conversion:0.5}}};
    const data={...empty(),projects:[project,{id:'other',name:'Магазин'}],models};
    assert.equal((await write(data,0,['projects','finance'])).status,200);
    assert.deepEqual((await (await workspace()).json()).data.models,models);
  }],
  ['15. Выключить модуль задач и продолжить работу с проектами',async({access,write})=>{
    const data={...empty(),projects:[project],tasks:[task]};
    assert.equal((await write(data,0,['projects','tasks'])).status,200);
    assert.equal((await access({action:'modules',hiddenModules:['tasks']},'admin')).status,200);
    const refused=await write({...data,tasks:[]},1,['projects'],'member');
    assert.equal(refused.status,409);
    assert.equal((await refused.json()).code,'module_disabled');
    const updated={...data,projects:[{...project,name:'Обновление'}]};
    assert.equal((await write(updated,1,['projects'],'member')).status,200);
  }],
  ['16. Включить модуль обратно и найти сохранённые задачи',async({access,write,workspace})=>{
    assert.equal((await write({...empty(),tasks:[task]},0,['tasks'])).status,200);
    assert.equal((await access({action:'modules',hiddenModules:['tasks']})).status,200);
    assert.equal((await access({action:'modules',hiddenModules:[]})).status,200);
    const {hiddenModules}=await (await access(undefined,'member')).json();
    assert.deepEqual(hiddenModules,[]);
    assert.deepEqual((await (await workspace('member')).json()).data.tasks,[task]);
  }],
  ['Первый проект сохраняется в пустой студии с выключенным модулем задач',async({access,write,workspace})=>{
    assert.equal((await access({action:'modules',hiddenModules:['tasks']},'admin')).status,200);
    const data={...empty(),projects:[project],nextTaskNumber:1};
    assert.equal((await write(data,0,['projects'],'member')).status,200);
    assert.deepEqual((await (await workspace('member')).json()).data,data);
  }],
  ['17. Изменить порядок модулей и защититься от устаревшей настройки',async({access})=>{
    assert.equal((await access({action:'modules',moduleOrder:['tasks','ideas','projects']})).status,200);
    const stale=await access({action:'modules',moduleOrder:['projects','tasks'],expected:{hiddenModules:[],moduleOrder:[]}},'admin');
    assert.equal(stale.status,409);
    assert.match((await stale.json()).message,/Настройки модулей уже изменились/);
    assert.deepEqual((await (await access(undefined,'viewer')).json()).moduleOrder,['tasks','ideas','projects']);
  }],
  ['18. Дать доступ на просмотр и отозвать его',async({access,write,workspace})=>{
    assert.equal((await access({action:'grant',email:'stranger@example.test',role:'viewer'})).status,200);
    assert.equal((await workspace('stranger')).status,200);
    assert.equal((await write(empty(),0,['projects'],'stranger')).status,403);
    assert.equal((await access({action:'revoke',email:'stranger@example.test'})).status,200);
    assert.equal((await workspace('stranger')).status,403);
  }],
  ['19. Сохранить личные настройки независимо от выбранной студии',async({call,workspace})=>{
    const item={id:'inbox',width:6,height:360};
    const profile={...savedProfile,overviewLayout:[item],hiddenOverview:['ideas']};
    for (const overviewLayout of [[item,item],[{...item,id:'unknown'}],[{...item,width:-1}],[{...item,height:'auto'}]]) {
      assert.equal((await call('/api/profile','member',{profile:{...profile,overviewLayout},revision:0})).status,400);
    }
    const save=await call('/api/profile','member',{profile,revision:0});
    assert.equal(save.status,200);
    assert.deepEqual((await (await call('/api/profile?studio=main','member')).json()).profile,profile);
    assert.equal((await (await call('/api/profile','viewer')).json()).profile,null);
    assert.deepEqual(await (await workspace('member')).json(),{revision:0,data:null});
  }],
  ['20. Проверить доступность студии и получить только новые данные',async({call,write,workspace})=>{
    assert.deepEqual(await (await call('/api/health?studio=main','member')).json(),{status:'ok'});
    assert.equal((await write({...empty(),projects:[project]})).status,200);
    assert.deepEqual(await (await workspace('member','main','&since=1')).json(),{revision:1,unchanged:true});
    const result=await (await workspace('member','main','&since=0')).json();
    assert.deepEqual(result.data.projects,[project]);
  }],
  ['Исполнители задачи доступны только внутри студии',async({call,access})=>{
    assert.equal((await call('/api/profile','member',{profile:savedProfile,revision:0})).status,200);
    const endpoint='/api/access?studio=main&view=task-assignees';
    const {assignees}=await (await call(endpoint,'member')).json();
    assert.equal(assignees.length,4);
    const self=assignees.find(person=>person.self);
    assert.deepEqual(self,{id:self.id,name:'Марина',self:true});
    const {assignees:fromOwner}=await (await call(endpoint)).json();
    assert.deepEqual(fromOwner.find(person=>person.id===self.id),{...self,self:false});
    assert.equal((await call(endpoint,'stranger')).status,403);
    assert.equal((await access({action:'modules',hiddenModules:['tasks']})).status,200);
    assert.equal((await call(endpoint,'member')).status,403);
  }],
  ['Участник назначает задачу себе, сохранённый исполнитель переживает отзыв доступа',async({call,write,workspace,access})=>{
    const endpoint='/api/access?studio=main&view=task-assignees';
    const {assignees}=await (await call(endpoint,'member')).json();
    const self=assignees.find(person=>person.self);
    const assigned={...task,owner:self.name,assigneeId:self.id};
    const data={...empty(),tasks:[assigned]};
    assert.equal((await write({...data,tasks:[{...assigned,assigneeId:'unknown'}]},0,[],'member')).status,400);
    assert.equal((await write(data,0,['tasks'],'member')).status,200);
    assert.deepEqual((await (await workspace()).json()).data.tasks,[assigned]);
    assert.equal((await access({action:'revoke',email:'member@example.test'})).status,200);
    assert.equal((await write({...data,tasks:[{...assigned,title:'Обновить форму'}]},1,['tasks'])).status,200);
    assert.equal((await write({...data,tasks:[assigned,{...assigned,id:'new-task'}]},2,['tasks'])).status,400);
    const cleared={...assigned,owner:'',assigneeId:''};
    assert.equal((await write({...data,tasks:[cleared]},2,['tasks'])).status,200);
    assert.deepEqual((await (await workspace()).json()).data.tasks,[cleared]);
  }],
  ['Шаги задачи сохраняются и отмечаются независимо от статуса задачи',async({write,workspace})=>{
    const data={...empty(),tasks:[task]};
    const steps=[{id:'one',title:'Собрать материалы',done:false},{id:'two',title:'Открыть форму',done:true}];
    assert.equal((await write({...data,tasks:[{...task,subtasks:steps}]},0,['tasks'],'member')).status,200);
    assert.equal((await write({...data,tasks:[{...task,subtasks:[steps[0],steps[0]]}]},1,['tasks'],'member')).status,400);
    steps[0].done=true;
    assert.equal((await write({...data,tasks:[{...task,subtasks:steps}]},1,['tasks'],'member')).status,200);
    assert.deepEqual((await (await workspace('viewer')).json()).data.tasks,[{...task,subtasks:steps}]);
  }],
  ['Обсуждение доступно команде, а повтор отправки не дублирует комментарий',async({db,write,call,access})=>{
    const taskData={...empty(),tasks:[task]};
    const thread='/api/workspace?studio=main&view=task-comments&task=task';
    const message={clientId:randomUUID(),body:'Посмотри, пожалуйста, форму.',authorName:'Чужое имя'};
    assert.equal((await call(thread,'member',message)).status,404);
    assert.equal((await write(taskData,0,['tasks'])).status,200);
    assert.equal((await call('/api/profile','member',{profile:savedProfile,revision:0})).status,200);
    const [post,retry]=await Promise.all([call(thread,'member',message),call(thread,'member',message)]);
    assert.equal(post.status,201);
    assert.equal(retry.status,201);
    const {comment}=await post.json();
    assert.equal(comment.authorName,'Марина');
    assert.equal(comment.body,message.body);
    assert.deepEqual(await retry.json(),{comment});
    assert.deepEqual(await (await call(thread,'viewer')).json(),{comments:[comment],hasMore:false});
    assert.deepEqual(await (await call(thread+'&after='+comment.id,'viewer')).json(),{comments:[],hasMore:false});
    assert.equal((await call(thread,'viewer',message)).status,403);
    assert.equal((await call(thread,'stranger')).status,403);
    assert.equal((await access({action:'modules',hiddenModules:['tasks']})).status,200);
    assert.equal((await call(thread,'member')).status,403);
    assert.equal((await access({action:'modules',hiddenModules:[]})).status,200);
    assert.equal((await write(empty(),1,['tasks'])).status,200);
    assert.equal((await call(thread,'member')).status,404);
    assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM studio_task_comments').first()).count,0);
    assert.equal((await write(taskData,2,['tasks'])).status,200);
    assert.equal((await call(thread,'member',message)).status,201);
    assert.equal((await access({action:'archive'})).status,200);
    assert.equal((await access({action:'purge',confirmName:'Моя студия'})).status,200);
    assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM studio_task_comments').first()).count,0);
  }],
  ['Аватар исполнителя использует выбранное в профиле фото или GitHub',async({db,call})=>{
    await db.prepare("UPDATE studio_auth_accounts SET github_id='github:42' WHERE email='owner@example.test'").run();
    const route='/api/access?studio=main&view=task-assignees';
    const {assignees}=await (await call(route,'member')).json();
    const owner=assignees.find(person=>person.name==='Создатель');
    assert.equal(owner.appearance.githubId,'42');
    const avatarPhoto='data:image/jpeg;base64,/9j/4A==';
    const profile={...savedProfile,avatar:'photo',avatarPhoto};
    assert.equal((await call('/api/profile','owner',{profile,revision:0})).status,200);
    const {assignees:updated}=await (await call(route,'member')).json();
    const appearance=updated.find(person=>person.id===owner.id).appearance;
    assert.equal(appearance.avatar,'photo');
    assert.equal(appearance.avatarPhoto,avatarPhoto);
    assert.equal(appearance.githubId,undefined);
  }],
  ['21. Безвозвратно удалить только выбранную студию из архива',async({db,call,write,access,workspace})=>{
    const id=randomUUID(), name='Тестовая студия';
    assert.equal((await call('/api/studios','owner',{id,name})).status,200);
    assert.equal((await write({...empty(),projects:[project],tasks:[task]},0,['projects','tasks'],'owner',id)).status,200);
    assert.equal((await write({...empty(),projects:[{...project,name:'Другой сайт'}]})).status,200);
    assert.equal((await access({action:'grant',email:'admin@example.test',role:'admin'},'owner',id)).status,200);
    const invite=await call('/api/invitations','owner',{action:'create',studio:id,role:'viewer'},'POST');
    assert.equal(invite.status,201);
    const {token}=await invite.json();
    await db.prepare('INSERT INTO studio_guest_device_links VALUES (?,?,?,?)')
      .bind('device-target','source-target',id,Date.now()+60_000).run();
    await db.prepare('INSERT INTO studio_guest_device_links VALUES (?,?,?,?)')
      .bind('device-keep','source-keep','main',Date.now()+60_000).run();
    assert.equal((await call('/api/profile','owner',{profile:savedProfile,revision:0})).status,200);
    const purge={action:'purge',confirmName:name};
    assert.equal((await access(purge,'owner',id)).status,409);
    assert.equal((await access({action:'archive'},'owner',id)).status,200);
    assert.equal((await access(purge,'admin',id)).status,403);
    assert.equal((await access({...purge,confirmName:'Другое название'},'owner',id)).status,400);
    assert.equal((await call('/api/access?studio='+id,'owner',purge,'PUT',{Origin:'https://other.example.test'})).status,403);
    assert.equal((await access(purge,'owner',id)).status,200);
    assert.equal((await access({action:'restore'},'owner',id)).status,403);
    assert.equal((await workspace('owner',id)).status,403);
    const {studios}=await (await call('/api/studios')).json();
    assert.ok(!studios.some(studio=>studio.id===id));
    for (const table of ['studio_members','studio_invitations','studio_workspaces','studio_tasks','studio_guest_device_links']) {
      const {count}=await db.prepare(`SELECT count(*) AS count FROM ${table} WHERE studio_id=?`).bind(id).first();
      assert.equal(count,0,table);
    }
    assert.equal((await call('/api/invitations','anonymous',{action:'guest-inspect',token},'POST')).status,404);
    assert.equal((await call('/api/studios','owner',{id,name})).status,409);
    assert.equal((await (await workspace()).json()).data.projects[0].name,'Другой сайт');
    assert.ok(await db.prepare("SELECT token_hash FROM studio_guest_device_links WHERE token_hash='device-keep'").first());
    assert.deepEqual((await (await call('/api/profile','owner')).json()).profile,savedProfile);
  }],
  ['22. Удалить исходную студию вместе с данными старой схемы',async({db,access})=>{
    await db.prepare('INSERT INTO workspace VALUES (1,1,?)').bind('{}').run();
    await db.prepare('INSERT INTO studio_access (email,role) VALUES (?,?)').bind('archive@example.test','member').run();
    const {name}=await (await access()).json();
    assert.equal((await access({action:'archive'})).status,200);
    assert.equal((await access({action:'purge',confirmName:name})).status,200);
    for (const table of ['workspace','studio_access','studio_settings']) {
      const {count}=await db.prepare(`SELECT count(*) AS count FROM ${table}`).first();
      assert.equal(count,0,table);
    }
  }],
];

for (const [name,run] of scenarios) test(name,async t=>run(await setup(t)));

test('Версии изолированы, восстанавливают обсуждение и не затирают параллельную запись',async t=>{
  const {call,write,workspace,db,access}=await setup(t);
  const versions='/api/workspace?studio=main&view=history';
  const thread='/api/workspace?studio=main&view=task-comments&task=task';
  assert.equal((await write({...empty(),tasks:[task]},0,['tasks'])).status,200);
  assert.ok((await call(thread,'member',{clientId:randomUUID(),body:'Обсудить'})).ok);
  assert.ok((await write(empty(),1,['tasks'])).ok);
  const restore={revision:2,restore:1};
  for (const role of ['viewer','member','stranger']) {
    assert.equal((await call(versions,role)).status,403);
    assert.equal((await call(versions,role,restore)).status,403);
  }
  assert.ok((await call(versions,'admin',restore)).ok);
  assert.equal((await call(versions,'owner',restore)).status,409);
  assert.equal((await (await call(thread)).json()).comments[0].body,'Обсудить');
  assert.equal((await (await workspace()).json()).data.tasks[0].title,task.title);
  assert.ok((await call(versions,'owner',{revision:3,restore:2})).ok);
  for (let i=4;i<25;i++) assert.ok((await write({...empty(),ideas:[{...idea,title:String(i)}]},i,['ideas'])).ok);
  const {versions:rows}=await (await call(versions)).json();
  assert.equal(rows.length,22);
  assert.equal(rows.at(-2).revision,5);
  assert.equal(rows.at(-1).revision,1);
  assert.ok(rows.at(-1).backupDay);
  assert.deepEqual(rows[0].modules,['ideas']);
  assert.ok((await call(versions,'owner',{revision:25,restore:5})).ok);
  const {name}=await (await access()).json();
  await access({action:'archive'});
  assert.equal((await call(versions)).status,410);
  assert.ok((await access({action:'purge',confirmName:name})).ok);
  for (const table of ['studio_history','studio_removed_comments']) {
    assert.equal((await db.prepare(`SELECT count(*) AS n FROM ${table}`).first()).n,0);
  }
});

test('Размер сохранения измеряется в байтах UTF-8',async t=>{
  const {write}=await setup(t);
  const large=n=>({...empty(),ideas:[{...idea,description:'я'.repeat(n)}]});
  assert.equal((await write(large(1100000),0,['ideas'])).status,200);
  assert.equal((await write(large(1800000),1,['ideas'])).status,200);
  assert.equal((await write(large(2100000),2,['ideas'])).status,413);
});

test('OpenRouter получает только показанный текст и фиксированную модель по явной команде',async t=>{
  const model='example/model';
  const sent=[];
  const {call}=await setup(t,{env:{...env,OPENROUTER_STUDIOS:JSON.stringify({main:{key:'test-only',model}})},
    network:async(url,request)=>{
      sent.push(JSON.parse(request.body));
      return Response.json({choices:[{message:{content:'Ответ'}}]});
    }});
  const path='/api/workspace?studio=main&view=assistant';
  const prompt='План';
  assert.deepEqual(await (await call(path)).json(),{model});
  assert.equal((await call(path,'viewer',{requestId:randomUUID(),provider:'OpenRouter',model,prompt})).status,403);
  assert.equal((await call(path,'member',{model:'different',prompt})).status,409);
  assert.equal(sent.length,0);
  assert.deepEqual(await (await call(path,'member',{requestId:randomUUID(),provider:'OpenRouter',model,prompt})).json(),{answer:'Ответ'});
  assert.deepEqual(sent,[{model,max_tokens:900,messages:[{role:'user',content:prompt}]}]);
  for (let i=1;i<30;i++) assert.ok((await call(path,'member',{requestId:randomUUID(),provider:'OpenRouter',model,prompt})).ok);
  assert.equal((await call(path,'owner',{requestId:randomUUID(),provider:'OpenRouter',model,prompt})).status,429);
});

test('Права агента, пауза, изоляция студий и проверка версии перед запуском',async t=>{
  const sent=[];
  const provider='OpenAI',model='test-model';
  const {call}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{review:{provider,model,key:'test-private-key'}}})},
    network:async(url,request)=>{
      sent.push({url,...JSON.parse(request.body)});
      return Response.json({choices:[{message:{content:'Ответ агента'}}]});
    }});
  const path='/api/workspace?studio=main&view=agents';
  const run=path.replace('agents','assistant');
  const profile={revision:0,name:'Маша',connection:'review',persona:'Проверь UX',enabled:true,managersOnly:true};
  assert.equal((await call(path,'member',profile)).status,403);
  assert.equal((await call(path,'viewer')).status,403);
  assert.ok((await call(path,'owner',profile)).ok);
  const catalog=await (await call(path)).json();
  assert.ok(!JSON.stringify(catalog).includes('test-private-key'));
  const {id,revision}=catalog.agents[0];
  const prompt='Посмотри поля';
  const input={requestId:randomUUID(),agent:id,revision,provider,model,prompt};
  assert.deepEqual((await (await call(path,'member')).json()).agents,[]);
  assert.equal((await call(run,'member',input)).status,409);
  assert.equal((await call(run,'member',{provider,model,prompt})).status,503);
  assert.equal((await call(run,'owner',{...input,provider:'OpenRouter'})).status,409);
  const other=randomUUID();
  await call('/api/studios','owner',{id:other,name:'Другая'});
  assert.equal((await call(run.replace('main',other),'owner',input)).status,409);
  assert.equal(sent.length,0);
  assert.ok((await call(run,'admin',input)).ok);
  assert.deepEqual(sent[0].messages,[{role:'system',content:profile.persona},{role:'user',content:prompt}]);
  assert.equal(sent[0].url,'https://api.openai.com/v1/chat/completions');
  const change={...profile,id,revision,managersOnly:false};
  assert.ok((await call(path,'admin',change)).ok);
  assert.equal((await call(path,'owner',change)).status,409);
  assert.equal((await call(run,'member',input)).status,409);
  assert.ok((await call(run,'member',{...input,revision:2})).ok);
  assert.ok((await call(path,'owner',{...change,revision:2,enabled:false})).ok);
  assert.equal((await call(run,'member',{...input,revision:3})).status,409);
  assert.equal(sent.length,2);
  assert.ok((await call(path,'admin',{id,revision:3,remove:true})).ok);
  assert.deepEqual((await (await call(path)).json()).agents,[]);
});

test('Утренняя сводка запускается один раз, с разрешения создателя и без лишних данных',async t=>{
  const sent=[];
  const {call,write,access}=await setup(t,{env:{...env,CRON_SECRET:'test-cron',
    OPENROUTER_STUDIOS:JSON.stringify({main:{key:'test-key',model:'test-model'}})},
    network:async(url,request)=>{
      sent.push(JSON.parse(request.body).messages[1].content);
      return Response.json({choices:[{message:{content:'План команды'}}]});
    }});
  const path='/api/workspace?studio=main&view=agents';
  const profile={revision:0,name:'Лена',connection:'default',persona:'План',enabled:true,managersOnly:false,daily:true};
  const run=()=>call('/api/health','none',undefined,'GET',{Authorization:'Bearer test-cron'});
  assert.equal((await call('/api/health','none',undefined,'GET',{Authorization:'Bearer wrong'})).status,401);
  assert.equal((await call(path,'admin',profile)).status,403);
  assert.ok((await call(path,'owner',profile)).ok);
  assert.equal((await call(path,'owner',profile)).status,409);
  assert.ok((await write({...empty(),tasks:[{...task,description:'private-note'},
    {...task,id:'done',title:'private-done',stage:'done'}]},0,['tasks'])).ok);
  const policy={action:'policy',automatic:false,hourly:2};
  assert.equal((await call(path,'admin',policy)).status,403);
  assert.ok((await call(path,'owner',policy)).ok);
  await run();
  assert.equal(sent.length,0);
  assert.ok((await call(path,'owner',{...policy,automatic:true})).ok);
  await Promise.all([run(),run()]);
  assert.equal(sent.length,1);
  assert.ok(sent[0].includes(task.title));
  assert.ok(!sent[0].includes('private') && !sent[0].includes(task.owner));
  assert.equal((await (await call(path,'member')).json()).agents[0].report,'План команды');
  assert.ok((await access({action:'archive'})).ok);
  assert.equal((await call(path,'owner')).status,410);
});

test('Личный агент закрыт от руководителей, доступ отзывается, каждый платит своим ключом',async t=>{
  const sent=[];
  const {call,db,access}=await setup(t,{network:async(url,request)=>{
    sent.push({url,headers:request.headers,body:JSON.parse(request.body)});
    return Response.json({content:[{type:'text',text:'Готово'}]});
  }});
  const path='/api/workspace?studio=main&view=agents';
  const catalog=async who=>(await (await call(path,who)).json());
  const run=path.replace('agents','assistant');
  const profile={revision:0,personal:true,name:'Только мой',connection:'Claude',personalModel:'example',
    persona:'Проверяй текст',enabled:true,managersOnly:false};
  assert.ok((await call(path,'member',profile)).ok);
  const own=(await catalog('member')).agents[0];
  const req={requestId:randomUUID(),agent:own.id,revision:1,provider:'Claude',model:'example',prompt:'План',key:'test-key-1'};
  for (const role of ['owner','admin']) {
    assert.equal((await catalog(role)).agents.length,0);
    assert.equal((await call(run,role,req)).status,409);
    assert.equal((await call(path,role,{id:own.id,revision:1,remove:true})).status,409);
    assert.equal((await call(path,role,{...profile,id:own.id,revision:1})).status,409);
  }
  assert.equal((await call(run,'member',{...req,key:undefined})).status,400);
  assert.equal((await call(run,'member',{...req,provider:'Kimi'})).status,409);
  assert.equal((await call(path,'member',{...profile,daily:true})).status,403);
  assert.equal(sent.length,0);
  assert.deepEqual(await (await call(run,'member',req)).json(),{answer:'Готово'});
  const selected={...profile,id:own.id,revision:1,audience:[(await catalog('admin')).self]};
  assert.ok((await call(path,'member',selected)).ok);
  assert.equal((await catalog('owner')).agents.length,0);
  assert.equal((await catalog('admin')).agents[0].editable,0);
  assert.equal((await call(run,'admin',req)).status,409);
  assert.ok((await call(run,'admin',{...req,revision:2,key:'test-key-2'})).ok);
  assert.equal(sent[0].url,'https://api.anthropic.com/v1/messages');
  assert.equal(sent[0].body.system,profile.persona);
  assert.deepEqual(sent[0].body.messages,[{role:'user',content:req.prompt}]);
  assert.deepEqual(sent.map(s=>s.headers['x-api-key']),['test-key-1','test-key-2']);
  assert.ok(!JSON.stringify(await catalog('member')).includes('test-key'));
  assert.ok(!JSON.stringify((await db.prepare('SELECT * FROM studio_agents').all()).results).includes('test-key'));
  assert.ok((await call(path,'member',{...selected,revision:2,audience:[]})).ok);
  assert.equal((await call(run,'admin',{...req,revision:3})).status,409);
  assert.ok((await call(path,'member',{...profile,id:own.id,revision:3,shareTeam:true})).ok);
  assert.equal((await catalog('owner')).agents.length,1);
  assert.ok((await access({action:'revoke',email:'member@example.test'})).ok);
  assert.equal((await catalog('owner')).agents.length,0);
});

test('Z.ai и Kimi используют фиксированные адреса, права на запуск проверяет сервер',async t=>{
  const calls=[];
  const {call}=await setup(t,{network:async(url,request)=>{
    calls.push(url);
    return Response.json({choices:[{message:{content:'Ответ'}}]});
  }});
  const path='/api/workspace?studio=main&view=agents';
  for (const provider of ['Z.ai','Kimi','https://invalid.example']) {
    const profile={revision:0,personal:true,name:provider,connection:provider,personalModel:'test',
      persona:'Тест',enabled:true,managersOnly:false};
    const save=await call(path,'owner',profile);
    if (provider.startsWith('https')) { assert.equal(save.status,400); continue; }
    assert.ok(save.ok);
    const {agents}=await (await call(path)).json();
    const agent=agents.find(a=>a.name===provider);
    const input={requestId:randomUUID(),agent:agent.id,revision:1,provider,model:'test',prompt:'Задача',key:'test-only'};
    const run=path.replace('agents','assistant');
    assert.equal((await call(run,'viewer',input)).status,403);
    assert.ok((await call(run,'owner',input)).ok);
  }
  assert.deepEqual(calls,['https://api.z.ai/api/paas/v4/chat/completions','https://api.moonshot.ai/v1/chat/completions']);
});

test('Подключения аккаунта шифруются, доступны после смены сессии и не передаются коллегам',async t=>{
  const key='test-only-credential',provider='Kimi',model='test-model';
  const config={...env,AI_VAULT_KEY:'ab'.repeat(32)};
  const calls=[];
  const network=async(url,request)=>{
    assert.equal(request.redirect,'error');
    if (request.headers.Authorization==='Bearer rejected') return new Response('private failure',{status:401});
    calls.push(request.headers.Authorization);
    if (url.endsWith('/models')) return Response.json({data:[{id:model},{id:model},{id:'invalid model'},{id:'text-embedding-3-small'}]});
    return Response.json({choices:[{message:{content:'ok'}}]});
  };
  const {call,db}=await setup(t,{env:config,network});
  const path='/api/profile?view=connections',agents='/api/workspace?studio=main&view=agents';
  const view=async who=>(await (await call(path,who)).json()).saved;
  const save={action:'save',revision:null,provider,key};
  assert.equal((await call(path,'none',save)).status,401);
  assert.ok((await call(path,'member',save)).ok);
  assert.equal((await call(path,'member',save)).status,409);
  const [stored]=await view('member');
  assert.deepEqual(stored.models,[model]);
  assert.ok(!JSON.stringify(stored).includes(key));
  const row=await db.prepare('SELECT * FROM personal_connections').first();
  assert.ok(!JSON.stringify(row).includes(key));
  assert.deepEqual(await view('owner'),[]);
  const revision=stored.revision;
  assert.equal((await call(path,'owner',{action:'remove',provider,revision})).status,409);
  assert.equal((await call(path,'member',{...save,revision,key:'rejected'})).status,422);
  assert.equal((await view('member'))[0].revision,revision);
  const profile={revision:0,personal:true,name:'Тест',connection:provider,personalModel:model,shareTeam:true,
    persona:'Проверяй',enabled:true,managersOnly:false};
  assert.ok((await call(agents,'member',profile)).ok);
  const catalog=await (await call(agents,'owner')).json();
  assert.deepEqual(catalog.credentials,[]);
  const input={requestId:randomUUID(),agent:catalog.agents[0].id,revision:1,provider,model,prompt:'план',credential:revision};
  const run=agents.replace('agents','assistant');
  assert.equal((await call(run,'owner',input)).status,409);
  const cookie=(await issueSession(db,new Request(origin),'member@example.test','email:member')).split(';')[0];
  assert.ok((await call(run,'none',input,'PUT',{Cookie:cookie})).ok);
  assert.equal(calls.at(-1),'Bearer '+key);
  assert.ok((await call(path,'member',{action:'refresh',provider,revision})).ok);
  assert.equal((await call(run,'member',input)).status,409);
  const refreshed=(await view('member'))[0];
  assert.ok((await call(path,'member',{...save,revision:refreshed.revision,key:'test-replacement'})).ok);
  const latest=(await view('member'))[0].revision;
  assert.ok((await call(run,'member',{...input,requestId:randomUUID(),credential:latest})).ok);
  assert.equal(calls.at(-1),'Bearer test-replacement');
  await db.prepare("UPDATE personal_connections SET sealed='broken'").run();
  assert.equal((await call(run,'member',{...input,requestId:randomUUID(),credential:latest})).status,409);
  assert.ok((await call(path,'member',{action:'remove',provider,revision:latest})).ok);
  assert.deepEqual(await view('member'),[]);
});

test('Без секрета нет записи ключа, без каталога нужно явное подтверждение',async t=>{
  const path='/api/profile?view=connections';
  const save={action:'save',revision:null,key:'test-only',provider:'Z.ai'};
  const off=await setup(t);
  assert.equal((await off.call(path,'member',save)).status,503);
  const {call}=await setup(t,{env:{...env,AI_VAULT_KEY:'bc'.repeat(32)},network:async()=>new Response(null,{status:404})});
  assert.deepEqual(await (await call(path,'member',save)).json(),{confirmSuggested:true});
  assert.deepEqual((await (await call(path,'member')).json()).saved,[]);
  assert.ok((await call(path,'member',{...save,acceptSuggested:true})).ok);
  assert.equal((await (await call(path,'member')).json()).saved[0].suggested,true);
});

test('Connect · один код, личный ответ, отказ и повторная проверка доступа',async t=>{
  const {runConnect}=await import('../connect/cli.mjs');
  const {call,db,write}=await setup(t);
  assert.equal((await write({...empty(),tasks:[task]},0,['tasks'])).status,200);
  const path='/api/workspace?studio=main&view=connect&task=task';
  const client=body=>call('/api/workspace?view=connect-client','none',body);
  const status=async(who='member')=>(await call(path,who)).json();
  const create={action:'create',task:'task',prompt:'План проверки'};
  const start=async()=> (await call(path,'member',create)).json();
  const cancel=id=>call(path,'member',{action:'cancel',id});
  assert.equal((await call(path,'viewer',create)).status,403);
  assert.equal((await call(path,'member',{...create,task:'missing'})).status,409);
  const job=await start();
  assert.ok(job.code);
  assert.equal((await call(path,'member',create)).status,409);
  assert.equal((await status()).code,undefined);
  const request=async body=>{
    const response=await client(body);
    assert.equal(response.status,200);
    return response.json();
  };
  const flow=(answers,run)=>runConnect({ask:async()=>answers.shift(),log:()=>{},request,run});
  await flow([job.code,'да','да'],async prompt=>{
    assert.equal(prompt,create.prompt);
    assert.equal((await client({action:'claim',code:job.code})).status,409);
    return 'Готово';
  });
  assert.equal((await status()).answer,'Готово');
  assert.equal((await status('admin')).state,'empty');
  await cancel(job.id);
  const declined=await start();
  await flow([declined.code,'нет'],()=>assert.fail());
  assert.equal((await status()).state,'declined');
  await cancel(declined.id);
  const privateJob=await start();
  await flow([privateJob.code,'да','нет'],async()=>'Не отправлять');
  assert.equal((await status()).answer,null);
  await cancel(privateJob.id);
  const old=await start();
  await db.prepare('UPDATE studio_connect SET expires_at=0').run();
  assert.equal((await client({action:'claim',code:old.code})).status,409);
  const next=await start();
  const claim=async job=>request({action:'claim',code:job.code});
  const done=async job=>client({action:'finish',code:job.receipt,answer:'Ответ'});
  const claimed=await claim(next);
  await cancel(next.id);
  assert.equal((await done(claimed)).status,409);
  const race=await start();
  const claims=await Promise.all([1,2].map(()=>client({action:'claim',code:race.code})));
  assert.deepEqual(claims.map(r=>r.status).sort(),[200,409]);
  const winner=await claims.find(r=>r.ok).json();
  assert.equal((await done(winner)).status,409);
  assert.ok((await client({action:'start',code:winner.receipt})).ok);
  assert.equal((await done(winner)).status,200);
  assert.equal((await done(winner)).status,200);
  await cancel(race.id);
  const refusal=await claim(await start());
  const decline=()=>client({action:'decline',code:refusal.receipt});
  assert.ok((await decline()).ok);
  assert.ok((await decline()).ok);
  assert.equal((await client({action:'start',code:refusal.receipt})).status,409);
  await cancel((await status()).id);
  const revoked=await claim(await start());
  assert.ok((await client({action:'start',code:revoked.receipt})).ok);
  await db.prepare("UPDATE studio_members SET role='viewer' WHERE role='member'").run();
  assert.equal((await done(revoked)).status,409);
  assert.equal((await call(path,'member')).status,403);
});

test('Connect Windows · привязка, очередь персон, два клиента и отзыв из профиля',async t=>{
  const {call,write,db}=await setup(t);
  await write({...empty(),tasks:[task]},0,['tasks']);
  const path='/api/profile?view=devices';
  const client=body=>call('/api/workspace?view=connect-client','none',body);
  const secret=(randomUUID()+randomUUID()).replaceAll('-','');
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))).toString('hex');
  const pair={action:'pair',name:'Ноутбук',hash};
  assert.equal((await call(path,'none',pair)).status,401);
  assert.equal((await call(path,'member',pair)).status,200);
  assert.equal((await call(path,'admin',pair)).status,409);
  const {id,account}=await (await client({action:'inspect',secret})).json();
  assert.equal(account,'member@example.test');
  const poll=()=>client({action:'poll',secret,id});
  assert.equal((await poll()).status,401);
  assert.equal((await client({action:'activate',secret,id})).status,200);
  assert.equal((await client({action:'activate',secret,id})).status,401);
  const list=async who=>(await (await call(path,who)).json()).devices;
  assert.deepEqual(await list('admin'),[]);
  assert.deepEqual(Object.keys((await list('member'))[0]).sort(),['id','name','seen']);
  const jobs='/api/workspace?studio=main&view=connect&task=task';
  const create={action:'create',device:id,prompt:'Задача'};
  assert.equal((await call(jobs,'admin',create)).status,403);
  const open={...create,engine:'opencode'};
  assert.equal((await call(jobs,'member',open)).status,409);
  assert.equal((await call(jobs,'member',{...create,engine:'other'})).status,400);
  assert.equal((await call(jobs,'member',{...open,device:undefined})).status,400);
  const pollOpen=()=>client({action:'poll',secret,id,opencode:true});
  await pollOpen();
  assert.equal((await list('member'))[0].opencode,true);
  const assigned=await (await call(jobs,'member',open)).json();
  assert.equal(assigned.label,'OpenCode · Ноутбук');
  assert.equal((await (await poll()).json()).idle,true);
  const openJob=await (await pollOpen()).json();
  assert.equal(openJob.engine,'opencode');
  assert.equal(openJob.prompt,create.prompt);
  const startOpen=()=>client({action:'start',code:openJob.receipt});
  assert.equal((await startOpen()).status,200);
  assert.equal((await startOpen()).status,409);
  assert.equal((await client({action:'finish',code:openJob.receipt,answer:'Готово'})).status,200);
  await call(jobs,'member',{action:'cancel',id:assigned.id});
  assert.equal((await (await call(jobs,'member')).json()).history[0].label,'OpenCode · Ноутбук');
  const agent=randomUUID();
  await db.prepare(`INSERT INTO studio_agents(studio_id,id,revision,name,persona,connection,managers_only,enabled,daily)
    VALUES ('main',?,1,'Автор','Инструкция','default',1,1,0)`).bind(agent).run();
  assert.equal((await call(jobs,'member',{...create,folder:'project'})).status,403);
  const assign=()=>call(jobs,'member',{...create,agent,revision:1});
  assert.equal((await assign()).status,409);
  await db.prepare('UPDATE studio_agents SET managers_only=0').run();
  const queued=await (await assign()).json();
  assert.equal(queued.label,'Автор · Ноутбук');
  assert.equal(queued.code,undefined);
  const results=await Promise.all([poll(),poll()].map(async r=>(await r).json()));
  assert.equal(results.filter(r=>r.idle).length,1);
  const job=results.find(r=>r.receipt);
  assert.equal(job.prompt,'Инструкция\n\nЗадача');
  assert.equal((await client({action:'verify',code:job.receipt})).status,200);
  const finish=receipt=>client({action:'finish',code:receipt,answer:'Готово'});
  assert.equal((await finish(job.receipt)).status,409);
  assert.ok((await client({action:'start',code:job.receipt})).ok);
  assert.equal((await finish(job.receipt)).status,200);
  assert.equal((await (await call(jobs,'member')).json()).answer,'Готово');
  await call(jobs,'member',{action:'cancel',id:queued.id});
  await assign();
  await db.prepare('UPDATE studio_agents SET revision=2').run();
  assert.equal((await (await poll()).json()).idle,true);
  await call(jobs,'member',create);
  const pending=await (await poll()).json();
  await call(path,'admin',{action:'remove',id});
  assert.equal((await list('member')).length,1);
  await call(path,'member',{action:'remove',id});
  assert.equal((await client({action:'verify',code:pending.receipt})).status,409);
  assert.equal((await finish(pending.receipt)).status,409);
  assert.equal((await poll()).status,401);
});

const taskPath='/api/workspace?studio=main&view=task';
test('Независимые карточки · параллельные сохранения, конфликт одной задачи, запреты и откат',async t=>{
  const {db,call,write,workspace,access}=await setup(t);
  const a={...task,title:'A',extra:{field:'значение'}}, b={...task,id:'b',title:'B',number:2};
  const initial={...empty(),tasks:[a,b],nextTaskNumber:3,projects:[project],ideas:[idea]};
  assert.ok((await write(initial,0,['tasks'])).ok);
  const save=(task,revision=1,who='member')=>call(taskPath,who,{revision,action:'update',task});
  const get=async()=> (await (await workspace()).json()).data;
  for (const role of ['viewer','stranger']) assert.equal((await save(a,1,role)).status,403);
  assert.equal((await save({...a,assigneeId:'bad'})).status,400);
  assert.equal((await save({...b,subtasks:[{}]})).status,400);
  const updates=[{...a,title:'Первая 🗒️'},{...b,title:'Вторая',stage:'done'}];
  const responses=await Promise.all(updates.map((task,i)=>save(task,1,i?'admin':'member')));
  assert.deepEqual(responses.map(r=>r.status),[200,200]);
  const merged=(await Promise.all(responses.map(r=>r.json()))).find(r=>r.revision===3);
  assert.deepEqual(merged.data,{...initial,tasks:updates});
  assert.deepEqual(await get(),merged.data);
  const concurrent=await Promise.all(['A1','A2'].map(title=>save({...a,title},3)));
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
  assert.equal((await write(initial,1,['tasks'])).status,409);
  const restore=await call('/api/workspace?studio=main&view=history','owner',{revision:4,restore:1});
  assert.ok(restore.ok);
  assert.deepEqual(await get(),initial);
  assert.equal((await save(b,3)).status,409);
  assert.ok((await write({...initial,tasks:[b,a]},5,['tasks'])).ok);
  assert.ok((await save(updates[0],6)).ok);
  assert.deepEqual((await get()).tasks,[b,updates[0]]);
  assert.ok((await access({action:'modules',hiddenModules:['tasks']})).ok);
  assert.equal((await save(a,7)).status,409);
  assert.deepEqual((await db.prepare("SELECT revision FROM studio_tasks WHERE studio_id='main' ORDER BY position").all()).results.map(r=>r.revision),[5,7]);
});

test('Одновременное создание выдаёт разные номера и сохраняет обе задачи',async t=>{
  const {call,write,workspace}=await setup(t);
  assert.ok((await write({...empty(),projects:[project],nextTaskNumber:1})).ok);
  const results=await Promise.all(['a','b'].map(id=>call(taskPath,'member',{action:'create',revision:1,task:{...task,id}})));
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  const {data}=await (await workspace()).json();
  assert.deepEqual(data.tasks.map(t=>t.number),[1,2]);
  assert.equal(data.nextTaskNumber,3);
  assert.equal((await call(taskPath,'member',{action:'create',revision:1,task:{...task,id:'a'}})).status,409);
});

const archivePath='/api/workspace?studio=main&view=backup';
const upload=(call,body,role='owner')=>call('/api/studios?view=restore&name=Restored',role,body,'PUT',{'Content-Type':'application/octet-stream'});

test('Отдельное хранение · независимое перемещение, удаление, обсуждения и откат',async t=>{
  const {db,call,write,workspace}=await setup(t);
  const a=task,b={...task,id:'b',number:2},c={...task,id:'c',number:3};
  const source={...empty(),tasks:[a,b,c],nextTaskNumber:4};
  await write(source,0,['tasks']);
  const thread='/api/workspace?studio=main&view=task-comments&task=b';
  assert.ok((await call(thread,'member',{clientId:randomUUID(),body:'Комментарий'})).ok);
  const save=(action,task,revision=1,before=null)=>call(taskPath,'member',{action,task,revision,before});
  const get=async()=> (await (await workspace()).json()).data;
  const moved={...c,stage:'doing'},edited={...a,title:'Новая'};
  const both=await Promise.all([save('move',moved,1,a.id),save('update',edited)]);
  assert.ok(both.every(r=>r.ok));
  assert.deepEqual((await get()).tasks,[moved,edited,b]);
  assert.equal((await save('delete',c)).status,409);
  assert.ok((await save('delete',b)).ok);
  assert.equal((await call(thread)).status,404);
  assert.deepEqual((await get()).tasks,[moved,edited]);
  assert.equal((await save('move',edited,4,'b')).status,409);
  assert.ok((await save('move',moved,4)).ok);
  assert.deepEqual((await get()).tasks,[edited,moved]);
  const raw=await db.prepare("SELECT payload,row_mode FROM studio_workspaces WHERE studio_id='main'").first();
  assert.equal(raw.row_mode,1);
  assert.deepEqual(JSON.parse(raw.payload),source);
  await db.prepare("CREATE TRIGGER broken BEFORE DELETE ON studio_tasks BEGIN SELECT RAISE(ABORT,'rollback'); END").run();
  assert.equal((await save('delete',edited,5)).status,503);
  assert.equal((await (await workspace()).json()).revision,5);
  assert.deepEqual((await get()).tasks,[edited,moved]);
  await db.prepare('DROP TRIGGER broken').run();
  assert.ok((await call('/api/workspace?studio=main&view=history','owner',{revision:5,restore:3})).ok);
  assert.deepEqual((await get()).tasks,[moved,edited,b]);
  assert.equal((await (await call(thread)).json()).comments[0].body,'Комментарий');
});

test('Две первые задачи в новой студии создаются без перезаписи',async t=>{
  const {call,workspace}=await setup(t);
  const results=await Promise.all(['one','two'].map(id=>call(taskPath,'member',{action:'create',revision:0,task:{...task,project:'',id}})));
  assert.ok(results.every(r=>r.ok));
  assert.deepEqual((await (await workspace()).json()).data.tasks.map(t=>t.number),[1,2]);
});

test('Копия .yatam · действующие и архивные комментарии, история, модули, агенты, изоляция и проверка целостности',async t=>{
  const {gunzipSync,gzipSync}=await import('node:zlib');
  const {call,db,access,workspace,write}=await setup(t);
  const b={...task,id:'b',number:2};
  const original={...empty(),tasks:[task,b],projects:[project],nextTaskNumber:3,ideas:[idea],extensions:{custom:{факт:'🪐'}}};
  assert.ok((await write(original,0,['tasks','projects','ideas'])).ok);
  const thread=(studio,task)=>'/api/workspace?studio='+studio+'&view=task-comments&task='+task;
  for (const id of ['task','b']) assert.ok((await call(thread('main',id),'member',{clientId:randomUUID(),body:'Сообщение '+id})).ok);
  await db.prepare("INSERT INTO studio_agents(studio_id,id,revision,name,persona,connection,managers_only,enabled,daily) VALUES ('main',?,1,'Автор','Инструкция','default',0,1,1)").bind(randomUUID()).run();
  await db.prepare("INSERT INTO studio_agents(studio_id,id,revision,name,persona,connection,managers_only,enabled,daily,owner_email) VALUES ('main',?,1,'Private','SecretPersona','default',0,1,0,'member@example.test')").bind(randomUUID()).run();
  assert.ok((await call(taskPath,'member',{revision:1,action:'delete',task:b})).ok);
  assert.ok((await call(taskPath,'owner',{revision:2,action:'update',task:{...task,title:'Последняя'}})).ok);
  assert.ok((await access({action:'modules',hiddenModules:['ideas'],moduleOrder:['tasks','projects']})).ok);
  for (const role of ['viewer','member','stranger']) assert.equal((await call(archivePath,role)).status,403);
  const source=await (await workspace()).json();
  const response=await call(archivePath,'admin');
  assert.equal(response.status,200);
  const raw=Buffer.from(await response.arrayBuffer());
  const file=JSON.parse(gunzipSync(raw));
  assert.equal(file.content.comments.length,2);
  assert.equal(file.content.history.length,2);
  assert.ok(!JSON.stringify(file).includes('SecretPersona'));
  file.content.data.tasks[0].title='Испорчено';
  assert.equal((await upload(call,gzipSync(JSON.stringify(file)))).status,400);
  assert.equal((await upload(call,raw.subarray(0,40))).status,400);
  assert.equal((await upload(call,raw,'anonymous')).status,401);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM studios').first()).n,1);
  const restored=await upload(call,raw);
  assert.equal(restored.status,201);
  const {studio:{id}}=await restored.json();
  assert.notEqual(id,'main');
  assert.deepEqual(await (await workspace('owner',id)).json(),source);
  assert.equal((await workspace('member',id)).status,403);
  const settings=await (await access(undefined,'owner',id)).json();
  assert.deepEqual(settings.hiddenModules,['ideas']);
  assert.deepEqual(settings.moduleOrder,['tasks','projects']);
  const agent=await db.prepare('SELECT enabled,daily,managers_only FROM studio_agents WHERE studio_id=?').bind(id).first();
  assert.deepEqual([agent.enabled,agent.daily,agent.managers_only],[0,0,1]);
  assert.equal((await (await call(thread(id,'task'))).json()).comments[0].body,'Сообщение task');
  assert.ok((await call('/api/workspace?studio='+id+'&view=history','owner',{revision:3,restore:1})).ok);
  assert.deepEqual((await (await workspace('owner',id)).json()).data,original);
  assert.equal((await (await call(thread(id,'b'))).json()).comments[0].body,'Сообщение b');
  assert.deepEqual(await (await workspace()).json(),source);
  await db.prepare("CREATE TRIGGER stop_import BEFORE INSERT ON studio_agents BEGIN SELECT RAISE(ABORT,'rollback'); END").run();
  assert.equal((await upload(call,raw)).status,409);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM studios').first()).n,2);
  assert.deepEqual(await (await workspace()).json(),source);
  assert.equal((await upload(call,Buffer.from(JSON.stringify({studio:'main',...source})))).status,201);
});

test('Студия больше 4,5 МБ · части, страницы одной версии, компактная история, архив и возврат',async t=>{
  const {call,db}=await setup(t);
  const endpoint='/api/workspace?studio=main';
  const page=endpoint+'&view=page';
  const tasks=Array.from({length:2600},(_,i)=>({id:'t'+i,number:i+1,stage:'todo',title:'Карточка '+i,description:'Я'.repeat(900)}));
  const data={...empty(),tasks,nextTaskNumber:2601};
  const uploadParts=async(url,bytes)=>{
    const target=url+'&upload='+randomUUID();
    const sha=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
    let count=0;
    for (let i=0;i<bytes.length;i+=1000000) {
      const part=await call(target+'&part='+count,'owner',bytes.subarray(i,i+1000000));
      assert.equal((await part.json()).received,count++);
    }
    return target+'&count='+count+'&sha='+sha;
  };
  const full=Buffer.from(JSON.stringify({data,revision:0,scope:['tasks']}));
  assert.ok(full.length>4500000);
  const target=await uploadParts(endpoint,full);
  assert.equal((await call(target,'admin',{})).status,400);
  assert.equal((await call(target,'owner',{})).status,200);
  assert.equal((await call(target,'owner',{})).status,400);
  const head=await (await call(page)).json();
  assert.ok(head.paged && !head.data.tasks);
  const all=[];
  for (;;) {
    const part=await (await call(page+'&revision=1&offset='+all.length)).json();
    assert.ok(part.tasks.length<=250);
    all.push(...part.tasks);
    if (!part.more) break;
  }
  assert.deepEqual(all,tasks);
  const save=(action,task,revision,before)=>call(taskPath,'member',{action,task,revision,before});
  assert.ok((await save('update',{...tasks[0],title:'Изменено'},1)).ok);
  assert.equal((await call(page+'&revision=1&offset=250')).status,409);
  assert.ok((await save('move',{...tasks[2],stage:'done'},2,'t0')).ok);
  assert.ok((await save('delete',tasks[1],3)).ok);
  assert.ok((await save('create',{id:'additional',number:2601,title:'Новая',stage:'todo'},4)).ok);
  const history=await db.prepare("SELECT length(CAST(payload AS BLOB)) AS bytes FROM studio_history WHERE studio_id='main' ORDER BY revision").all();
  assert.ok(history.results[0].bytes>4500000);
  assert.ok(history.results.slice(1).every(row=>row.bytes<4000));
  const backup=await call(archivePath);
  assert.equal(backup.status,200);
  const restored=await upload(call,Buffer.from(await backup.arrayBuffer()));
  assert.equal(restored.status,201);
  const copy='/api/workspace?studio='+(await restored.json()).studio.id;
  assert.ok((await call(copy+'&view=history','owner',{revision:5,restore:2})).ok);
  const after=(await (await call(copy)).json()).data;
  assert.equal(after.nextTaskNumber,2601);
  tasks[0].title='Изменено';
  assert.deepEqual(after,data);
  assert.equal((await (await call(endpoint)).json()).revision,5);
  const fields={...empty(),tasks:undefined,ideas:[idea],nextTaskNumber:2602};
  const saveIdeas=revision=>call(endpoint,'member',{revision,scope:['ideas'],data:fields,keepTasks:true});
  assert.equal((await saveIdeas(4)).status,409);
  assert.equal((await saveIdeas(5)).status,200);
  const updated=await (await call(endpoint)).json();
  assert.equal(updated.data.tasks.at(-1).id,'additional');
  assert.deepEqual(updated.data.ideas,[idea]);
});

test('История карточек · после очистки старых записей уцелели дневная и самая ранняя доступная версия',async t=>{
  const {call,write,workspace}=await setup(t);
  await write({...empty(),tasks:[task]},0,['tasks']);
  for (let i=1;i<=25;i++) assert.ok((await call(taskPath,'member',{revision:i,task:{...task,title:'Версия '+(i+1)},action:'update'})).ok);
  const history='/api/workspace?studio=main&view=history';
  assert.ok((await call(history,'owner',{revision:26,restore:6})).ok);
  assert.equal((await (await workspace()).json()).data.tasks[0].title,'Версия 6');
  assert.ok((await call(history,'owner',{revision:27,restore:1})).ok);
  assert.equal((await (await workspace()).json()).data.tasks[0].title,task.title);
});

test('CSV · кавычки, переносы, BOM, неоднозначность и ошибки без частичного импорта',async()=>{
  const {parseTasks}=await import('../ui/modules/task-csv.js');
  const context={columns:[{id:'todo',title:'Новые'}],people:[{id:'a',name:'Аня'}],projects:[project],types:{},priorities:{}};
  const [item]=parseTasks('\uFEFFНазвание;Описание;Исполнитель;Проект;Срок\r\n"Тест; ""А""";"строка\nвторая";Аня;Сайт;2026-01-31',context);
  assert.equal(item.title,'Тест; "А"');
  assert.equal(item.description,'строка\nвторая');
  assert.equal(item.assigneeId,'a');
  assert.equal(item.project,'project');
  for (const bad of ['title,title\na,b','Название;Срок\nX;2026-02-31','title,stage\nA,todo\nB,unknown','title\n"X']) {
    assert.throws(()=>parseTasks(bad,context));
  }
  assert.throws(()=>parseTasks('title,owner\nA,Аня',{...context,people:[...context.people,{id:'b',name:'Аня'}]}));
});

const recordPath='/api/workspace?studio=main&view=record';
test('Модули · параллельные версии, зависимости, права и атомарный откат',async t=>{
  const {db,call,workspace,write,access}=await setup(t);
  const original={...empty(),projects:[project,{id:'b',name:'B'}],ideas:[idea],tasks:[task]};
  assert.ok((await write(original)).ok);
  const update=value=>({kind:'projects',action:'update',revision:1,id:value.id,value});
  const first=update({...project,name:'Первый'}),second=update({id:'b',name:'Второй'});
  assert.equal((await call(recordPath,'viewer',first)).status,403);
  const results=await Promise.all([call(recordPath,'owner',first),call(recordPath,'member',second)]);
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  assert.equal((await call(recordPath,'owner',first)).status,409);
  const snapshot=await (await workspace()).json();
  assert.equal(snapshot.revision,3);
  assert.deepEqual(snapshot.data.projects,[first.value,second.value]);
  assert.deepEqual((await (await workspace('owner','main','&view=page')).json()).data.projects,snapshot.data.projects);
  const raw=await db.prepare("SELECT payload FROM studio_workspaces WHERE studio_id='main'").first();
  assert.deepEqual(JSON.parse(raw.payload),original);
  assert.equal((await call(recordPath,'member',{kind:'projects',action:'delete',revision:3,id:'project'})).status,409);
  assert.ok((await access({action:'modules',hiddenModules:['projects'],moduleOrder:[]})).ok);
  assert.equal((await call(recordPath,'member',{...first,revision:3})).status,409);
  await db.prepare("CREATE TRIGGER stop_record BEFORE UPDATE ON studio_records BEGIN SELECT RAISE(ABORT,'rollback'); END").run();
  assert.equal((await call(recordPath,'owner',{kind:'ideas',action:'update',id:idea.id,revision:3,value:{...idea,title:'Сбой'}})).status,503);
  assert.deepEqual(await (await workspace()).json(),snapshot);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM studio_history').first()).n,2);
});

test('Модули · архив, задачи, сервисы, модели и возврат по смешанной истории',async t=>{
  const {call,workspace,write}=await setup(t);
  const {singleRecordChange}=await import('../ui/core/record-change.js');
  const current={...empty(),projects:[project,{id:'b',name:'B'}],ideas:[idea],tasks:[task],
    models:{project:{base:{price:10}},b:{base:{price:20}}},nextTaskNumber:2,
    extensions:{future:{note:'💡'}},recordLinks:[{rule:'idea-project',from:{module:'ideas',id:'idea'},to:{module:'projects',id:'project'}}]};
  assert.ok((await write(current)).ok);
  let revision=1;
  async function edit(scope,fn) {
    const next=structuredClone(current);
    fn(next);
    const change=singleRecordChange(current,next,[scope]);
    assert.ok(change);
    const response=await call(recordPath,'member',{revision,...change});
    assert.equal(response.status,200,JSON.stringify(change));
    revision++;
    Object.assign(current,next);
    assert.deepEqual(await (await workspace()).json(),{revision,data:current});
  }
  await edit('projects',d=>d.projects[0].name='Сайт 2');
  const checkpoint=structuredClone(current);
  await edit('ideas',d=>d.ideas[0].fields=[{name:'Инфра',value:'10 €'}]);
  await edit('projects',d=>d.services.push({id:'hosting',project:'project',title:'Vercel'}));
  await edit('finance',d=>d.transactions.push({id:'pay',project:'project',service:'hosting',amount:123.45}));
  await edit('finance',d=>d.models.project.base.price=199.99);
  await edit('finance',d=>delete d.models.b);
  await edit('finance',d=>d.models.b={base:{price:70}});
  await edit('finance',d=>d.transactions.push({id:'income',amount:125,project:'b'}));
  await edit('finance',d=>d.transactions.shift());
  current.tasks[0].title='Правка';
  assert.ok((await call(taskPath,'member',{revision,action:'update',task:current.tasks[0]})).ok);
  revision++;
  const archive=await call(archivePath);
  assert.equal(archive.status,200);
  const restored=await upload(call,Buffer.from(await archive.arrayBuffer()));
  assert.equal(restored.status,201);
  const {studio:{id}}=await restored.json();
  assert.deepEqual(await (await workspace('owner',id)).json(),{revision,data:current});
  assert.ok((await call('/api/workspace?studio='+id+'&view=history','owner',{revision,restore:2})).ok);
  assert.deepEqual((await (await workspace('owner',id)).json()).data,checkpoint);
  assert.deepEqual((await (await workspace()).json()).data,current);
  const bulk={...current,projects:[],services:[],models:{},tasks:[],transactions:[],recordLinks:[]};
  assert.equal(singleRecordChange(current,bulk,['projects']),null);
  assert.ok((await write(bulk,revision)).ok);
  assert.deepEqual((await (await workspace()).json()).data,bulk);
  assert.equal((await call(recordPath,'member',{revision,action:'update',kind:'ideas',id:idea.id,value:idea})).status,409);
});

test('Connect · обрыв до и после записи ответа не повторяет запуск или оплату',async t=>{
  const {runConnect}=await import('../connect/cli.mjs');
  const {call,write,db}=await setup(t);
  await write({...empty(),tasks:[task]},0,['tasks']);
  const path='/api/workspace?studio=main&view=connect&task=task';
  const client=body=>call('/api/workspace?view=connect-client','none',body);
  const status=async(who='member')=>(await call(path,who)).json();
  const job=await (await call(path,'member',{action:'create',prompt:'Личный запрос'})).json();
  let runs=0,starts=0,finishes=0,receipt;
  await runConnect({
    ask:async q=>q.includes('Одноразовый')?job.code:'да',log:()=>{},
    run:async()=>{ runs++;return 'Личный результат'; },
    request:async body=>{
      if(body.action==='start') { starts++;receipt=body.code; }
      if(body.action==='finish' && ++finishes===1) throw Error('offline');
      assert.ok(finishes<=3);
      const response=await client(body);
      if(body.action==='finish' && finishes===2) throw Error('lost acknowledgement');
      if(!response.ok) throw Object.assign(Error('rejected'),{final:true});
      return response.json();
    },
  });
  assert.deepEqual([runs,starts,finishes],[1,1,3]);
  const final=await status();
  assert.equal(final.answer,'Личный результат');
  assert.ok(final.started && final.ended>=final.started);
  assert.equal((await client({action:'start',code:receipt})).status,409);
  assert.equal((await client({action:'finish',code:receipt,answer:'Другой вывод'})).status,409);
  assert.equal((await call(path,'member',{action:'cancel',id:job.id,state:'claimed'})).status,409);
  assert.deepEqual(await status(),final);
  assert.ok((await call(path,'member',{action:'cancel',id:job.id,state:'done'})).ok);
  const journal=await status();
  assert.equal(journal.history[0].state,'done');
  assert.doesNotMatch(JSON.stringify(journal),/Личный|receipt|answer|prompt/);
  assert.deepEqual((await status('admin')).history,[]);
  assert.equal((await client({action:'finish',code:receipt,answer:final.answer})).status,409);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM connect_history").first()).n,1);
});

test('Connect · однократное разрешение запуска, неизвестный исход и ограничение истории',async t=>{
  const {call,write,db}=await setup(t);
  await write({...empty(),tasks:[task]},0,['tasks']);
  const path='/api/workspace?studio=main&view=connect&task=task';
  const client=body=>call('/api/workspace?view=connect-client','none',body);
  const create=async()=> (await call(path,'owner',{action:'create',prompt:'Проверить'})).json();
  const job=await create();
  const {receipt:code}=await (await client({action:'claim',code:job.code})).json();
  const start=()=>client({action:'start',code});
  const concurrent=await Promise.all([start(),start()]);
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
  assert.equal((await client({action:'claim',code:job.code})).status,409);
  assert.equal((await call(path,'owner',{action:'create',prompt:'Ещё раз'})).status,409);
  assert.ok((await client({action:'unknown',code})).ok);
  assert.equal((await start()).status,409);
  assert.ok((await call(path,'owner',{action:'cancel',id:job.id})).ok);
  const get=async()=> (await call(path)).json();
  assert.equal((await get()).history[0].state,'unknown');
  const abandoned=await create();
  await client({action:'claim',code:abandoned.code});
  await db.prepare('UPDATE studio_connect SET expires_at=?').bind(Date.now()-1000).run();
  assert.equal((await get()).state,'empty');
  assert.equal((await get()).history.length,2);
  for(let i=0;i<21;i++){
    const {id}=await create();
    assert.ok((await call(path,'owner',{id,action:'cancel'})).ok);
  }
  assert.equal((await get()).history.length,20);
  assert.equal((await db.prepare('SELECT count(*) n FROM connect_history').first()).n,20);
  await db.prepare('UPDATE connect_history SET ended_at=0').run();
  assert.deepEqual((await get()).history,[]);
});

test('Лимит личного агента, журнал без текста и повторное приглашение',async t=>{
  const provider='OpenAI',model='sample';
  const {call,access}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider,model,key:'test'}}})},
    network:async()=>Response.json({choices:[{message:{content:'private-output'}}],usage:{total_tokens:19}})});
  const path='/api/workspace?studio=main&view=agents';
  const catalog=async who=>(await call(path,who)).json();
  const person=(await catalog('member')).self;
  const profile={revision:0,personal:true,name:'Тест',connection:provider,personalModel:model,persona:'Инструкции',
    enabled:true,managersOnly:false,hourly:1,audience:[person]};
  assert.ok((await call(path,'owner',profile)).ok);
  const {id}= (await catalog('owner')).agents[0];
  const run=(who,params)=>call(path.replace('agents','assistant'),who,{requestId:randomUUID(),provider,model,prompt:'private-input',...params});
  const input={agent:id,revision:1,key:'test-only-key'};
  const responses=await Promise.all([run('member',input),run('member',input)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,429]);
  assert.ok((await run('owner',input)).ok);
  assert.ok((await run('member')).ok);
  const {runs}=await (await call(path+'&log=personal','member')).json();
  assert.deepEqual((await (await call(path+'&log=studio','member')).json()).runs,[]);
  assert.equal((await (await call(path+'&log=studio','owner')).json()).runs.length,1);
  assert.equal(runs.length,1);
  assert.equal(runs[0].tokens,19);
  assert.ok(runs[0].duration>=0);
  assert.doesNotMatch(JSON.stringify(runs),/private-|test-only-key/);
  assert.ok((await call(path,'owner',{action:'policy',hourly:0,automatic:false})).ok);
  assert.equal((await run('member')).status,429);
  const email='member@example.test';
  assert.ok((await access({action:'revoke',email})).ok);
  assert.ok((await access({action:'grant',email,role:'member'})).ok);
  assert.deepEqual((await catalog('member')).agents,[]);
  assert.equal((await run('member',input)).status,409);
});

test('Журнал API сохраняет тип ошибки, без содержимого ответа провайдера',async t=>{
  const provider='OpenAI',model='sample';
  let status;
  const {call}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider,model,key:'test'}}})},
    network:async()=>Response.json({error:{message:'confidential'}},{status})});
  for (const [code,type] of [[401,'key'],[402,'budget'],[404,'model'],[429,'limit'],[503,'failed']]) {
    status=code;
    const result=await call('/api/workspace?studio=main&view=assistant','owner',{requestId:randomUUID(),provider,model,prompt:'test'});
    assert.equal(result.status,502);
    assert.doesNotMatch(await result.text(),/confidential/);
    const {runs}=await (await call('/api/workspace?studio=main&view=agents&log=studio')).json();
    assert.ok(runs.some(r=>r.outcome===type && r.tokens===null));
    assert.doesNotMatch(JSON.stringify(runs),/confidential/);
  }
});

test('Поручение Connect · проверка версии, выбор шагов, отмена и однократное принятие',async t=>{
  const {call,write,workspace}=await setup(t);
  const card={...task,subtasks:[{id:'a',title:'Открыть форму',done:true}]};
  assert.ok((await write({...empty(),tasks:[card]},0,['tasks'])).ok);
  const base='/api/workspace?studio=main&view=';
  const jobs=base+'connect&task=task';
  const client=body=>call('/api/workspace?view=connect-client','none',body);
  const status=async()=> (await call(jobs,'member')).json();
  const create={action:'create',task:'task',prompt:'Составь план',plan:true,version:1};
  const run=async()=>{
    const job=await (await call(jobs,'member',create)).json();
    const {receipt:code}=await (await client({action:'claim',code:job.code})).json();
    assert.ok((await client({action:'start',code})).ok);
    const finish={action:'finish',code,answer:'Введение\n- ОТКРЫТЬ форму\n- Проверить ввод\n2. Сравнить\n- проверить ввод\n- '+'X'.repeat(181)};
    assert.ok((await client(finish)).ok);
    assert.ok((await client(finish)).ok);
    return status();
  };
  const submit=(job,who='member',current=card,revision=1)=>call(base+'task',who,{action:'update',revision,
    task:{...current,subtasks:[...current.subtasks,{title:'Сравнить',id:job.id+':1',done:false}]},
    review:{id:job.id,indices:[1],version:job.review.version}});
  const rejected=await run();
  assert.ok((await call(jobs,'member',{action:'cancel',id:rejected.id,state:'done',reject:true})).ok);
  assert.equal((await status()).history[0].state,'rejected');
  assert.equal((await submit(rejected)).status,409);
  const result=await run();
  assert.deepEqual(result.review.choices,['Проверить ввод','Сравнить']);
  assert.equal((await submit(result,'admin')).status,409);
  const changed={...card,title:'Новая форма'};
  assert.ok((await call(base+'task','owner',{action:'update',revision:1,task:changed})).ok);
  assert.equal((await submit(result,'member',changed,2)).status,409);
  const fresh=await status();
  assert.equal(fresh.review.changed,true);
  const saves=await Promise.all([submit(fresh,'member',changed,2),submit(fresh,'member',changed,2)]);
  assert.deepEqual(saves.map(r=>r.status).sort(),[200,409]);
  assert.equal((await status()).history[0].state,'accepted');
  const log=(await (await call(base+'plan-journal&task=task','viewer')).json()).entries;
  assert.deepEqual(log.map(item=>item.decision),['accepted','rejected']);
  assert.equal(log[0].steps,1);
  assert.match(log[0].author,/Участник/);
  assert.doesNotMatch(JSON.stringify(log),/example.test|Сравнить|Введение|Открыть форму/);
  const saved=(await (await workspace()).json()).data.tasks[0];
  assert.equal(saved.owner,card.owner);
  assert.equal(saved.title,changed.title);
  assert.deepEqual(saved.subtasks.map(s=>s.title),['Открыть форму','Сравнить']);
});

test('План API · один запрос, восстановление ответа, принятие и защита от повтора',async t=>{
  const provider='OpenAI',model='sample';
  let calls=0;
  const {call,write,workspace,db}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider,model,key:'test'}}})},
    network:async()=>{calls++;return Response.json({choices:[{message:{content:'- Проверить форму\n- Проверить пароль'}}],usage:{total_tokens:7}});}});
  await write({...empty(),tasks:[task]},0,['tasks']);
  const base='/api/workspace?studio=main&view=';
  const status=async who=>(await call(base+'connect&task=task',who)).json();
  const input={plan:{id:randomUUID(),task:'task',version:1},provider,model,prompt:'private-prompt'};
  const send=(data=input,who='member')=>call(base+'assistant',who,data);
  assert.equal((await send(input,'viewer')).status,403);
  assert.equal((await send({...input,plan:{...input.plan,task:'missing'}})).status,409);
  const responses=await Promise.all([send(),send()]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  assert.equal((await status('admin')).state,'empty');
  const job=await status('member');
  assert.equal(job.api,true);
  assert.equal(job.state,'done');
  assert.deepEqual(job.review.choices,['Проверить форму','Проверить пароль']);
  assert.equal((await db.prepare("SELECT prompt FROM studio_connect WHERE id=?").bind(job.id).first()).prompt,null);
  assert.ok((await call(base+'task','member',{action:'update',revision:1,task:{...task,
    subtasks:[{title:'Проверить пароль',id:job.id+':1',done:false}]},review:{id:job.id,indices:[1],version:job.review.version}})).ok);
  const history=(await status('member')).history;
  assert.equal(history[0].state,'accepted');
  assert.equal(history[0].tokens,7);
  assert.equal(history[0].model,model);
  assert.doesNotMatch(JSON.stringify(history),/private-prompt|Проверить пароль/);
  assert.equal((await send({...input,plan:{...input.plan,version:2}})).status,409);
  assert.equal((await status('member')).state,'empty');
  assert.equal((await (await workspace()).json()).data.tasks[0].subtasks.length,1);
  assert.equal(calls,1);
});

test('Личный агент API · отмена во время запроса не возвращает поздний ответ',async t=>{
  const provider='Claude',model='sample';
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  let calls=0;
  const {call,write}=await setup(t,{network:async()=>{
    calls++; started.resolve();
    await release.promise;
    return Response.json({content:[{type:'text',text:'- Личный результат'}]});
  }});
  await write({...empty(),tasks:[task]},0,['tasks']);
  const base='/api/workspace?studio=main&view=';
  const status=async()=> (await call(base+'connect&task=task','member')).json();
  await call(base+'agents','member',{revision:0,personal:true,name:'Тест',connection:provider,personalModel:model,persona:'Проверка',enabled:true,managersOnly:false});
  const agent=(await (await call(base+'agents','member')).json()).agents[0];
  const input={plan:{id:randomUUID(),task:'task',version:1},provider,model,prompt:'secret',key:'test-only-key',agent:agent.id,revision:1};
  const pending=call(base+'assistant','member',input);
  await started.promise;
  const job=await status();
  assert.equal(job.state,'claimed');
  assert.equal(job.agent,agent.id);
  assert.doesNotMatch(JSON.stringify(job),/secret|test-only-key/);
  const cancel={action:'cancel',task:'task',api:true,id:job.id,state:'claimed'};
  assert.equal((await call(base+'connect','owner',cancel)).status,409);
  assert.ok((await call(base+'connect','member',cancel)).ok);
  release.resolve();
  assert.equal((await pending).status,409);
  const final=await status();
  assert.equal(final.state,'empty');
  assert.equal(final.history[0].state,'cancelled');
  const journal=await (await call(base+'plan-journal&task=task','owner')).json();
  assert.equal(journal.entries.length,1);
  assert.equal(journal.entries[0].decision,'cancelled');
  assert.equal(journal.entries[0].version,1);
  assert.equal(journal.entries[0].executor,'Личный агент · API');
  assert.doesNotMatch(JSON.stringify(journal),/secret|test-only-key|Тест|Личный результат/);
  assert.equal((await call(base+'assistant','member',input)).status,409);
  assert.equal(calls,1);
});

test('Поручение API · конфликт версии до оплаты и безопасная ошибка провайдера',async t=>{
  const provider='OpenAI',model='sample';
  let calls=0;
  const {call,write}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider,model,key:'test'}}})},
    network:async()=>{calls++;return Response.json({error:{message:'confidential'}},{status:429});}});
  const base='/api/workspace?studio=main&view=';
  await write({...empty(),tasks:[task]},0,['tasks']);
  await call(base+'task','owner',{action:'update',revision:1,task:{...task,title:'Новое название'}});
  const data={provider,model,prompt:'private',plan:{id:randomUUID(),task:'task',version:1}};
  const send=()=>call(base+'assistant','member',data);
  assert.equal((await send()).status,409);
  assert.equal(calls,0);
  data.plan.version=2;
  assert.equal((await send()).status,502);
  const job=await (await call(base+'connect&task=task','member')).json();
  assert.equal(job.state,'error');
  assert.equal(job.outcome,'limit');
  assert.equal(job.answer,null);
  assert.doesNotMatch(JSON.stringify(job),/confidential|private/);
  assert.equal((await send()).status,409);
  assert.equal(calls,1);
});

test('Поля плана и командный журнал · выбор, проверка источника и приватность',async t=>{
  const provider='OpenAI',model='sample';
  const {call,write,workspace,access}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider,model,key:'test'}}})},
    network:async()=>Response.json({usage:{total_tokens:16},choices:[{message:{content:
      'Название: Новое название\nОписание: Личное предложение\nПредложение: мусор\nПриоритет: Высокий\nИсполнитель: Чужой'}}]})});
  const base='/api/workspace?studio=main&view=';
  await write({...empty(),tasks:[task]},0,['tasks']);
  const input={plan:{id:randomUUID(),task:'task',version:1},provider,model,prompt:'private-prompt'};
  assert.ok((await call(base+'assistant','member',input)).ok);
  const job=await (await call(base+'connect&task=task','member')).json();
  assert.deepEqual(Object.keys(job.review.fields),['title','description','priority']);
  assert.deepEqual(job.review.fields.priority,{before:'normal',after:'high'});
  const journal=who=>call(base+'plan-journal&task=task',who);
  assert.equal((await journal('stranger')).status,403);
  const accept=(fields,priority)=>call(base+'task','member',{action:'update',revision:1,task:{...task,priority},
    review:{id:job.id,indices:[],fields,version:job.review.version}});
  assert.equal((await accept(['owner'],'high')).status,409);
  assert.equal((await accept(['priority'],'low')).status,409);
  assert.deepEqual((await (await journal('viewer')).json()).entries,[]);
  assert.ok((await accept(['priority'],'high')).ok);
  const saved=(await (await workspace()).json()).data.tasks[0];
  assert.equal(saved.priority,'high');
  assert.equal(saved.title,task.title);
  assert.equal(saved.owner,task.owner);
  const log=(await (await journal('viewer')).json()).entries;
  assert.equal(log.length,1);
  assert.deepEqual(log[0].fields,['priority']);
  assert.equal(log[0].tokens,16);
  assert.equal(log[0].revision,2);
  assert.equal(log[0].steps,0);
  assert.equal((await (await journal('member')).json()).entries[0].author,'Ты');
  assert.doesNotMatch(JSON.stringify(log),/private-prompt|Личное предложение|Новое название|example.test/);
  assert.ok((await access({action:'modules',hiddenModules:['tasks']})).ok);
  assert.equal((await journal('viewer')).status,403);
});

test('Предложение не может перезаписать поле с живой связью',async t=>{
  const provider='OpenAI',model='sample';
  const {call,write,workspace}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider,model,key:'test'}}})},
    network:async()=>Response.json({choices:[{message:{content:'Описание: Не перезаписывать'}}]})});
  const base='/api/workspace?studio=main&view=';
  const linkRules=[{id:'idea-task',name:'Связать',from:'ideas',to:'tasks',fields:[{from:'description',to:'description',mode:'live'}]}];
  const recordLinks=[{rule:'idea-task',from:{module:'ideas',id:idea.id},to:{module:'tasks',id:task.id}}];
  assert.ok((await write({...empty(),tasks:[task],ideas:[idea],linkRules,recordLinks},0,['tasks','ideas'])).ok);
  const input={plan:{id:randomUUID(),task:'task',version:1},provider,model,prompt:'План'};
  assert.ok((await call(base+'assistant','member',input)).ok);
  const job=await (await call(base+'connect&task=task','member')).json();
  const result=await call(base+'task','member',{action:'update',revision:1,task:{...task,description:'Не перезаписывать'},
    review:{id:job.id,indices:[],fields:['description'],version:job.review.version}});
  assert.equal(result.status,409);
  assert.equal((await (await workspace()).json()).revision,1);
});

test('Документы · личные версии, поиск, ссылки, права и независимый перенос общей копии',async t=>{
  const {call,access,write,workspace,db}=await setup(t);
  const api='/api/workspace?studio=main&view=documents';
  const save=(value,role='member')=>call(api,role,value);
  const draft={version:0,title:'Личная заметка',body:'секрет черновика',folder:'Личное/Планы',personal:true};
  const created=await save(draft);
  assert.equal(created.status,200);
  const {id}=await created.json();
  const link=api+'&id='+id;
  assert.equal((await call(link,'member')).status,200);
  for (const role of ['owner','admin','viewer']) {
    assert.equal((await call(link+'&version=1',role)).status,404);
    assert.deepEqual((await (await call(api,role)).json()).documents,[]);
    assert.deepEqual((await (await call(api+'&q=секрет',role)).json()).documents,[]);
    assert.equal((await save({...draft,id,version:1},role)).status,role==='viewer'?403:404);
  }
  assert.equal((await call(link,'stranger')).status,403);
  const listed=await (await call(api+'&q=СЕКРЕТ','member')).json();
  assert.equal(listed.documents[0].id,id);
  const shared={title:'План',body:'- [ ] Проверить',folder:'Команда'};
  assert.equal((await save({...shared,personal:false,id,version:1})).status,400);
  const copy=await (await save({...shared,personal:false,version:0})).json();
  assert.notEqual(copy.id,id);
  const read=async (role,studio='main')=>(await call(api.replace('main',studio)+'&id='+copy.id,role)).json();
  assert.equal((await read('viewer')).history.length,1);
  const edit={...shared,id:copy.id,version:1,body:'Обновление'};
  assert.equal((await save(edit,'viewer')).status,403);
  assert.equal((await save(edit,'admin')).status,200);
  assert.equal((await save(edit)).status,409);
  assert.equal((await save({id:copy.id,version:2,restore:1})).status,200);
  const result=await read('owner');
  assert.equal(result.document.body,shared.body);
  assert.deepEqual(result.history.map(row=>row.version),[3,2,1]);
  assert.ok(result.history.every(row=>row.author && row.created));
  const links=doc=>[{rule:'document-reference',from:{module:'documents',id:doc},to:{module:'projects',id:project.id}}];
  const data={...empty(),projects:[project],recordLinks:links(id)};
  assert.equal((await write(data)).status,400);
  data.recordLinks=links(copy.id);
  assert.ok((await write(data)).ok);
  assert.ok((await access({action:'modules',hiddenModules:['documents']})).ok);
  assert.equal((await call(api,'member')).status,403);
  assert.equal((await save(draft)).status,403);
  assert.ok((await access({action:'modules',hiddenModules:[]})).ok);
  assert.equal((await read('viewer')).document.version,3);
  const {gunzipSync}=await import('node:zlib');
  const raw=Buffer.from(await (await call(archivePath)).arrayBuffer());
  const text=gunzipSync(raw).toString();
  assert.ok(!text.includes(id) && !text.includes(draft.body) && !text.includes(draft.title));
  assert.equal(JSON.parse(text).content.documents.length,3);
  const restored=await upload(call,raw);
  assert.equal(restored.status,201);
  const target=(await restored.json()).studio.id;
  assert.deepEqual(await read('owner',target),result);
  assert.deepEqual((await (await workspace('owner',target)).json()).data.recordLinks,data.recordLinks);
  assert.ok((await access({action:'archive'},'owner',target)).ok);
  assert.ok((await access({action:'purge',confirmName:'Restored'},'owner',target)).ok);
  const remaining=await db.prepare('SELECT count(*) AS total FROM studio_documents WHERE studio_id=?').bind(target).first();
  assert.equal(remaining.total,0);
  assert.equal((await read('owner')).document.version,3);
});

test('1.4 · навыки, бюджет, MCP, версии, отзыв, согласие и обсуждение',async t=>{
  const calls=[];
  const config={...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider:'OpenRouter',model:'fake',key:'test-only'}}})};
  const {call,access}=await setup(t,{env:config,network:async(url,request)=>{
    calls.push(JSON.parse(request.body));
    return Response.json({choices:[{message:{content:'Новый текст'}}],usage:{cost:0.002}});
  }});
  const path='/api/workspace?studio=main&view=';
  const ask=(body,who='owner')=>call(path+'skills',who,body);
  const doc=async personal=>(await (await call(path+'documents','owner',{version:0,title:'Текст',body:'До исходник после',folder:'',personal})).json()).id;
  const shared=await doc(false),privateId=await doc(true);
  const profile={revision:0,persona:'Редактор',name:'Ася',connection:'default',enabled:true,managersOnly:true};
  assert.ok((await call(path+'agents','owner',profile)).ok);
  const agent=(await (await call(path+'agents')).json()).agents[0].id;
  const draft={action:'save',name:'Ревью',instruction:'Сократи',version:0,agent,sources:[shared],suggest:true};
  assert.equal((await ask({...draft,sources:[privateId]})).status,409);
  const key=await (await ask(draft)).json();
  assert.equal(key.version,1);
  const rpc=async(method,uri,who='owner')=>(await call(path+'mcp&skill='+key.id+'&version=1',who,{method,params:{uri},jsonrpc:'2.0',id:1},'POST')).json();
  const uri='yatam://documents/'+shared;
  assert.ok((await rpc('initialize')).result.capabilities.resources);
  assert.equal((await rpc('resources/list')).result.resources.length,1);
  assert.ok((await rpc('tools/call')).error);
  assert.ok((await rpc('resources/read',uri,'member')).error);
  assert.ok((await rpc('resources/read','yatam://documents/'+privateId)).error);
  assert.equal((await rpc('resources/read',uri)).result.contents[0].text,'До исходник после');
  assert.ok((await ask({...key,action:'publish'})).ok);
  const team=await (await ask(undefined,'member')).json();
  assert.deepEqual(Object.keys(team.templates[0]).sort(),['id','instruction','name']);
  assert.deepEqual(team.versions,[]);
  assert.equal((await ask(draft,'member')).status,409);
  assert.equal((await ask(undefined,'viewer')).status,403);
  const question={...key,question:'Перепиши',expected:['новый','цель']};
  const preview=async input=>{
    const {digest,nonce,preview}=await (await ask({...input,action:'preview'})).json();
    assert.equal(preview.payer,'Бюджет студии');
    return {...input,digest,nonce,action:'run'};
  };
  const testRun=await preview(question);
  assert.equal(calls.length,0);
  assert.equal((await ask({...testRun,question:'Другая задача'})).status,409);
  const result=await (await ask(testRun)).json();
  assert.deepEqual(result.hits,[true,false]);
  assert.equal(result.cost,0.002);
  assert.ok((await ask({action:'accept',result:result.id})).ok);
  assert.ok(!(await ask(testRun)).ok);
  assert.equal(calls.length,1);
  assert.equal((await (await ask()).json()).results[0].accepted,1);
  const fragment={id:shared,start:3,text:'исходник',version:1};
  const review=await preview({...question,fragment});
  const answer=await (await ask(review)).json();
  assert.doesNotMatch(calls.at(-1).messages.at(-1).content,/после/);
  const discussion=await (await call(path+'skills&document='+shared,'member')).json();
  assert.equal(discussion.discussion[0].proposal,'Новый текст');
  const inbox=async()=> (await (await call(path+'desk&day=2026-12-14','member')).json()).items;
  assert.equal((await inbox())[0].route,'documents/'+shared+'/discussion');
  const apply={action:'apply',result:answer.id};
  assert.ok((await ask(apply,'member')).ok);
  assert.deepEqual(await inbox(),[]);
  assert.equal((await ask(apply)).status,409);
  const read=async()=> (await (await call(path+'documents&id='+shared)).json()).document;
  assert.equal((await read()).body,'До Новый текст после');
  assert.equal((await ask(review)).status,409);
  const waiting=await preview(question);
  const second=await (await ask({...draft,...key,instruction:'Теперь иначе',sources:[],suggest:false})).json();
  assert.equal((await ask(waiting)).status,409);
  assert.ok((await rpc('resources/read',uri)).error);
  assert.ok((await ask({...second,action:'restore',restore:1})).ok);
  const recovered=(await (await ask()).json()).versions[0];
  assert.equal(recovered.instruction,draft.instruction);
  assert.deepEqual(recovered.sources,[]);
  assert.equal(recovered.suggest,0);
  assert.ok((await access({action:'modules',hiddenModules:['skills']})).ok);
  assert.equal((await ask()).status,403);
  assert.equal(calls.length,2);
});

test('1.4 · ротация ключей без замены ревизии и без потери неподходящих записей',async t=>{
  const {rotateVault,savedKey}=await import('../server/personal-connections.mjs');
  const old='ac'.repeat(32),next='bd'.repeat(32);
  const {db,call}=await setup(t,{env:{...env,AI_VAULT_KEY:old},network:async()=>Response.json({data:[{id:'test'}]})});
  for (const role of ['owner','member','admin']) assert.ok((await call('/api/profile?view=connections',role,
    {action:'save',provider:'Kimi',key:'fake-'+role,revision:null})).ok);
  const {results}=await db.prepare('SELECT * FROM personal_connections ORDER BY user_id').all();
  const config={DB:db,AI_VAULT_KEY:next,AI_VAULT_PREVIOUS_KEY:old};
  const key=(row,e=config)=>savedKey(e,row.user_id,row.provider,row.revision);
  assert.equal(await key(results[0]),'fake-admin');
  await db.prepare("UPDATE personal_connections SET sealed='broken' WHERE user_id=?").bind(results[2].user_id).run();
  assert.deepEqual(await rotateVault(config),{current:1,migrated:1,failed:1});
  assert.equal(await key(results[1],{DB:db,AI_VAULT_KEY:next}),'fake-member');
  assert.equal(await key(results[1],{DB:db,AI_VAULT_KEY:old}),null);
  assert.deepEqual(await rotateVault(config),{current:2,migrated:0,failed:1});
  assert.equal((await db.prepare('SELECT sealed FROM personal_connections WHERE user_id=?').bind(results[2].user_id).first()).sealed,'broken');
});

test('1.4 · копия с личной моделью расходует только ключ получателя',async t=>{
  const auth=[];
  const config={...env,AI_VAULT_KEY:'ca'.repeat(32),AI_CONNECTIONS:JSON.stringify({main:{default:{provider:'OpenAI',model:'fake',key:'studio'}}})};
  const {call}=await setup(t,{env:config,network:async(url,request)=>{
    if (url.endsWith('/models')) return Response.json({data:[{id:'sample'}]});
    auth.push(request.headers.Authorization);
    return Response.json({choices:[{message:{content:'Ответ'}}]});
  }});
  const path='/api/workspace?studio=main&view=';
  const ask=(body,who='member')=>call(path+'skills',who,body);
  await call(path+'agents','owner',{revision:0,persona:'Редактор',name:'Ася',connection:'default',enabled:true,managersOnly:false});
  const agent=(await (await call(path+'agents','member')).json()).agents[0].id;
  const draft={action:'save',version:0,name:'Редактура',instruction:'Сократи',agent,sources:[],suggest:false,provider:'Kimi',model:'sample'};
  const save=who=>call('/api/profile?view=connections',who,{action:'save',provider:'Kimi',key:'fake-'+who,revision:null});
  await save('owner');
  const key=await (await ask(draft,'owner')).json();
  assert.ok((await ask({...key,action:'publish'},'owner')).ok);
  const {name,instruction}= (await (await ask()).json()).templates[0];
  assert.ok(!(await ask(draft)).ok);
  await save('member');
  const copy=await (await ask({...draft,name,instruction})).json();
  const task={...copy,question:'Перепиши'};
  const {preview,nonce,digest}=await (await ask({...task,action:'preview'})).json();
  assert.equal(preview.payer,'Личное подключение');
  assert.equal(auth.length,0);
  assert.ok((await ask({...task,nonce,digest,action:'run'})).ok);
  assert.deepEqual(auth,['Bearer fake-member']);
});

const flowPath='/api/workspace?studio=main&view=flows';
const flowDraft={trigger:'week',weekday:1,project:'project',seconds:20,steps:2,share:true,calls:0,usd:0,
  output:'document',team:['local','local'],action:'create'};
async function flowSetup(t,network=async()=>assert.fail('unexpected API')) {
  const config={...env,CRON_SECRET:'test',AI_CONNECTIONS:JSON.stringify({main:{default:{provider:'OpenRouter',model:'test',key:'test'}}})};
  const context=await setup(t,{env:config,network});
  const {db,call,write}=context;
  const seed={...task,subtasks:[{id:'one',title:'Тест',done:false}]};
  assert.ok((await write({...empty(),projects:[project],tasks:[seed]},0,['tasks','projects'])).ok);
  const api=(body,who='owner')=>call(flowPath,who,body);
  const list=async()=> (await (await api()).json()).items;
  const due=async()=>db.prepare("UPDATE flows SET next=1 WHERE next IS NOT NULL").run();
  const cron=()=>call('/api/health','owner',null,'GET',{Authorization:'Bearer test'});
  return {...context,seed,api,list,due,cron};
}

test('1.5 · согласие, расписание, повтор события и публикация документа',async t=>{
  const {db,call,api,list,due,cron}=await flowSetup(t);
  for (const role of ['admin','viewer','member']) assert.equal((await api(flowDraft,role)).status,403);
  const preview=await (await api({...flowDraft,action:'preview'})).json();
  assert.match(preview.sample,/Проверить форму/);
  assert.equal(new Date(preview.next).getUTCDay(),1);
  assert.equal(new Date(preview.next).getUTCHours(),6);
  assert.deepEqual(await list(),[]);
  assert.ok(!(await api({...flowDraft,share:false})).ok);
  assert.ok((await api(flowDraft)).ok);
  await due();
  await Promise.all([cron(),cron()]);
  const [item]=await list();
  assert.equal(item.status,'draft');
  assert.equal((await db.prepare('SELECT count(*) n FROM flow_runs').first()).n,1);
  assert.equal((await db.prepare('SELECT count(*) n FROM studio_documents').first()).n,0);
  const drafts=async who=>(await (await call('/api/workspace?studio=main&view=desk&day=2026-12-14',who)).json()).items;
  assert.equal((await drafts('owner'))[0].route,'flows/'+item.run);
  assert.deepEqual(await drafts('member'),[]);
  const publish={action:'publish',id:item.run};
  assert.ok((await api(publish)).ok);
  assert.equal((await api(publish)).status,409);
  assert.deepEqual(await drafts('owner'),[]);
  assert.equal((await db.prepare('SELECT body FROM studio_documents').first()).body,item.body);
  for (const action of ['pause','resume','stop']) assert.ok((await api({id:item.id,action})).ok);
  assert.equal((await api({id:item.id,action:'resume'})).status,409);
});

test('1.5 · новое сообщение, завершение шагов, публикация задачи и отмена ожидания',async t=>{
  const {api,list,call,seed,workspace}=await flowSetup(t);
  const path='/api/workspace?studio=main&view=';
  const reply=()=>call(path+'task-comments&task=task','member',{clientId:randomUUID(),body:'Личный текст'});
  const check=()=>api({action:'check'});
  const start=trigger=>api({...flowDraft,trigger,task:'task',output:'task'});
  assert.ok((await reply()).ok);
  await start('reply');
  await start('steps');
  await check();
  assert.ok((await list()).every(r=>!r.run));
  await reply();
  await check();
  const first=(await list()).find(r=>r.config.trigger==='reply');
  assert.equal(first.state,'done');
  assert.doesNotMatch(first.body,/Личный текст/);
  assert.ok((await api({action:'publish',id:first.run})).ok);
  assert.equal((await api({action:'publish',id:first.run})).status,409);
  const update=async task=>call(path+'task','owner',{action:'update',revision:(await (await workspace()).json()).revision,task});
  assert.ok((await update({...seed,subtasks:[{...seed.subtasks[0],done:true}]})).ok);
  await check();
  assert.ok((await list()).every(r=>r.state==='done'));
  await start('reply');
  assert.ok((await update({...seed,stage:'done'})).ok);
  assert.equal((await list())[0].state,'closed');
  assert.equal((await (await workspace()).json()).data.tasks.length,2);
});

test('1.5 · агентам доступны только свои данные, бюджет, сбой и отзыв прерывают цепочку',async t=>{
  const sent=[];
  let mode='ok',revoke;
  const {api,call,due,cron,list,access}=await flowSetup(t,async(url,request)=>{
    sent.push(JSON.parse(request.body).messages.at(-1).content);
    if (mode==='revoke') await revoke();
    if (mode==='incomplete') return Response.json({usage:{cost:0.02}});
    if (mode==='error') return new Response('',{status:500});
    return Response.json({choices:[{message:{content:'Вывод'}}],usage:{cost:0.01}});
  });
  const agent=body=>call('/api/workspace?studio=main&view=agents','owner',body);
  await agent({action:'policy',hourly:25,automatic:true});
  for (const name of ['Аналитик','Редактор']) await agent({name,persona:name,revision:0,connection:'default',enabled:true,managersOnly:false});
  const team=(await (await agent()).json()).agents.map(a=>a.id);
  const make=async usd=>{
    const draft={...flowDraft,team,calls:2,usd,requestId:randomUUID()};
    const {config}=await (await api({...draft,action:'preview'})).json();
    const created=await api({...draft,approved:config});
    assert.ok(created.ok);
    const {id}=await created.json();
    await due();
    await cron();
    const row=(await list()).find(r=>r.id===id);
    await api({action:'stop',id});
    return row;
  };
  assert.equal((await make(1)).status,'draft');
  assert.match(sent[0],/Проверить форму/);
  assert.doesNotMatch(sent[1],/Проверить форму/);
  assert.match(sent[1],/Вывод/);
  assert.equal((await make(0.01)).state,'paused');
  assert.equal(sent.length,3);
  await agent({action:'policy',hourly:0,automatic:true});
  const blocked=await make(1);
  assert.equal(blocked.calls,0);
  assert.equal(blocked.cost,0);
  assert.equal(sent.length,3);
  await agent({action:'policy',hourly:25,automatic:true});
  mode='incomplete';
  const incomplete=await make(1);
  assert.equal(incomplete.status,'review');
  assert.equal(incomplete.cost,0.02);
  assert.equal(incomplete.calls,1);
  mode='error';
  assert.equal((await make(1)).status,'review');
  mode='revoke';
  revoke=()=>access({action:'modules',hiddenModules:['documents']});
  assert.equal((await make(1)).state,'paused');
  assert.equal(sent.length,6);
});

test('1.5 · остановка во время запроса, таймаут и повтор создания',async t=>{
  let hook,requests=0;
  const {api,call,due,cron,list}=await flowSetup(t,async()=>{
    requests++;
    await hook();
    return Response.json({choices:[{message:{content:'Поздний ответ'}}],usage:{cost:0.01}});
  });
  const agent=body=>call('/api/workspace?studio=main&view=agents','owner',body);
  await agent({action:'policy',hourly:10,automatic:true});
  await agent({name:'Исполнитель',persona:'Анализ',revision:0,connection:'default',enabled:true,managersOnly:false});
  const first=(await (await agent()).json()).agents[0].id;
  const draft={...flowDraft,team:[first,first],calls:2,usd:1,requestId:randomUUID()};
  assert.equal((await api(draft)).status,409);
  draft.approved=(await (await api({...draft,action:'preview'})).json()).config;
  assert.equal((await api({...draft,requestId:undefined})).status,409);
  assert.equal((await api({...draft,usd:2})).status,409);
  const {id}=await (await api(draft)).json();
  assert.equal((await api(draft)).status,409);
  hook=async()=>assert.ok((await api({action:'stop',id})).ok);
  await due();
  await cron();
  const [stopped]=await list();
  assert.equal(stopped.state,'stopped');
  assert.equal(stopped.body,null);
  assert.equal(requests,1);
  hook=()=>new Promise(resolve=>setTimeout(resolve,1100));
  const slow={...draft,seconds:1,requestId:randomUUID()};
  slow.approved=(await (await api({...slow,action:'preview'})).json()).config;
  assert.ok((await api(slow)).ok);
  await due();
  await cron();
  const [late]=await list();
  assert.equal(late.state,'paused');
  assert.equal(late.status,'review');
  assert.match(late.note,/Время/);
  assert.equal(requests,2);
  assert.equal((await api({action:'publish',id:late.run})).status,409);
});

test('1.6 · входящие, повтор сообщения, чтение, личные приоритеты, отключение источника',async t=>{
  const {call,write,access}=await setup(t);
  const people=(await (await call('/api/access?studio=main&view=task-assignees')).json()).assignees;
  const person=people.find(p=>p.name==='Участник');
  const assigned={...task,assigneeId:person.id,due:'2026-12-14'};
  assert.ok((await write({...empty(),projects:[project],tasks:[assigned]},0,['tasks','projects'])).ok);
  const endpoint='/api/workspace?studio=main&view=desk&day=2026-12-14';
  const ask=(body,who='member')=>call(endpoint,who,body);
  const read=async who=>(await ask(undefined,who)).json();
  const comment=body=>call('/api/workspace?studio=main&view=task-comments&task=task','owner',body);
  const mention={clientId:randomUUID(),body:'@Участник проверь'};
  await comment(mention);
  await comment(mention);
  const {items}=await read();
  assert.equal(items.length,1);
  assert.deepEqual(Object.keys(items[0].events).sort(),['assigned','due','mention']);
  assert.equal((await read('admin')).items.length,0);
  assert.ok((await ask({kind:'seen',key:items[0].key,stamp:items[0].stamp})).ok);
  assert.equal((await read()).items[0].read,true);
  await comment({clientId:randomUUID(),body:'Ответ'});
  const [item]=(await read()).items;
  assert.ok(item.events.reply && !item.read);
  await ask({kind:'mute',key:'reply',stamp:'1'});
  assert.equal((await read()).items[0].events.reply,undefined);
  await ask({kind:'focus',key:'task',stamp:'2026-12-14'});
  assert.deepEqual((await read()).focus,['task']);
  assert.deepEqual((await read('owner')).focus,[]);
  assert.deepEqual((await (await call(endpoint.replace('12-14','12-15'),'member')).json()).focus,[]);
  await access({action:'modules',hiddenModules:['tasks']});
  assert.deepEqual((await read()).items,[]);
  assert.equal((await ask(null,'stranger')).status,403);
});

test('1.6 · PR и проверки коммита не меняют задачу, ошибки API сохраняют контекст',async t=>{
  const sha='a'.repeat(40);
  const {call,write,workspace,access}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider:'OpenRouter',model:'test',key:'test'}}})},network:async url=>{
    if (url.endsWith('chat/completions')) return new Response('',{status:500});
    if (url.endsWith('/pulls/7')) return Response.json({state:'closed',number:7,head:{sha}});
    if (url.includes('/check-runs')) return Response.json({total_count:1,check_runs:[{status:'completed',conclusion:'success'}]});
    if (url.endsWith('/commits/'+sha)) return Response.json({sha});
    return Response.json({full_name:'owner/repo',private:false});
  }});
  await write({...empty(),projects:[{...project,githubRepository:'owner/repo'}],tasks:[{...task,pullRef:'7',commitRef:sha,refRepo:'owner/repo'}]},0,['projects','tasks']);
  const path='/api/project-github?studio=main&project=project&ref=';
  assert.equal((await (await call(path+'pull/7')).json()).status,'closed');
  assert.equal((await (await call(path+'commit/'+sha)).json()).state,'passed');
  assert.equal((await call(path+'other/7')).status,400);
  assert.equal((await (await workspace()).json()).data.tasks[0].stage,'todo');
  const api='/api/workspace?studio=main&view=';
  assert.equal((await call(api+'assistant','owner',{requestId:randomUUID(),source:'task',provider:'OpenRouter',model:'test',prompt:'Тест'})).status,502);
  const log=async()=> (await (await call(api+'agents&log=studio')).json()).runs[0];
  const row=await log();
  assert.equal(row.task,'task');
  assert.equal(row.project,'project');
  assert.equal(row.cost,null);
  assert.ok((await (await call(api+'desk&day=2026-12-14')).json()).items[0].events.error);
  await access({action:'modules',hiddenModules:['projects','tasks']});
  assert.equal((await call(path+'pull/7')).status,403);
  assert.equal((await log()).task,null);
  assert.equal((await log()).project,null);
});

test('1.7 · PR, сборка по SHA слияния, безопасные ссылки и отзыв проекта',async t=>{
  const head='a'.repeat(40),sha='b'.repeat(40),live='c'.repeat(40),calls=[];
  const production={...env,VERCEL_ENV:'production',VERCEL_GIT_REPO_OWNER:'owner',VERCEL_GIT_REPO_SLUG:'repo',VERCEL_GIT_COMMIT_SHA:live,VERCEL_URL:'release.vercel.app'};
  const {call,write,access,workspace}=await setup(t,{env:production,network:async(url,options)=>{
    calls.push(url);
    assert.equal(options.headers.Authorization,undefined);
    let response;
    if (url.endsWith('owner/repo')) response={full_name:'owner/repo',private:false};
    if (url.endsWith('/pulls/7')) response={state:'closed',number:7,merged_at:'2026-12-14',head:{sha:head},merge_commit_sha:sha};
    if (url.endsWith('/commits/'+head)) response={sha:head};
    if (url.endsWith('/commits/'+live)) response={sha:live};
    if (url.includes('/commits/'+head+'/check-runs')) response={total_count:1,check_runs:[{status:'completed',conclusion:'success'}]};
    if (url.includes('deployments?sha='+sha)) response=[{id:12,sha,environment:'Production',creator:{login:'vercel[bot]'}}];
    if (url.includes('/deployments/12/statuses')) response=[{state:'success',environment_url:'https://demo.vercel.app/?token=private'}];
    if (url.endsWith('/commits/'+sha+'/status')) response={statuses:[{context:'Vercel',state:'success',target_url:'https://vercel.com/team/app/deploy'}]};
    if (url.endsWith('/commits/'+head+'/status')) response={statuses:[{context:'Vercel',state:'success',target_url:'https://vercel.com.evil.example/a'}]};
    return Response.json(response ?? []);
  }});
  await write({...empty(),projects:[{...project,githubRepository:'owner/repo'}],tasks:[{...task,pullRef:'7',refRepo:'owner/repo'}]},0,['projects','tasks']);
  const path='/api/project-github?studio=main&project=project&ref=';
  const pr=await (await call(path+'pull/7')).json();
  assert.equal(pr.status,'merged');
  assert.equal(pr.state,'passed');
  assert.deepEqual(pr.deployment,{state:'success',sha,environment:'Production',site:'https://demo.vercel.app',details:'https://vercel.com/team/app/deploy'});
  const other=await (await call(path+'commit/'+head)).json();
  assert.equal(other.deployment.site,null);
  assert.equal(other.deployment.details,null);
  assert.equal(other.deployment.state,'unknown');
  const current=await (await call(path+'commit/'+live)).json();
  assert.equal(current.deployment.site,'https://release.vercel.app');
  assert.equal((await (await workspace()).json()).data.tasks[0].stage,'todo');
  const before=calls.length;
  await access({action:'modules',hiddenModules:['projects']});
  assert.equal((await call(path+'pull/7')).status,403);
  assert.equal(calls.length,before);
});

test('GitHub · смена репозитория и отключение задач во время загрузки',async t=>{
  const sha='a'.repeat(40);
  const {call,write,access}=await setup(t,{network:async url=>{
    if (url.endsWith('owner/repo')) {
      assert.ok((await link('owner/next',1)).ok);
      return Response.json({full_name:'owner/repo',private:false});
    }
    if (url.endsWith('owner/next')) return Response.json({full_name:'owner/next',private:false});
    if (url.endsWith('/commits/'+sha)) {
      assert.ok((await access({action:'modules',hiddenModules:['tasks']})).ok);
      return Response.json({sha});
    }
    return Response.json([]);
  }});
  const link=(githubRepository,revision)=>write({...empty(),projects:[{...project,githubRepository}]},revision,['projects']);
  assert.ok((await link('owner/repo',0)).ok);
  const path='/api/project-github?studio=main&project=project';
  assert.equal((await call(path)).status,409);
  assert.equal((await call(path+'&ref=commit/'+sha)).status,403);
});

test('1.7 · источник GitHub через MCP, только чтение, отзыв и повторная привязка',async t=>{
  let hits=0,models=0,privateRepo=false;
  const sha='a'.repeat(40);
  const {call,write,workspace,access}=await setup(t,{env:{...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider:'OpenRouter',model:'test',key:'test'}}})},network:async(url,init)=>{
    if (url.endsWith('/chat/completions')) {
      models++;
      assert.match(init.body,/Update site/);
      return Response.json({choices:[{message:{content:'Ответ'}}],usage:{cost:0.01}});
    }
    hits++;
    assert.equal(init.headers.Authorization,undefined);
    if (url.endsWith('owner/repo')) return Response.json({full_name:'owner/repo',private:privateRepo,default_branch:'main'});
    if (url.includes('commits?')) return Response.json([{sha,commit:{message:'Update site\nDo not share',author:{name:'Hidden author'}}}]);
    if (url.endsWith('/status')) return Response.json({statuses:[{context:'Vercel',state:'pending',target_url:'https://vercel.com/team/site/abc'}]});
    return Response.json([]);
  }});
  const link=async grant=>{
    const {revision}=await (await workspace()).json();
    assert.ok((await write({...empty(),projects:[{...project,githubRepository:'owner/repo',githubMcp:grant}]},revision,['projects'])).ok);
  };
  await link(randomUUID());
  const path='/api/workspace?studio=main&view=';
  const ask=(body,who='owner')=>call(path+'skills',who,body);
  await call(path+'agents','owner',{name:'Итоги',persona:'Редактор',revision:0,connection:'default',enabled:true,managersOnly:false});
  const agent=(await (await call(path+'agents')).json()).agents[0].id;
  const {repositories}=await (await ask()).json();
  const draft={action:'save',name:'Релиз',version:0,instruction:'Подведи итоги',agent,suggest:false,sources:[repositories[0].key]};
  const skill=await (await ask(draft)).json();
  assert.equal(skill.version,1);
  const rpc=async(method,uri,who='owner')=>(await call(path+'mcp&skill='+skill.id+'&version=1',who,{method,params:{uri},jsonrpc:'2.0',id:1},'POST')).json();
  const uri=(await rpc('resources/list')).result.resources[0].uri;
  assert.ok((await rpc('tools/call',uri)).error);
  assert.ok((await rpc('resources/read',uri,'member')).error);
  assert.equal(hits,0);
  const snapshot=(await rpc('resources/read',uri)).result.contents[0];
  assert.equal(JSON.parse(snapshot.text).vercel.state,'pending');
  assert.doesNotMatch(snapshot.text,/Do not share|Hidden author/);
  const preview=async()=> {
    const input={...skill,question:'Сводка'};
    const {preview,nonce,digest}=await (await ask({...input,action:'preview'})).json();
    assert.match(preview.prompt,/Update site/);
    return {...input,action:'run',nonce,digest};
  };
  const first=await preview();
  assert.equal(models,0);
  assert.ok((await ask(first)).ok);
  const pending=await preview();
  privateRepo=true;
  assert.ok((await rpc('resources/read',uri)).error);
  privateRepo=false;
  await access({action:'modules',hiddenModules:['projects']});
  const before=hits;
  assert.ok((await rpc('resources/read',uri)).error);
  await access({action:'modules',hiddenModules:[]});
  await link(null);
  assert.equal((await ask(pending)).status,409);
  assert.ok((await rpc('resources/read',uri)).error);
  await link(randomUUID());
  assert.equal((await rpc('resources/list')).result.resources.length,0);
  assert.ok((await rpc('resources/read',uri)).error);
  assert.equal(hits,before);
  assert.equal(models,1);
});
