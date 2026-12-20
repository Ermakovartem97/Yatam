import assert from 'node:assert/strict';

export async function checkShell(browser,origin) {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(7500);
  const create=await fetch(origin+'/api/studios',{method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:crypto.randomUUID(),name:'Другая студия'})});
  assert.ok(create.ok);
  const {studio}=await create.json();
  const access=await (await fetch(origin+'/api/access?studio=main')).json();
  const url=origin+'/?studio=main#tasks';
  let failView;
  let role='creator',theme='standard',hiddenModules=[];
  // Simulate each server role and live configuration changes in the isolated local UI.
  await page.setRequestInterception(true);
  page.on('request',req=>{
    const {pathname,searchParams}=new URL(req.url());
    if (failView && req.method()==='GET' && searchParams.get('view')===failView) {
      failView=null;
      return req.abort('internetdisconnected');
    }
    const reply=body=>req.respond({status:200,contentType:'application/json',body:JSON.stringify(body)});
    if (pathname==='/api/studios') return reply({studios:[{...access,role},{...studio,role}]});
    if (pathname==='/api/profile') return reply({revision:1,profile:{theme}});
    if (pathname==='/api/access') {
      const current=searchParams.get('studio')===studio.id ? studio : access;
      return reply({...current,role,hiddenModules});
    }
    return req.continue();
  });
  const clickRoute=async id=>{
    const selector='#nav [data-route="'+id+'"]';
    await page.focus(selector);
    await page.keyboard.press('Enter');
    await page.waitForSelector(selector+'[aria-current]');
  };
  const search='[data-filter=taskSearch]';
  try {
    await page.setViewport({width:840,height:550});
    await page.goto(url);
    await page.waitForSelector(search);
    for (const [view,ready] of [['skills','.skill-cards'],['flows','.flow-picks'],['documents','.first-record']]) {
      failView=view;
      await clickRoute(view);
      await page.waitForSelector('.load-error [role=alert]');
      assert.match(await page.$eval('.load-error',el=>el.innerText),/Проверь подключение/);
      await page.click('[data-load-retry]');
      await page.waitForSelector(ready);
      assert.equal(await page.evaluate(()=>location.hash),'#'+view);
    }
    await clickRoute('tasks');
    await page.waitForSelector(search);
    await page.type(search,'Alpha');
    await page.evaluate(()=>{
      document.activeElement.setSelectionRange(1,3);
      document.querySelector('#task-results').scrollLeft=96;
      window.scrollTo(0,80);
    });
    await page.click('.rail-link');
    await page.waitForSelector('[data-route="project/project/tasks"]');
    await page.click('[data-route="project/project/tasks"]');
    await page.waitForSelector('#task-results[data-project]');
    assert.equal(await page.evaluate(()=>scrollY),0);
    assert.equal(await page.$eval(search,n=>n.value),'');
    await page.type(search,'another');
    await clickRoute('tasks');
    assert.deepEqual(await page.$eval(search,n=>[n.value,n===document.activeElement,n.selectionStart,n.selectionEnd,
      document.querySelector('#task-results').scrollLeft,scrollY]),['Alpha',true,1,3,96,80]);

    await page.click('[data-task-card="one"] button');
    const title='dialog textarea[name=title]';
    await page.waitForSelector(title);
    await page.type(title,'draft');
    const draft=await page.$eval(title,n=>n.value);
    const dismissed=new Promise(resolve=>page.once('dialog',async d=>{await d.dismiss();resolve();}));
    await page.evaluate(()=>location.hash='projects');
    await dismissed;
    await page.waitForFunction(()=>location.hash==='#tasks');
    assert.equal(await page.$eval(title,n=>n.value),draft);
    hiddenModules=['tasks','projects'];
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.waitForSelector('dialog form[data-studio-paused]');
    assert.equal(await page.$eval(title,n=>n.readOnly && n.value),draft);
    assert.equal(await page.$('.rail-link'),null);
    hiddenModules=[];
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.waitForFunction(()=>!document.querySelector('dialog textarea[name=title]').readOnly);
    assert.equal(await page.$eval(title,n=>n.value),draft);

    for (theme of ['standard','terminal']) for (role of ['creator','admin','member','viewer']) {
      const width=360;
      await page.setViewport({width,height:740});
      await page.goto(url);
      await page.reload();
      await page.waitForSelector('html[data-theme="'+theme+'"][data-studio-role="'+role+'"] .nav-btn');
      await page.waitForSelector('[data-task-card="one"]');
      if (role==='creator') {
        await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
        await page.click('.command-trigger');
        await page.waitForSelector('#command-query:focus');
        assert.equal(await page.$eval('dialog[open]',e=>getComputedStyle(e).animationName),'none');
        assert.ok(await page.$eval('.command-panel',e=>e.scrollWidth<=e.clientWidth));
        await page.keyboard.sendCharacter('нет такой записи');
        await page.waitForSelector('#command-query:not([aria-activedescendant])');
        await page.click('.command-panel [data-action=close]');
        await page.emulateMediaFeatures([]);
      }
      assert.equal(await page.$('#nav [data-route="profile/modules"],#nav .nav-caption'),null);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+' '+role+' tasks');
      hiddenModules=['tasks','projects'];
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await page.waitForSelector('#task-results',{hidden:true});
      assert.equal(await page.$('.rail-link,.nav-btn[data-route=tasks]'),null);
      hiddenModules=[];
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await page.waitForSelector('[data-task-card="one"]');
      await page.click('#studio-switcher summary');
      await Promise.all([page.waitForNavigation(),page.click('[data-studio-switch="'+studio.id+'"]')]);
      await page.waitForSelector('.nav-btn');
      assert.equal(await page.$('#module-links-shortcut'),null);
      for (const id of ['projects','ideas','finance']) {
        await clickRoute(id);
        await page.waitForSelector('.record-sample');
        assert.ok(await page.$('.record-sample '+({projects:'.project-path',ideas:'.sample-question',finance:'.balance-example'})[id]));
        assert.equal(await page.$('.page-head .sub'),null);
        assert.equal(await page.$('.rail-link'),null);
        assert.equal(await page.$eval('main',n=>n.textContent.includes('Alpha')),false);
        assert.equal(Boolean(await page.$('.first-record button')),role!=='viewer');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+' '+role+' '+id);
        if (role==='creator') {
          await page.click('.first-record button');
          await page.waitForSelector('dialog[open] form');
          await page.keyboard.press('Escape');
          await page.waitForSelector('dialog[open]',{hidden:true});
        }
      }
      await clickRoute('documents');
      await page.waitForSelector('main[data-page=documents] .record-sample,.doc-saved');
      assert.equal(Boolean(await page.$('[data-route="documents/new"]')),role!=='viewer');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+' '+role+' documents');
      if (role==='member') {
        if (await page.evaluate(()=>document.querySelector('[data-doc-toggle]')?.offsetWidth)) await page.click('[data-doc-toggle]');
        await page.click('[data-route="documents/new"]');
        const title='#document-editor [name=title]';
        await page.waitForSelector(title);
        await page.waitForFunction(()=>location.hash==='#documents/new' && !document.querySelector('.doc-saved') && document.querySelector('#document-editor'));
        await page.type(title,'Оставить черновик');
        hiddenModules=['documents'];
        await page.evaluate(()=>window.dispatchEvent(new Event('online')));
        await page.waitForSelector('#document-editor[data-studio-paused]');
        assert.equal(await page.$eval(title,n=>n.readOnly && n.value),'Оставить черновик');
        hiddenModules=[];
        await page.evaluate(()=>window.dispatchEvent(new Event('online')));
        await page.waitForFunction(()=>!document.querySelector('#document-editor [name=title]').readOnly);
        await page.click('#document-editor [type=submit]');
        await page.waitForSelector('[data-publish]');
      }
      await page.setViewport({width:1440,height:840});
      const icons=()=>page.$$eval('.nav-btn .ico svg,.brand-mark,.studio-symbol,.profile-shortcut .profile-avatar',nodes=>nodes.map(el=>{
        const {x,y,width,height}=el.getBoundingClientRect();
        return [x,y,width,height];
      }));
      const before=await icons();
      await page.click('#rail-toggle');
      assert.deepEqual(await icons(),before);
      for (const selector of ['#profile-shortcut','.command-trigger','#studio-switcher summary']) {
        await page.waitForSelector(selector,{visible:true});
      }
      await page.click('#rail-toggle');
    }
    assert.deepEqual(errors,[]);
    console.log('Board position, draft pause, studio switch, four role views and both themes passed.');
  } finally { await page.close(); }
}
