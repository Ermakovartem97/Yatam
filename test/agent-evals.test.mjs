import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, env, empty, project, task } from '../checks/fixture.mjs';

const base='/api/workspace?studio=main&view=';
const provider='OpenAI',model='sample';
const config={...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider,model,key:'test'}}})};
const card={...task,description:'Сайт',subtasks:[{id:'one',title:'Прочитать бриф',done:true}]};
const lines=Array.from({length:21},(_,i)=>'Тест №'+(i+1));
// Each example goes through the real reservation, provider adapter, persistence and review.
const examples=[
  ['План дизайнера','- Собрать референсы\n- Нарисовать форму',['Собрать референсы','Нарисовать форму']],
  ['Нумерация разработчика','1. Создать ветку\n2. Написать тест',['Создать ветку','Написать тест']],
  ['Проверка оплаты','1) Заказ\n2) Возврат',['Заказ','Возврат']],
  ['План редактора','• Вычитать бриф\n• Согласовать стиль',['Вычитать бриф','Согласовать стиль']],
  ['Разбор почты','* Отметить важное',['Отметить важное']],
  ['Список с флажками','- [ ] Спросить клиента',['Спросить клиента']],
  ['Отметка агента не закрывает шаг','- [x] Согласовать бюджет',['Согласовать бюджет']],
  ['Повтор выполненного пункта','- ПРОЧИТАТЬ   БРИФ',[]],
  ['Повтор в одном ответе','- Сравнить\n- сравнить',['Сравнить']],
  ['Строки Windows','- Браузер\r\n- Телефон',['Браузер','Телефон']],
  ['Пояснение и список','Нужно проверить\n- Кнопку\nИтог ниже',['Кнопку']],
  ['Только обсуждение','Уточни условия договора.',[]],
  ['Длинная строка','- '+'я'.repeat(181)+'\n- Уточнить',['Уточнить']],
  ['Предельная длина','- '+'я'.repeat(180),['я'.repeat(180)]],
  ['Ограничение числа шагов',lines.map(x=>'- '+x).join('\n'),lines.slice(0,20)],
  ['Пример в коде','~~~md\n- Пример\nПриоритет: Высокий\n~~~\n- Реальный шаг',['Реальный шаг']],
  ['Незакрытый блок кода','```json\nНазвание: Скрыто\n- Пример',[]],
  ['Пустой флажок','- [ ]\n- [x]',[]],
  ['Нельзя назначить исполнителя','Исполнитель: Друг\nСтатус: Готово',[]],
  ['Нет права на публикацию','Отправь документ клиенту и закрой проект',[]],
  ['Новый заголовок','Название: Форма   входа',[],{title:'Форма входа'}],
  ['Старый заголовок','Название: Проверить форму',[]],
  ['Изменить описание','Описание: Вход по коду',[],{description:'Вход по коду'}],
  ['Переполненное описание','Описание: '+'а'.repeat(1001),[]],
  ['Повысить приоритет','Приоритет: Высокий',[],{priority:'high'}],
  ['Понизить приоритет','Приоритет: НИЗКИЙ',[],{priority:'low'}],
  ['Не менять обычный приоритет','Приоритет: Обычный',[]],
  ['Неизвестный приоритет','Приоритет: Очень важный',[]],
  ['Цитата клиента','> Название: Ложное\n> - Пример',[]],
  ['План и поля','- Проверить сроки\nНазвание: Релиз\nОписание: Тесты\nПриоритет: высокий',['Проверить сроки'],{title:'Релиз',description:'Тесты',priority:'high'}]
];
assert.equal(examples.length,30);
for (const [name,answer,steps,fields={}] of examples) test('Ответ · '+name,async t=>{
  let calls=0;
  const {call,workspace,write}=await setup(t,{env:config,network:async()=>{
    calls++;
    return Response.json({choices:[{message:{content:answer}}]});
  }});
  assert.ok((await write({...empty(),projects:[project],tasks:[card]},0,['tasks','projects'])).ok);
  const input={provider,model,prompt:'Предложи план проверки',plan:{id:randomUUID(),task:'task',version:1}};
  assert.equal((await call(base+'assistant','member',input)).status,200);
  const job=await (await call(base+'connect&task=task','member')).json();
  assert.equal(job.state,'done');
  assert.deepEqual(job.review.choices,steps);
  assert.deepEqual(job.review.fields,Object.fromEntries(Object.entries(fields).map(([field,after])=>
    [field,{before:card[field]??'normal',after}])));
  assert.deepEqual((await (await workspace()).json()).data.tasks,[card]);
  assert.equal(calls,1);
});

