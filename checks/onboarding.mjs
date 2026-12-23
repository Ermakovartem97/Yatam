import assert from 'node:assert/strict';
import { setup } from './fixture.mjs';

export async function checkOnboarding(browser,origin) {
  for (const ownerLanguage of ['ru','en']) for (const width of [320,768,1280]) {
    const memberLanguage=ownerLanguage==='ru'?'en':'ru';
    const cleanup=[];
    const {call}=await setup({after:fn=>cleanup.push(fn)});
    const contexts=[];
    const createPage=async (identity,language)=>{
      const context=await browser.createBrowserContext();
      contexts.push(context);
      const page=await context.newPage();
      await page.evaluateOnNewDocument(lang=>Object.defineProperty(navigator,'language',{value:lang}),language);
      await page.setViewport({width,height:800});
      page.setDefaultTimeout(5000);
      let user=identity;
      await page.setRequestInterception(true);
      page.on('request',async request=>{
        const url=new URL(request.url());
        if (!url.pathname.startsWith('/api/')) return request.continue();
        // Substitute only the external OAuth round trip. Studio data and invitations use the hosted handler.
        if (url.pathname==='/api/auth/login') {
          user='stranger';
          return request.respond({status:302,headers:{location:origin+'/'}});
        }
        const response=await call(url.pathname+url.search,user,request.postData()?JSON.parse(request.postData()):undefined,request.method());
        return request.respond({status:response.status,contentType:response.headers.get('content-type'),body:Buffer.from(await response.arrayBuffer())});
      });
      return page;
    };
    const owner=await createPage('anonymous',ownerLanguage);
    const activate=async (page,selector)=>{
      const el=await page.waitForSelector(selector,{visible:true});
      await el.focus();
      await page.keyboard.press('Enter');
    };
    try {
      await owner.goto(origin);
      await activate(owner,'.start');
      await activate(owner,'.auth-github');
      const field=await owner.waitForSelector('#studio-create-inline input',{visible:true});
      await field.type('Мастерская северного дизайна');
      await owner.keyboard.press('Enter');
      const nextStep=async selector=>{
        await owner.waitForSelector(selector+':focus',{visible:true});
        assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
          document.activeElement.getBoundingClientRect().bottom<=innerHeight));
        await owner.keyboard.press('Enter');
      };
      await nextStep('.studio-setup [data-action=project]');
      await owner.waitForSelector('#edit-form [name=name]',{visible:true});
      await owner.type('#edit-form [name=name]','Запуск сайта мастерской');
      await activate(owner,'#edit-form button[type=submit]:enabled');
      await nextStep('.project-setup [data-action=task]');
      await owner.waitForSelector('#edit-form textarea[name=title]',{visible:true});
      await owner.type('#edit-form textarea[name=title]','Согласовать макет');
      await activate(owner,'#edit-form button[type=submit]:enabled');
      const invite='.project-setup [data-route^="profile/team/setup"]';
      await owner.waitForSelector(invite,{visible:true});
      assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.match(await owner.$eval('.project-setup h2 + p',el=>el.textContent),ownerLanguage==='ru'?/Д-1 · Согласовать макет/:/T-1 · Согласовать макет/);
      await nextStep('.project-setup [data-route$="/tasks"]');
      const checkBoard=async ()=>{
        await owner.waitForSelector('.board-task-title',{visible:true});
        assert.match(owner.url(),/#project\/[^/]+\/tasks$/);
        assert.deepEqual(await owner.$$eval('.board-task-title',nodes=>nodes.map(el=>el.textContent)),['Согласовать макет']);
      };
      await checkBoard();
      const quick=async action=>{
        await activate(owner,'[data-action=quick]');
        await owner.waitForSelector('.dialog-list [data-action="'+action+'"]:focus');
        await owner.keyboard.press('Escape');
      };
      await activate(owner,'[data-action=quick]');
      await owner.waitForSelector('.dialog-list [data-action=task]:focus');
      await owner.keyboard.press('Enter');
      await owner.waitForSelector('.task-modal-project');
      assert.equal(await owner.$eval('.task-modal-project',el=>el.textContent),'Запуск сайта мастерской');
      await owner.keyboard.press('Escape');
      await owner.reload();
      await checkBoard();
      for (const [module,action] of Object.entries({finance:'transaction',ideas:'idea-create',documents:'documents:new',tasks:'task'})) {
        await activate(owner,'#nav [data-route="'+module+'"]');
        await owner.waitForSelector('main[data-page="'+module+'"]');
        await quick(action);
      }
      await activate(owner,'#nav [data-route=overview]');
      await activate(owner,'main [data-action=idea-create]');
      await owner.waitForSelector('#idea-create [name=title]:focus');
      await owner.keyboard.press('Escape');
      assert.match(owner.url(),/#overview$/);
      const overview=await owner.$('main [data-customize-overview]');
      await activate(owner,'#nav [data-route=overview]');
      assert.ok(await overview.evaluate(el=>el.isConnected));
      await activate(owner,'#nav [data-route=projects]');
      await activate(owner,'.project-row-name');
      await checkBoard();
      await activate(owner,'nav.tabs [data-route$="/start"]');
      await activate(owner,invite);
      await owner.waitForSelector('[data-invite-link-role]:focus');
      await activate(owner,'[data-invite-create=link]');
      await owner.waitForSelector('[data-invite-copy]:focus');
      const link=await owner.$eval('[data-invite-message]',el=>el.value.split('\n').find(line=>line.startsWith(location.origin+'/#invite/')));
      assert.ok(link);
      assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await activate(owner,'.profile-setup-back');
      await owner.waitForSelector(invite,{visible:true});
      const colleague=await createPage('member',memberLanguage);
      await colleague.goto(link);
      await activate(colleague,'[data-invite-accept]');
      await activate(colleague,'#nav [data-route=tasks]');
      // Read both labels in one frame after the board transition exposes the card text.
      const card=await colleague.waitForFunction(()=>{
        const first=document.querySelector('.board-task');
        const title=first?.querySelector('.board-task-title');
        const text=first?.innerText.trim();
        return title?.getClientRects().length && text ? {title:title.textContent,text} : false;
      });
      const {title,text}=await card.jsonValue();
      assert.equal(title,'Согласовать макет');
      assert.match(text,/Запуск сайта мастерской/);
      assert.equal(await colleague.$eval('.task-lane-head h2',e=>e.innerText),memberLanguage==='ru'?'К выполнению':'To do');
      assert.equal(await colleague.$eval('.task-ticket',e=>e.innerText),memberLanguage==='ru'?'Д-1':'T-1');
      for (const [page,lang] of [[owner,ownerLanguage],[colleague,memberLanguage]]) {
        assert.equal(await page.evaluate(()=>document.documentElement.lang),lang);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      console.log('Onboarding and colleague access passed at '+width+'px, '+ownerLanguage+' / '+memberLanguage);
    } finally {
      await Promise.all(contexts.map(context=>context.close()));
      cleanup.forEach(fn=>fn());
    }
  }
}
