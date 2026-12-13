import assert from 'node:assert/strict';

export async function checkDesk(a,origin) {
  await a.bringToFront();
  const go=async selector=>{
    const el=await a.waitForSelector(selector,{visible:true,timeout:6000});
    await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
    await el.click();
  };
  await a.goto(origin+'/?studio=main#overview');
  await a.setViewport({width:1320,height:840});
  const failed=await a.evaluate(async()=> (await fetch('/api/workspace?studio=main&view=assistant',{
    method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({source:'one',provider:'OpenAI',model:'test-only',prompt:'DESK_TEST'})
  })).status);
  assert.equal(failed,502);
  await a.goto(origin+'/?studio=main#profile/team');
  await go('[data-agents=studio] > summary');
  await go('details:has(> .disclosure-body > .usage-filters) > summary');
  await a.select('[data-usage-kind]','errors');
  await a.select('[data-usage-period]','1');
  await a.select('[data-usage-project]','project');
  assert.match(await a.$eval('[data-usage-total]',el=>el.textContent),/Нет данных/);
  await go('[data-jobs] [data-id=one]');
  await a.waitForSelector('dialog[open] [data-kind=task][data-id=one]');
  await a.keyboard.press('Escape');
  const studio=await a.evaluate(async()=>{
    const id=crypto.randomUUID();
    const put=async(url,obj)=>{
      const result=await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)});
      if (!result.ok) throw Error(await result.text());
    };
    await put('/api/studios',{id,name:'День'});
    const {assignees}=await (await fetch('/api/access?studio='+id+'&view=task-assignees')).json();
    const self=assignees.find(p=>p.self);
    const tasks=[{id:'desk',stage:'todo',title:'Проверить форму '.repeat(9),assigneeId:self.id,owner:self.name,project:'p',number:1},
      {id:'block',stage:'todo',title:'Согласовать текст',number:2}];
    await put('/api/workspace?studio='+id,{revision:0,data:{tasks,projects:[{id:'p',name:'Сайт',githubRepository:'owner/repo'}],
      nextTaskNumber:3,ideas:[],transactions:[],services:[],models:{},demo:false}});
    return id;
  });
  const url=origin+'/?studio='+studio;
  await a.setViewport({width:1366,height:900});
  await a.goto(url+'#inbox');
  await go('[data-mail-open]');
  await go('[data-focus-day]:enabled');
  await a.waitForSelector('[data-focus-day][aria-pressed=true]');
  await go('[data-task-links] summary');
  await a.select('select[name=blockedBy]','block');
  await a.type('[name=pullRef]','#17');
  await a.type('[name=commitRef]','abcdef0');
  await go('.task-modal [type=submit]');
  await a.waitForSelector('dialog[open]',{hidden:true});
  await a.goto(url+'#overview');
  await a.waitForSelector('[data-pin=desk][aria-pressed=true]');
  assert.match(await a.$eval('[data-focus]',n=>n.textContent),/Согласовать текст/);
  assert.equal(await a.$eval('[data-focus] a[data-ref]',n=>n.href),'https://github.com/owner/repo/pull/17');
  await a.waitForSelector('[data-focus] [data-check=passed]');
  assert.match(await a.$eval('[data-focus]',el=>el.textContent),/закрыт/);
  await a.setViewport({width:360,height:800});
  await a.goto(url+'#inbox');
  await a.waitForSelector('.mail-item[data-read=true]');
  await go('[data-mail-open]');
  for (const [i,selector] of ['[data-task-assignee]','[name=stage]','[data-comment-draft]'].entries()) {
    await go('.desk-jump button:nth-child('+(i+2)+')');
    assert.ok(await a.evaluate(s=>document.activeElement.matches(s),selector));
  }
  assert.ok(await a.$eval('.task-modal-body',el=>el.scrollWidth<=el.clientWidth+1));
  await go('.task-modal-close');
  await go('.mail-head summary');
  await go('[data-mute=assigned]');
  await a.waitForSelector('.mail-item',{hidden:true});
  console.log('Desk: personal focus, inbox settings, dependencies, GitHub links and mobile controls passed.');
}
