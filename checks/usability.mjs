import assert from 'node:assert/strict';

export async function reach(page,selector,key) {
  await page.waitForSelector(selector,{visible:true});
  for (let i=0;i<90;i++) {
    if (await page.evaluate(s=>document.activeElement===document.querySelector(s),selector)) {
      if (key) await page.keyboard.press(key);
      return;
    }
    await page.keyboard.press('Tab');
  }
  throw Error('Tab did not reach '+selector);
}

export async function checkUsability(browser,origin) {
  const page=await browser.newPage();
  page.setDefaultTimeout(7500);
  let fail=true;
  const ids=[];
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request',req=>{
    const url=new URL(req.url());
    if (url.pathname==='/api/studios' && req.method()==='PUT') {
      ids.push(JSON.parse(req.postData()).id);
      if (ids.length===1) return req.abort();
    }
    if (url.pathname==='/api/profile' && url.searchParams.get('view')==='devices' && fail) {
      fail=false;
      return req.abort();
    }
    if (url.pathname==='/api/profile' && url.searchParams.get('view')==='connections') {
      if (req.method()==='PUT') return req.abort();
      return req.respond({contentType:'application/json',body:JSON.stringify({ready:true,providers:['Claude'],saved:[]})});
    }
    return req.continue();
  });
  try {
    await page.setViewport({width:360,height:720});
    const start=performance.now();
    await page.goto(origin+'/?studio=main#start');
    const name='#studio-create-inline input';
    await page.waitForSelector(name,{visible:true});
    await reach(page,'.skip-main','Enter');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'main');
    await reach(page,name);
    const title='Студия '+'Разработка'.repeat(6);
    await page.keyboard.type(title);
    await page.keyboard.press('Enter');
    await page.waitForSelector('#studio-create-inline [data-create-error]',{visible:true});
    assert.equal(await page.evaluate(()=>document.activeElement.value),title);
    await reach(page,'#studio-create-inline button','Enter');
    await page.waitForFunction(()=>new URL(location.href).searchParams.get('studio')!=='main' && location.hash!=='#start');
    assert.equal(ids.length,2);
    assert.equal(ids[0],ids[1]);
    const studio=origin+'/?studio='+ids[1];
    await page.waitForSelector('#nav [data-route="tasks"]');
    await reach(page,'#nav [data-route="tasks"]','Enter');
    await page.waitForSelector('.first-record [data-route="tasks/board"]');
    assert.ok(await page.$('[data-action="tasks:csv"]'));
    await reach(page,'.first-record [data-action=task]','Enter');
    await reach(page,'dialog textarea[name=title]');
    await page.keyboard.type('Согласовать макет с клиентом');
    await reach(page,'dialog #edit-form button[type=submit]:enabled','Enter');
    await page.waitForSelector('dialog[open]',{hidden:true});
    await page.reload();
    await page.waitForSelector('.board-task-title',{visible:true});
    assert.equal(await page.$eval('.board-task-title',e=>e.textContent),'Согласовать макет с клиентом');
    const elapsed=performance.now()-start;
    assert.ok(elapsed<=300000);
    console.log('New studio to first persisted task with retry: '+Math.round(elapsed)+' ms');
    await page.setViewport({width:1280,height:800});
    const card=await page.waitForSelector('.board-task .drag-handle',{visible:true});
    const from=await card.boundingBox();
    const to=await (await page.$('[data-column=doing] .lane-empty')).boundingBox();
    const saved=page.waitForResponse(r=>r.url().includes('view=task') && r.request().method()==='PUT' && r.ok());
    await page.mouse.move(from.x+4,from.y+4);
    await page.mouse.down();
    await page.mouse.move(to.x+24,to.y+8,{steps:10});
    await page.mouse.up();
    await saved;
    await page.reload();
    await page.waitForSelector('[data-column=doing] .board-task-title');
    await page.setViewport({width:360,height:720});
    await page.goto(studio+'#profile/connections');
    const sync='[data-sync-devices]:enabled';
    await page.waitForSelector(sync,{visible:true});
    assert.match(await page.$eval('[data-devices]',e=>e.innerText),/повтори попытку/);
    await reach(page,sync,'Enter');
    await page.waitForSelector(sync,{visible:true});
    await reach(page,'[data-guide-toggle]','Enter');
    await page.waitForSelector('[data-device-guide]:not([hidden])');
    assert.match(await page.$eval('[data-devices]',e=>e.innerText),/install.cmd/);
    await reach(page,'[data-guide-toggle]','Enter');
    const editKey='[data-provider=Claude] [data-op=edit]';
    await reach(page,editKey,'Enter');
    assert.ok(await page.$('[data-op=save]:disabled'));
    assert.ok(await page.evaluate(()=>{
      window.scrollTo(0,55);
      const rail=document.querySelector('#studio-rail');
      return rail.contains(document.elementFromPoint(16,rail.getBoundingClientRect().bottom-6));
    }));
    await page.keyboard.type('test-only');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('[data-key-editor] [role=status]')?.innerText.includes('Нет связи'));
    assert.equal(await page.$eval('[data-key-editor] input',e=>e.value),'test-only');
    for (const width of [360,1280]) {
      await page.setViewport({width,height:800});
      assert.ok(await page.$eval('[data-key-editor]',e=>e.scrollWidth<=e.clientWidth && e.clientWidth<=innerWidth));
      assert.ok(await page.$eval('[data-devices]',e=>e.scrollWidth<=e.clientWidth && e.clientWidth<=innerWidth));
    }
    await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(s=>document.activeElement===document.querySelector(s),editKey));
    await reach(page,'#studio-switcher summary','Enter');
    await reach(page,'[data-studio-create]','Enter');
    await page.waitForSelector('#studio-create input:focus');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#studio-switcher summary:focus');
    assert.deepEqual(errors,[]);
    console.log('Keyboard studio creation, network retry and Connect setup passed.');
  } finally { await page.close(); }
}

