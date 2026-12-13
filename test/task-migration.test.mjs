import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import migrations from '../dist/server/migrations.js';
import { migrate } from '../server/vercel-db.mjs';
import { singleTaskChange } from '../ui/core/task-change.js';

test('0019 · переход с 0018, повторный запуск и откат записи без потерь',async t=>{
  const client=createClient({url:'file::memory:'});
  t.after(()=>client.close());
  const run=(sql,...args)=>client.execute({sql,args});
  const rows=async sql=>(await run(sql)).rows;
  await run('CREATE TABLE studio_migrations (tag TEXT PRIMARY KEY NOT NULL)');
  for (const migration of migrations) {
    if (migration.tag==='0019_task_rows') break;
    for (const sql of migration.statements) await run(sql);
    await run('INSERT INTO studio_migrations VALUES (?)',migration.tag);
  }
  const task={id:'a',title:'Проект «Я» 🛠️',number:25,assigneeId:'old',
    subtasks:[{id:'one',title:'Шаг',done:false}],future:{extra:[true,42,null]}};
  const data={tasks:[task,{id:'b',title:'Вторая'}],projects:[{id:'p'}],taskColumns:[{id:'x'}],
    recordLinks:[{rule:'test',from:{module:'projects',id:'p'},to:{module:'tasks',id:'a'}}],extensions:{custom:{x:1}}};
  for (const [id,tasks] of [['legacy',data.tasks],['archived',[task]],['ambiguous',[task,{...task,title:'Дубликат'},null,{},'old']]]) {
    await run('INSERT INTO studios (id,name,archived) VALUES (?,?,?)',id,id,Number(id==='archived'));
    await run('INSERT INTO studio_workspaces (studio_id,revision,payload) VALUES (?,7,?)',id,JSON.stringify({...data,tasks}));
  }
  await run("INSERT INTO studio_history VALUES ('legacy',6,?,NULL,'2026-01-01')",JSON.stringify(data));
  await run("INSERT INTO studio_task_comments(studio_id,task_id,author_id,author_name,client_id,body,created_at) VALUES ('legacy','a','u','Имя','1','Комментарий',1)");
  const snapshot=()=>Promise.all(['studio_workspaces','studio_history','studio_task_comments','studios'].map(table=>rows('SELECT '+(table==='studio_workspaces'?'studio_id,revision,payload,change_info':'*')+' FROM '+table+' ORDER BY rowid')));
  const before=await snapshot();
  await migrate(client);
  await migrate(client);
  assert.deepEqual(await snapshot(),before);
  const indexed=await rows("SELECT * FROM studio_tasks WHERE studio_id='legacy' ORDER BY position");
  assert.deepEqual(indexed.map(row=>JSON.parse(row.payload)),data.tasks);
  assert.ok(indexed.every(row=>row.revision===7));
  assert.equal((await rows("SELECT * FROM studio_tasks WHERE studio_id='archived'")).length,1);
  assert.equal((await rows("SELECT * FROM studio_tasks WHERE studio_id='ambiguous'")).length,0);
  await run("CREATE TRIGGER stop_write BEFORE UPDATE ON studio_workspaces BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  await assert.rejects(run("UPDATE studio_tasks SET revision=8,change_info=?,payload=? WHERE studio_id='legacy' AND task_id='a'",
    '{"taskWrite":"a"}',JSON.stringify({...task,title:'Не сохранять'})),/test rollback/);
  assert.deepEqual(await snapshot(),before);
  assert.deepEqual(await rows("SELECT * FROM studio_tasks WHERE studio_id='legacy' ORDER BY position"),indexed);
  await run('DROP TRIGGER stop_write');
  await run("UPDATE studio_workspaces SET revision=8,payload=? WHERE studio_id='legacy'",JSON.stringify({...data,tasks:[]}));
  assert.equal((await rows("SELECT * FROM studio_tasks WHERE studio_id='legacy'")).length,0);
  await run("UPDATE studio_workspaces SET revision=9,payload=?,change_info=? WHERE studio_id='legacy'",JSON.stringify(data),'{"restored":7}');
  assert.deepEqual(await rows('SELECT * FROM studio_task_comments'),before[2]);
  assert.deepEqual((await rows("SELECT * FROM studio_tasks WHERE studio_id='legacy' ORDER BY position")).map(row=>JSON.parse(row.payload)),data.tasks);
  await run("DELETE FROM studio_workspaces WHERE studio_id='legacy'");
  assert.deepEqual((await rows('SELECT studio_id FROM studio_tasks')).map(r=>r.studio_id),['archived']);
});

test('Клиент выделяет только одну правку, оставляя перестановки и связи атомарными',()=>{
  const a={id:'a',title:'A',number:1},b={id:'b',title:'B',number:2};
  const before={tasks:[a,b],nextTaskNumber:3,projects:[]};
  const edit={...a,title:'Исправить'};
  const change=fields=>singleTaskChange(before,{...before,...fields},['tasks']);
  assert.deepEqual(change({tasks:[edit,b]}),{action:'update',task:edit});
  const added={id:'c',number:3,title:'C'};
  assert.deepEqual(change({tasks:[a,b,added],nextTaskNumber:4}),{action:'create',task:added});
  assert.equal(singleTaskChange({...before,nextTaskNumber:undefined},{...before,tasks:[a,b,added]},['tasks']),null);
  assert.deepEqual(singleTaskChange({...before,nextTaskNumber:undefined},{...before,nextTaskNumber:4,tasks:[a,b,added]},['tasks']),{action:'create',task:added});
  assert.equal(change({tasks:[edit,b],recordLinks:[]}),null);
  assert.equal(change({tasks:[b,edit]}),null);
  assert.equal(change({tasks:[edit]}),null);
  assert.deepEqual(change({tasks:[b]}),{action:'delete',task:{id:'a'}});
  assert.deepEqual(singleTaskChange(before,{...before,tasks:[b,a]},['tasks'],'b'),{action:'move',task:b,before:'a'});
  assert.equal(change({tasks:[edit,a]}),null);
});
