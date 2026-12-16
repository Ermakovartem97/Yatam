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
    body:JSON.stringify({requestId:crypto.randomUUID(),source:'one',provider:'OpenAI',model:'test-only',prompt:'DESK_TEST'})
  })).status);
  assert.equal(failed,502);
  await a.goto(origin+'/?studio=main#profile/team');
  await a.waitForSelector('[data-team-action=grant]',{visible:true});
  assert.equal(await a.$('[data-team-tab=history], [data-history], [data-backup], [data-archive], [data-link-edit]'),null);
  for (const width of [1151,360]) {
    await a.setViewport({width,height:840});
    assert.ok(await a.evaluate(()=>{
      const form=document.querySelector('[data-team-pane=members] .studio-team-add');
      const fields=[...form.querySelectorAll('input,select,button')].map(n=>n.getBoundingClientRect());
      return fields.every(r=>r.height>=40 && r.left>=0 && r.right<=innerWidth) &&
        (innerWidth<600 || fields.every(r=>r.bottom===fields[0].bottom));
    }), 'Team layout at '+width);
  }
  await a.setViewport({width:1320,height:840});
  await go('[data-team-tab=agents]');
  await a.waitForSelector('[data-usage-kind]',{visible:true});
  await a.select('[data-usage-kind]','errors');
  await a.select('[data-usage-period]','1');
  await a.select('[data-usage-project]','project');
  assert.match(await a.$eval('[data-usage-total]',el=>el.textContent),/Нет данных/);
  await go('[data-jobs] [data-id=one]');
  await a.waitForSelector('dialog[open] [data-kind=task][data-id=one]');
  await go('[data-task-tab=ai]');
  const send='[data-assistant] [data-send]:enabled';
  await a.waitForSelector(send,{visible:true});
  await a.$eval('[data-assistant] textarea[maxlength="6000"]',el=>{el.value='DESK_TEST';});
  let attempts=0;
  const count=req=>{ if (req.url().includes('view=assistant')) attempts++; };
  a.on('request',count);
  await go(send);
  await a.waitForFunction(()=>document.querySelector('[data-assistant] [role=status]')?.textContent.includes('оплачен'));
  const warning=new Promise(resolve=>a.once('dialog',async dialog=>{
    await dialog.dismiss();
    resolve(dialog.message());
  }));
  await go(send);
  assert.match(await warning,/повторным списанием/);
  a.off('request',count);
  assert.equal(attempts,1);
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
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date());
    const tasks=[{id:'desk',due:today,stage:'todo',title:'Проверить форму '.repeat(9),assigneeId:self.id,owner:self.name,project:'p',number:1},
      {id:'block',stage:'todo',title:'Согласовать текст',number:2,due:'2020-01-01'}];
    await put('/api/workspace?studio='+id,{revision:0,data:{tasks,projects:[{id:'p',name:'Сайт',githubRepository:'owner/repo'}],
      nextTaskNumber:3,ideas:[],transactions:[],services:[],models:{},demo:false}});
    return id;
  });
  const url=origin+'/?studio='+studio;
  await a.setViewport({width:1366,height:900});
  await a.goto(url+'#overview');
  await a.waitForSelector('[data-customize-overview][aria-label="Настроить обзор"] svg');
  assert.equal(await a.$('.overview-date'),null);
  assert.equal(await a.$eval('#save-status',el=>el.textContent),'');
  assert.ok(await a.$('[data-widget=date] time'));
  await go('[data-customize-overview]');
  assert.equal(await a.$('dialog[open]'),null);
  assert.ok(await a.$('.layout-editing .today-card'));
  const checkPacking=async()=>{
    await a.waitForFunction(()=>{
      const tile=id=>document.querySelector('[data-block="'+id+'"]');
      const tasks=tile('tasks'),projects=tile('projects'),inbox=tile('inbox');
      const gap=projects.offsetTop-tasks.offsetTop-tasks.getBoundingClientRect().height;
      return projects.offsetTop<inbox.offsetTop+inbox.offsetHeight && gap>=12 && gap<16 &&
        projects.offsetLeft===tasks.offsetLeft && Math.abs(projects.offsetWidth-tasks.offsetWidth)<=1;
    },{timeout:3000});
  };
  const drag=async(selector,dx,dy)=>{
    const box=await a.$eval(selector,el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return {x:x+width/2,y:y+height/2};
    });
    await a.mouse.move(box.x,box.y);
    await a.mouse.down();
    await a.mouse.move(box.x+dx,box.y+dy,{steps:10});
    if (selector.includes('[data-grip]')) {
      assert.equal(await a.$eval('[data-block]',el=>el.dataset.block),'inbox');
      assert.equal(await a.$eval('.overview-block.moving',el=>getComputedStyle(el).outlineStyle),'dashed');
      await a.mouse.move(box.x+dx+2,box.y+dy);
      assert.equal(await a.$eval('[data-block]',el=>el.dataset.block),'inbox');
    } else await checkPacking();
    await a.mouse.up();
    assert.equal(await a.$('.overview-block.moving'),null);
  };
  await drag('[data-block=inbox] [data-grip]',-420,0);
  assert.equal(await a.$eval('[data-block]',el=>el.dataset.block),'inbox');
  await drag('[data-block=inbox] [data-resize]',180,350);
  assert.equal(await a.$('.overview-settings select'),null);
  assert.equal(await a.$eval('[data-block=inbox]',el=>el.offsetHeight),480);
  assert.equal(await a.$eval('[data-block=inbox]',el=>getComputedStyle(el).gridColumnStart),'span 6');
  await a.focus('[data-block=inbox] [data-grip]');
  await a.keyboard.press('ArrowRight');
  assert.equal(await a.$eval('[data-block]',el=>el.dataset.block),'tasks');
  await a.keyboard.press('ArrowLeft');
  await a.keyboard.down('Shift');
  await a.keyboard.press('ArrowUp');
  assert.equal(await a.$eval('[data-block=inbox]',el=>el.offsetHeight),420);
  await a.keyboard.press('ArrowDown');
  for (const [i,width] of [8,10,12,10,8,6].entries()) {
    await a.keyboard.press(i<3?'ArrowRight':'ArrowLeft');
    assert.equal(await a.$eval('[data-block=inbox]',el=>getComputedStyle(el).gridColumnStart),'span '+width);
  }
  await a.keyboard.up('Shift');
  await go('.overview-settings [aria-controls]');
  await go('.overview-settings input[value=finance]');
  await go('.overview-settings [type=submit]');
  await a.waitForSelector('[data-customize-overview]',{visible:true});
  await a.waitForSelector('.home-finance',{hidden:true});
  await a.reload();
  await a.waitForSelector('.today-card');
  assert.equal(await a.$('.home-finance'),null);
  assert.equal(await a.$eval('[data-block]',el=>el.dataset.block),'inbox');
  assert.equal(await a.$eval('.attention-card',el=>el.offsetHeight),480);
  assert.equal(await a.$eval('[data-block=inbox]',el=>getComputedStyle(el).gridColumnStart),'span 6');
  await checkPacking();
  await a.setViewport({width:360,height:800});
  assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await go('[data-customize-overview]');
  await go('.overview-settings [aria-controls]');
  await go('[data-default]');
  await a.keyboard.press('Escape');
  assert.equal(await a.$eval('[data-block]',el=>el.dataset.block),'inbox');
  await go('[data-customize-overview]');
  await go('.overview-settings [aria-controls]');
  await go('[data-default]');
  await go('.overview-settings [type=submit]');
  await a.waitForSelector('[data-customize-overview]',{visible:true});
  await a.waitForSelector('.home-finance');
  assert.equal(await a.$eval('[data-block]',el=>el.dataset.block),'tasks');
  await a.setViewport({width:1366,height:900});
  await go('.day-assist');
  await a.waitForSelector('dialog[data-assistant][open]');
  await a.keyboard.press('Escape');
  await a.goto(url+'#profile/team');
  await go('[data-team-tab=studio]');
  await a.waitForSelector('[data-team-icon]',{visible:true});
  await a.focus('[data-team-icon]');
  await a.keyboard.sendCharacter('🌊');
  await go('[data-team-action=rename]');
  await a.waitForFunction(()=>document.querySelector('.studio-symbol').textContent==='🌊',{timeout:5000});
  await a.reload();
  await go('[data-team-tab=studio]');
  await a.waitForSelector('[data-team-icon]',{visible:true});
  assert.equal(await a.$eval('[data-team-icon]',el=>el.value),'🌊');
  await a.goto(url+'#overview');
  await go('.day-switch button:nth-child(2):enabled');
  await go('[data-day-group=late]');
  await a.waitForSelector('[data-focus] .row-link[data-id=block]');
  assert.equal(await a.$('[data-focus] .row-link[data-id=desk]'),null);
  await go('.day-switch button:first-child:enabled');
  await go('[data-day-group=due]');
  await a.waitForSelector('[data-focus] .row-link[data-id=desk]');
  assert.equal(await a.$('[data-focus] .row-link[data-id=block]'),null);
  assert.equal(await a.$('#nav [data-route=inbox]'),null);
  await go('#bell');
  await a.waitForSelector('#notifications:popover-open [data-mail-open][data-id=desk]');
  await a.keyboard.press('Escape');
  await a.waitForSelector('#notifications:popover-open',{hidden:true});
  assert.equal(await a.evaluate(()=>location.hash),'#overview');
  const headingBox=()=>a.$eval('.page-head h1',el=>[el.offsetLeft,el.offsetTop,getComputedStyle(el).fontSize]);
  const overviewHeading=await headingBox();
  const gate=Promise.withResolvers();
  await a.setRequestInterception(true);
  const pauseInbox=async request=>{
    if (request.url().includes('view=desk')) await gate.promise;
    await request.continue();
  };
  a.on('request',pauseInbox);
  try {
    await a.goto(url+'#inbox');
    await a.waitForSelector('[data-mailbox] .loading-stack[role=status]');
    assert.deepEqual(await headingBox(),overviewHeading);
  } finally {
    gate.resolve();
  }
  await a.waitForSelector('[data-mail-open][data-id=desk]');
  await a.setRequestInterception(false);
  a.off('request',pauseInbox);
  assert.equal(await a.$('[data-mailbox] .loading-stack'),null);
  await go('#bell');
  await go('#notifications [data-mail-open][data-id=desk]');
  assert.equal(await a.$('#notifications:popover-open'),null);
  await go('[data-focus-day]:enabled');
  await a.waitForSelector('[data-focus-day][aria-pressed=true]');
  assert.equal(await a.$('.task-modal details'),null);
  assert.ok(await a.$eval('[data-assign-self]',el=>el.hidden));
  await go('[data-task-tab=fields]');
  await a.select('select[name=blockedBy]','block');
  await go('[data-pick-git]');
  await a.waitForSelector('[data-fill=pullRef]');
  await a.select('[data-fill=pullRef]','17');
  await a.select('[data-fill=commitRef]','a'.repeat(40));
  assert.equal(await a.$eval('[name=pullRef]',el=>el.value),'17');
  await go('.task-modal [type=submit]');
  await a.waitForSelector('dialog[open]',{hidden:true});
  await a.goto(url+'#overview');
  await a.waitForSelector('[data-pin=desk][aria-pressed=true]');
  assert.ok(await a.$eval('[data-pin=desk]',pin=>{
    const row=pin.closest('.list-row');
    const position=()=>[row.querySelector('.row-link'),pin].map(el=>el.getBoundingClientRect().x).join();
    const before=position();
    pin.setAttribute('aria-pressed','false');
    const after=position();
    pin.setAttribute('aria-pressed','true');
    return before===after;
  }));
  assert.match(await a.$eval('[data-focus]',n=>n.textContent),/Согласовать текст/);
  assert.equal(await a.$eval('[data-focus] a[data-ref]',n=>n.href),'https://github.com/owner/repo/pull/17');
  await a.waitForSelector('[data-focus] [data-check=passed]');
  assert.match(await a.$eval('[data-focus]',el=>el.textContent),/закрыт/);
  const deployed='[data-release=success] a[href="https://demo.vercel.app"]';
  await a.waitForSelector(deployed);
  assert.equal((await a.$$('[data-focus] .release-line')).length,1);
  await a.setViewport({width:360,height:800});
  await go('#bell');
  await a.waitForSelector('#notifications:popover-open .mail-item[data-read=true]');
  assert.ok(await a.$eval('#notifications',el=>el.getBoundingClientRect().right<=innerWidth && el.getBoundingClientRect().left>=0));
  await go('#notifications [data-route=inbox]');
  await a.waitForSelector('main .mail-item[data-read=true]');
  await go('[data-mark]');
  await a.waitForSelector('.mail-item[data-read=false] [data-mark]:focus');
  await go('[data-filter-mail=new]');
  await go('[data-mark]');
  await a.waitForSelector('[data-filter-mail=new]:focus');
  await go('[data-reset-mail]');
  assert.ok(await a.$('[data-filter-mail=all]:focus'));
  await go('[data-mail-open]');
  await go('[data-task-tab=discussion]');
  await a.type('[data-comment-draft]','Мой черновик');
  await go('[data-task-tab=fields]');
  await go('[data-task-tab=discussion]');
  assert.equal(await a.$eval('[data-comment-draft]',el=>el.value),'Мой черновик');
  await a.$eval('[data-comment-draft]',el=>{el.value='';el.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.ok(await a.$('[data-task-pane=discussion]:not([hidden])'));
  await go('[data-task-tab=main]');
  assert.ok(await a.$eval('[data-task-assignee]',el=>el.offsetWidth>0));
  assert.ok(await a.$eval('[name=stage]',el=>el.offsetWidth>0));
  assert.ok(await a.$eval('.task-modal-body',el=>el.scrollWidth<=el.clientWidth+1));
  await a.waitForSelector('dialog '+deployed);
  await go('.task-modal-close');
  await go('.mail-head summary');
  await go('[data-mute=assigned]');
  await a.waitForSelector('[data-mute=assigned]:not(:checked):enabled');
  await go('[data-mute=due]');
  await a.waitForSelector('.mail-item',{hidden:true});
  await a.goto(url+'#project/p/github');
  await a.waitForSelector(deployed);
  await go('.github-settings summary');
  await go('input[name=mcp]');
  await go('.github-controls [type=submit]');
  await a.waitForFunction(()=>document.querySelector('.github-connection')?.textContent.includes('Только чтение'));
  assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await a.goto(url+'#skills/dev');
  await a.waitForSelector('[name=github] option:nth-child(2)');
  assert.equal(await a.$eval('[name=github] option:nth-child(2)',el=>el.textContent),'owner/repo');
  await a.goto(url+'#project/p/github');
  await go('.github-settings summary');
  await go('input[name=mcp]');
  await go('.github-controls [type=submit]');
  await a.waitForFunction(()=>document.querySelector('.github-connection')?.textContent.includes('Выключен'));
  await a.goto(url+'#skills/dev');
  await a.waitForSelector('[name=github]');
  assert.equal((await a.$$('[name=github] option')).length,1);
  console.log('Integrations: picker, deployment link, mobile view and MCP grant removal passed.');
  await a.goto(url+'#profile/modules');
  const projects='#module-visible-projects';
  await go(projects);
  await a.waitForFunction(()=>!document.querySelector('#nav [data-route=projects]') && !document.querySelector('#module-visible-projects').disabled);
  await a.reload();
  await a.waitForSelector(projects+':not(:checked)');
  await go(projects);
  await go('#nav [data-route=projects]');
  await go('.project-row-name[data-route="project/p"]');
  await go('[data-route="project/p/tasks"]');
  await go('.board-task-title[data-id=desk]');
  await a.waitForSelector('dialog[open] [name=title]',{visible:true});
  assert.match(await a.$eval('dialog[open] [name=title]',el=>el.value),/Проверить форму/);
  await a.keyboard.press('Escape');
  await a.goto(url+'#profile/agents');
  const models=Array.from({length:20},(_,i)=>'model-'+i);
  const catalog=req=>req.url().includes('/api/profile?view=connections')?
    req.respond({contentType:'application/json',body:JSON.stringify({ready:true,providers:['OpenAI'],saved:[{provider:'OpenAI',models}]})}):req.continue();
  await a.setRequestInterception(true);
  a.on('request',catalog);
  try {
    await go('[data-agents=personal] [data-edit=""]');
    await a.waitForSelector('[data-model-search]',{visible:true});
    await a.focus('[data-save-agent]');
    await a.keyboard.press('Enter');
    await a.waitForSelector('.agent-error',{visible:true});
    await a.type('[data-model-search]','19');
    await a.select('[data-model-choice]','model-19');
    await go('[data-provider-choice=Claude]');
    assert.equal(await a.$eval('[data-model-choice]',el=>el.offsetWidth),0);
    await go('[data-provider-choice=OpenAI]');
    await a.type('.agent-fields [data-name]','Редактор');
    await a.type('textarea[data-persona]','Проверь текст.');
    await go('[data-keys]');
    await go('[data-profile-panel=agents]');
    assert.equal(await a.$eval('[data-rights]',el=>el.value),'private');
    assert.equal(await a.$eval('[data-model-choice]',el=>el.value),'model-19');
    await go('[data-save-agent]');
    await a.waitForFunction(()=>document.querySelector('[data-agents=personal] .studio-member-list')?.innerText.includes('Только я · OpenAI · model-19'));
    assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  } finally {
    await a.setRequestInterception(false);
    a.off('request',catalog);
  }
  console.log('Desk: personal focus, inbox settings, dependencies, GitHub links and mobile controls passed.');
}