export async function checkLargeBoard(browser,origin) {
  const page=await browser.newPage();
  const id=crypto.randomUUID();
  const put=(url,body)=>fetch(origin+url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const tasks=Array.from({length:10000},(_,i)=>({id:'load'+i,number:i+1,stage:i%2?'todo':'doing',title:'Карточка '+(i+1)}));
  try {
    assert.ok((await put('/api/studios',{id,name:'Большая доска'})).ok);
    assert.ok((await put('/api/workspace?studio='+id,{revision:0,scope:['tasks'],
      data:{tasks,projects:[],ideas:[],transactions:[],services:[],models:{},nextTaskNumber:10001,demo:false}})).ok);
    let pages=0;
    page.on('request',req=>{
      const params=new URL(req.url()).searchParams;
      if (params.get('view')==='page' && !params.has('since')) pages++;
    });
    const start=performance.now();
    await page.goto(origin+'/?studio='+id+'#tasks');
    await page.waitForSelector('[data-task-card="load0"]');
    assert.ok(await page.evaluate(()=>document.querySelectorAll('[data-task-card]').length<=160));
    const ready=performance.now();
    assert.equal(pages,1);
    await page.keyboard.down('Control');
    await page.keyboard.press('k');
    await page.keyboard.up('Control');
    await page.waitForSelector('#command-query:focus');
    await page.keyboard.sendCharacter('Карточка 1000');
    await page.waitForSelector('#command-result-1');
    assert.equal(await page.$eval('#command-result-0 span',n=>n.textContent),'Карточка 1000');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.$eval('#command-query',n=>n.getAttribute('aria-activedescendant')),'command-result-1');
    await page.keyboard.press('Escape');
    const globalSearch=performance.now();
    await page.click('[data-action=task-view][data-id=list]');
    await page.waitForSelector('.task-table [data-more-tasks]');
    assert.equal(await page.$$eval('.task-table [data-action=task]',rows=>rows.length),80);
    await page.$eval('.task-table [data-more-tasks]',el=>el.scrollIntoView());
    await page.waitForFunction(()=>document.querySelectorAll('.task-table [data-action=task]').length>80);
    await page.click('[data-action=task-view][data-id=board]');
    await page.$eval('[data-task-card="load159"]',el=>el.scrollIntoView({block:'center'}));
    await page.waitForSelector('[data-task-card="load161"]');
    await page.focus('[data-column=todo] [data-more-tasks]');
    await page.keyboard.press('Enter');
    const last='[data-task-card="load9999"] .board-task-title';
    await page.focus(last);
    await page.waitForFunction(selector=>{
      const el=document.querySelector(selector);
      const rect=el.getBoundingClientRect();
      return document.activeElement===el && el.contains(document.elementFromPoint(rect.x+8,rect.y+8));
    },{},last);
    const search=performance.now();
    await page.focus('[data-filter=taskSearch]');
    await page.keyboard.sendCharacter('Карточка 10000');
    await page.waitForFunction(()=>document.querySelectorAll('[data-task-card]').length===1);
    await page.click('[data-task-card="load9999"] .board-task-title');
    await page.waitForSelector('dialog textarea[name=title]');
    assert.equal(await page.$eval('dialog textarea[name=title]',e=>e.value),'Карточка 10000');
    console.log('10k board: load '+Math.round(ready-start)+' ms, search and open '+Math.round(performance.now()-search)+' ms, global search and keyboard '+Math.round(globalSearch-ready)+' ms');
  } finally { await page.close(); }
}