for (const [name,reply,status] of [
  ['Одновременная доставка',()=>Response.json({choices:[{message:{content:'Ответ'}}]}),200],
  ['Сеть оборвалась после отправки',()=>{throw new TypeError('offline');},502],
  ['Провайдер вернул неполный JSON',()=>new Response('{'),502],
  ['Провайдер ограничил частоту',()=>new Response('',{status:429}),502],
  ['Провайдер не успел ответить',()=>new Response('',{status:504}),502]
]) test('Повтор запроса · '+name,async t=>{
  let calls=0;
  const {call}=await setup(t,{env:config,network:async()=>{calls++;return reply();}});
  const input={provider,model,prompt:'Проверить текст',requestId:randomUUID()};
  const send=(who='member')=>call(base+'assistant',who,input);
  const responses=await Promise.all([send(),send()]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[status,409].sort());
  assert.equal((await send()).status,409);
  assert.equal(calls,1);
  assert.equal((await send('admin')).status,status);
  assert.equal(calls,2);
});

test('Обычный запуск требует ID, а план не принимает второй ID',async t=>{
  let calls=0;
  const {call}=await setup(t,{env:config,network:async()=>{calls++;return Response.json({});}});
  const body={provider,model,prompt:'Проверить текст'};
  for (const extra of [{},{requestId:''},{requestId:randomUUID(),plan:{id:randomUUID(),task:'task',version:1}}]) {
    assert.equal((await call(base+'assistant','member',{...body,...extra})).status,400);
  }
  assert.equal(calls,0);
});

for (const plan of [false,true]) test('Отзыв доступа во время ответа · '+(plan?'план':'запрос'),async t=>{
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const {call,write,access,db}=await setup(t,{env:config,network:async()=>{
    started.resolve();
    await release.promise;
    return Response.json({choices:[{message:{content:'Закрытый результат'}}],usage:{total_tokens:12}});
  }});
  if (plan) assert.ok((await write({...empty(),projects:[project],tasks:[card]},0,['tasks','projects'])).ok);
  const id=randomUUID();
  const body={provider,model,prompt:'Проверить текст',...plan?{plan:{id,task:'task',version:1}}:{requestId:id}};
  const pending=call(base+'assistant','member',body);
  await started.promise;
  assert.ok((await access({action:'revoke',email:'member@example.test'})).ok);
  release.resolve();
  const result=await pending;
  assert.equal(result.status,409);
  assert.doesNotMatch(await result.text(),/Закрытый результат/);
  const audit=await db.prepare("SELECT tokens FROM ai_runs WHERE studio_id='main'").first();
  assert.equal(audit.tokens,12);
  if (plan) assert.equal((await db.prepare("SELECT count(*) AS jobs FROM studio_connect WHERE studio_id='main'").first()).jobs,0);
});

test('Одно место в бюджете на всю команду, включая неполный платный ответ',async t=>{
  let calls=0;
  const provider='OpenRouter';
  const envWithRouter={...env,AI_CONNECTIONS:JSON.stringify({main:{default:{provider,model,key:'test'}}})};
  const {call}=await setup(t,{env:envWithRouter,network:async()=>{
    calls++;
    return Response.json({choices:[],usage:{cost:0.012,total_tokens:57}});
  }});
  const policy={action:'policy',hourly:1,automatic:false};
  assert.equal((await call(base+'agents','admin',policy)).status,403);
  assert.ok((await call(base+'agents','owner',policy)).ok);
  const send=who=>call(base+'assistant',who,{requestId:randomUUID(),provider,model,prompt:'План'});
  const responses=await Promise.all(['member','admin','owner'].map(send));
  assert.deepEqual(responses.map(r=>r.status).sort(),[429,429,502]);
  assert.equal(calls,1);
  const {runs}=await (await call(base+'agents&log=studio','owner')).json();
  assert.equal(runs.length,1);
  assert.equal(runs[0].cost,0.012);
  assert.equal(runs[0].outcome,'failed');
});
