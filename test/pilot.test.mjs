import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, empty, project, task } from '../checks/fixture.mjs';

const base='/api/workspace?studio=main&view=';
const endpoint=base+'task';

test('1.9 · 10 участников редактируют студию с 10 000 задач и разрешают конфликт',async t=>{
  const members=Array.from({length:10},(_,i)=>'pilot'+i);
  const {call,workspace,write}=await setup(t,{members});
  const tasks=Array.from({length:10000},(_,i)=>({...task,id:'t'+i,number:i+1,title:'Проверить форму '+i,
    stage:['todo','doing','done'][i%3],description:'Проверить отправку формы и отображение ошибок на мобильном экране.'}));
  const start=performance.now();
  const seed=await write({...empty(),tasks,nextTaskNumber:10001,projects:[project]},0,['tasks','projects']);
  assert.equal(seed.status,200);
  const seeded=performance.now();
  const updates=members.map((name,i)=>({...tasks[i*1111],title:'Изменено '+name}));
  const save=(who,task,revision)=>call(endpoint,who,{action:'update',revision,task});
  const results=await Promise.all(members.map(async (who,i)=>{
    const response=await save(who,updates[i],1);
    assert.equal(response.status,200,who);
    return (await response.json()).revision;
  }));
  // An earlier write can already return a snapshot containing a later edit.
  assert.ok(results.every(n=>n>=2 && n<=11));
  assert.equal(Math.max(...results),11);
  const saved=performance.now();
  const race=await Promise.all(members.map(who=>save(who,{...tasks[1],title:who},11)));
  assert.equal(race.filter(r=>r.status===200).length,1);
  assert.equal(race.filter(r=>r.status===409).length,9);
  const winner=members[race.findIndex(r=>r.ok)];
  for (const [i,row] of updates.entries()) tasks[i*1111]=row;
  tasks[1]={...tasks[1],title:winner};
  const snapshot=await (await workspace('pilot9')).json();
  assert.equal(snapshot.revision,12);
  assert.deepEqual(snapshot.data.tasks,tasks);
  t.diagnostic('10k · загрузка '+Math.round(seeded-start)+' мс, 10 правок '+Math.round(saved-seeded)+' мс, конфликт и сверка '+Math.round(performance.now()-saved)+' мс');
});

const second={...task,id:'second',number:2,title:'Почта',stage:'doing'};
const thread=base+'task-comments&task=task';
const day='2026-12-14';
const desk=base+'desk&day='+day;
const step={id:'a',title:'Проверить поля',done:false};
const cases=[
  ['Восстановить задачу из готовых в работу',{stage:'done'},{stage:'doing'}],
  ['Отложить срок без смены исполнителя',{due:day},{due:'2027-01-03'}],
  ['Снять срок с просроченной задачи',{due:'2025-01-01'},{due:''}],
  ['Убрать задачу из проекта',{}, {project:''}],
  ['Назначить проект свободной задаче',{project:''},{project:project.id}],
  ['Убрать прежнего исполнителя',{},{owner:''}],
  ['Повысить приоритет задачи с дедлайном',{due:day},{priority:'high'}],
  ['Сменить тип карточки на ошибку',{type:'task'},{type:'bug'}],
  ['Добавить многострочное описание',{},{description:'Критерии\nПроверить мобильную версию 📱'}],
  ['Закрыть шаг, оставив задачу открытой',{subtasks:[step]},{subtasks:[{...step,done:true}]}],
  ['Переименовать шаг с сохранением идентификатора',{subtasks:[step]},{subtasks:[{...step,title:'Проверить адрес'}]}],
  ['Убрать последний шаг',{subtasks:[step]},{subtasks:[]}],
  ['Привязать задачу к препятствию',{},{blockedBy:'second'}],
  ['Снять зависимость без удаления связанной задачи',{blockedBy:'second'},{blockedBy:''}],
  ['Сохранить произвольные поля при переименовании',{extra:{budget:50}},{title:'Лендинг'}],
  ['Отказаться от пустого заголовка',{},{title:'   '},400],
  ['Отклонить повторы идентификатора шага',{},{subtasks:[step,step]},400],
  ['Отклонить 51-й шаг',{},{subtasks:Array.from({length:51},(_,i)=>({...step,id:String(i)}))},400],
  ['Сохранить карточку при исчезновении колонки',{},{stage:'removed'},409],
  ['Сохранить прежний проект при выборе удалённого',{},{project:'missing'},409],
  ['Не назначать карточку исключённому сотруднику',{},{assigneeId:'gone'},400]
];
for (const [name,initial,patch,status=200] of cases) test('Пилот · '+name,async t=>{
  const {write,call,workspace}=await setup(t);
  const old={...task,...initial},next={...old,...patch};
  assert.ok((await write({...empty(),projects:[project],tasks:[old,second]},0,['tasks','projects'])).ok);
  const result=await call(endpoint,'member',{action:'update',task:next,revision:1});
  assert.equal(result.status,status);
  const saved=await (await workspace('viewer')).json();
  assert.equal(saved.revision,status===200?2:1);
  assert.deepEqual(saved.data.tasks,[status===200?next:old,second]);
});