export async function checkWelcome(browser,origin) {
  const page=await browser.newPage();
  page.setDefaultTimeout(7500);
  let authenticated=false,workspaceLoads=0;
  let directory;
  await page.setRequestInterception(true);
  page.on('request',req=>{
    const url=new URL(req.url());
    if (url.pathname==='/app.js') workspaceLoads++;
    if (directory && url.pathname==='/api/studios') return req.respond({status:200,contentType:'application/json',body:JSON.stringify({studios:directory})});
    if (url.pathname==='/api/auth/session') return req.respond({status:200,contentType:'application/json',
      body:JSON.stringify({provider:'github',authenticated,ready:true,emailLogin:true})});
    if (url.pathname==='/api/invitations' && req.postData()?.includes('guest-inspect')) return req.respond({status:200,contentType:'application/json',
      body:JSON.stringify({invitation:{name:'Маяк',role:'member'}})});
    return req.continue();
  });
  try {
    await page.goto(origin+'/');
    await page.waitForSelector('.sample');
    assert.equal(workspaceLoads,0,'public welcome should not load the workspace');
    for (const width of [1151,360]) {
      await page.setViewport({width,height:width===1151?1261:800});
      assert.equal((await page.$$('a[href="/?login=1"]')).length,1);
      assert.equal((await page.$$('#source a[href^="https://github.com/"][href*="/tree/"]')).length,1);
      assert.equal((await page.$$('#source a[rel~="license"][href$="/LICENSE"]')).length,1);
      assert.equal(await page.$('header button, header a'),null);
      const contrast=()=>page.$eval('.intro-site .primary',el=>{
        const luminance=color=>color.match(/\d+/g).slice(0,3).reduce((sum,c,i)=>{
          const v=Number(c)/255;
          return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
        },.05);
        const style=getComputedStyle(el);
        const ratio=luminance(style.color)/luminance(style.backgroundColor);
        return Math.max(ratio,1/ratio);
      });
      await page.mouse.move(0,0);
      assert.ok(await contrast()>=4.5);
      await page.hover('.intro-site .primary');
      await page.$eval('.intro-site .primary',el=>Promise.all(el.getAnimations().map(a=>a.finished)));
      assert.ok(await contrast()>=4.5);
      await page.focus('.sample-tabs button:nth-child(2)');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.sample-tabs button:nth-child(2)[aria-pressed=true]:focus');
      await page.click('.sample-tabs button:first-child');
      await page.click('.intro-faq summary');
      await page.waitForSelector('.intro-faq details[open] p',{visible:true});
      await page.click('.intro-faq summary');
      for (const title of ['Сегодня','Проверить форму заявки','Предложенный план']) {
        assert.ok(await page.$$eval('button,a',nodes=>nodes.every(n=>!/[→↗↺←]/u.test(n.textContent))));
        assert.ok(await page.$eval('.sample section:not([hidden]) h2',(e,title)=>e.textContent.startsWith(title),title));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.focus('[data-next]');
        await page.keyboard.press('Enter');
      }
    }
    await page.click('.start');
    await page.waitForSelector('#email-login');
    await page.goto(origin+'/#invite/'+'a'.repeat(43));
    await page.waitForSelector('#guest-invitation');
    await page.goto(origin+'/?studio=main#tasks');
    await page.waitForSelector('#email-login');
    await page.evaluate(()=>sessionStorage.clear());
    authenticated=true;
    await page.evaluate(()=>localStorage.removeItem('studio.last-workspace'));
    await page.goto(origin+'/');
    await page.waitForSelector('#studio-create-inline');
    directory=Array.from({length:50},(_,i)=>({id:'s'+i,name:i?'Студия '+i:'Север'.repeat(16),
      role:i===1?'admin':'creator',archived:i>=40}));
    for (const width of [1151,360]) {
      await page.setViewport({width,height:width===360?800:1261});
      await page.reload();
      const search='.library-tools input';
      await page.waitForSelector(search);
      assert.equal(await page.$('.studio-welcome [data-import-studio]'),null);
      assert.ok(await page.$eval('.library-list',el=>el.scrollHeight>el.clientHeight && el.scrollWidth<=el.clientWidth));
      await page.type(search,'СТУДИЯ 39');
      assert.equal(await page.$$eval('.library-list:not([hidden]) .library-row:not([hidden])',rows=>rows.length),1);
      await page.focus('[data-library-group="1"]');
      await page.keyboard.press('Enter');
      assert.equal(await page.$eval(search,el=>el.value),'');
      await page.type(search,'49');
      await page.click('[data-studio-purge="s49"]');
      await page.waitForSelector('#studio-purge-description',{visible:true});
      await page.keyboard.press('Escape');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    directory=[];
    await page.reload();
    await page.waitForSelector('#studio-create-inline');
    await page.click('.studio-onboarding-profile');
    await page.waitForSelector('[data-profile-panel=settings]',{visible:true});
    await page.click('[data-profile-panel=settings]');
    assert.equal(await page.$('[data-import-studio],.module-row-links'),null);
    directory=undefined;
    await page.evaluate(()=>localStorage.setItem('studio.last-workspace','main'));
    await page.goto(origin+'/?login=1');
    await page.waitForSelector('#nav .nav-btn');
    assert.equal(new URL(page.url()).pathname,'/');
    console.log('Welcome, demo, login, invitation and signed-in routing passed.');
  } finally { await page.close(); }
}