const flows=[
  ['Вставить новую задачу с автоматической нумерацией',async({save,read})=>{
    assert.equal(await save('create',{...task,id:'new'}),200);
    assert.deepEqual((await read()).map(t=>t.number),[1,2,3]);
  }],
  ['Не перезаписать существующую задачу при повторе создания',async({save,read})=>{
    assert.equal(await save('create',{...task,title:'Копия'}),409);
    assert.deepEqual(await read(),[task,second]);
  }],
  ['Перетащить в начало доски',async({save,read})=>{
    assert.equal(await save('move',{...second,stage:'todo'},{before:task.id}),200);
    assert.deepEqual((await read()).map(t=>t.id),['second','task']);
  }],
  ['Вернуть порядок при исчезновении опорной карточки',async({save,read})=>{
    assert.equal(await save('move',second,{before:'missing'}),409);
    assert.deepEqual(await read(),[task,second]);
  }],
  ['Не удалить чужую правку по старой версии',async({save,read})=>{
    assert.equal(await save('update',{...task,title:'Правка'}),200);
    assert.equal(await save('delete',task),409);
    assert.equal((await read())[0].title,'Правка');
  }],
  ['Не воскресить удалённую задачу из второй вкладки',async({save,read})=>{
    assert.equal(await save('delete',task),200);
    assert.equal(await save('update',task),409);
    assert.deepEqual(await read(),[second]);
  }],
  ['Убрать обсуждение при удалении карточки',async({say,save,call})=>{
    assert.equal(await say('Обсуждение'),201);
    assert.equal(await save('delete',task),200);
    assert.equal((await call(thread)).status,404);
  }],
  ['Отклонить пустое сообщение',async({say,list})=>{
    assert.equal(await say('  '),400);
    assert.deepEqual(await list(),[]);
  }],
  ['Разрешить комментарий на границе длины',async({say,list})=>{
    assert.equal(await say('я'.repeat(2000)),201);
    assert.equal((await list())[0].body.length,2000);
    assert.equal(await say('я'.repeat(2001)),400);
    assert.equal((await list()).length,1);
  }],
  ['Различить исправленный текст при повторе отправки',async({say,list})=>{
    const id=randomUUID();
    assert.equal(await say('Первый',id),201);
    assert.equal(await say('Другой',id),409);
    assert.equal((await list())[0].body,'Первый');
  }],
  ['Два сотрудника пишут одновременно',async({say,list})=>{
    await Promise.all(['member','admin'].map(async who=>assert.equal(await say(who,randomUUID(),who),201)));
    assert.deepEqual((await list()).map(c=>c.body).sort(),['admin','member']);
  }],
  ['Загрузить только новые реплики',async({say,list})=>{
    await say('Начало');
    const [first]=await list();
    await say('Ответ');
    assert.deepEqual((await list('&after='+first.id)).map(c=>c.body),['Ответ']);
  }],
  ['Снять одну задачу с фокуса дня',async({focus})=>{
    await focus('task',day);
    await focus('second',day);
    assert.deepEqual(await focus('task',''),['second']);
  }],
  ['Сохранить фокус при повторной синхронизации',async({focus})=>{
    await focus('second',day);
    assert.deepEqual(await focus('second',day),['second']);
  }],
  ['Вернуть обсуждение после включения задач',async({access,say,call,list})=>{
    await say('Оставить');
    await access({action:'modules',hiddenModules:['tasks']});
    assert.equal((await call(thread)).status,403);
    await access({action:'modules',hiddenModules:[]});
    assert.equal((await list())[0].body,'Оставить');
  }],
  ['Заблокировать комментарий в режиме просмотра',async({say,list})=>{
    assert.equal(await say('Проверка',randomUUID(),'viewer'),403);
    assert.deepEqual(await list(),[]);
  }],
  ['Отклонить правку после скрытия модуля',async({access,save,read})=>{
    await access({action:'modules',hiddenModules:['tasks']});
    assert.equal(await save('update',{...task,title:'Новое'}),409);
    await access({action:'modules',hiddenModules:[]});
    assert.deepEqual(await read(),[task,second]);
  }]
];
for (const [name,run] of flows) test('Пилот · '+name,async t=>{
  const {write,call,workspace,access}=await setup(t);
  assert.ok((await write({...empty(),projects:[project],tasks:[task,second],nextTaskNumber:3},0,['tasks','projects'])).ok);
  await run({call,access,
    save:async(action,task,extra)=> (await call(endpoint,'member',{action,task,revision:1,...extra})).status,
    read:async()=> (await (await workspace()).json()).data.tasks,
    say:async(body,clientId=randomUUID(),who='member')=>(await call(thread,who,{clientId,body})).status,
    list:async(suffix='')=>(await (await call(thread+suffix)).json()).comments,
    focus:async(key,stamp)=>{
      assert.ok((await call(desk,'member',{kind:'focus',key,stamp})).ok);
      return (await (await call(desk,'member')).json()).focus;
    }
  });
});
