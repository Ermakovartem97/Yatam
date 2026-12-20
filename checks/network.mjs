import assert from 'node:assert/strict';
import { setup, empty } from './fixture.mjs';

export async function checkNetwork(browser,origin) {
  const cleanup=[];
  const {call,workspace,write}=await setup({after:fn=>cleanup.push(fn)});
  const context=await browser.createBrowserContext();
  const page=await context.newPage();
  page.setDefaultTimeout(6500);
  let mode='',puts=0,pages=0;
  const firstPage=Promise.withResolvers(),allowAccess=Promise.withResolvers();
  const delayed=Promise.withResolvers(),release=Promise.withResolvers();
  await page.setRequestInterception(true);
  page.on('request',async request=>{
    const url=new URL(request.url());
    if (!url.pathname.startsWith('/api/')) return request.continue();
    const workspaceRequest=url.pathname==='/api/workspace';
    if (url.pathname==='/api/access' && url.searchParams.has('sync')) await allowAccess.promise;
    const saving=workspaceRequest && request.method()==='PUT';
    if (saving) puts++;
    if (workspaceRequest && url.searchParams.get('view')==='page') pages++;
    if ((workspaceRequest || url.pathname==='/api/access') && mode==='offline') return request.abort('internetdisconnected');
    if (saving && mode==='unavailable') return request.respond({status:503,contentType:'application/json',
      body:JSON.stringify({message:'Временная ошибка'})});
    if (saving && mode==='delay') {
      delayed.resolve();
      await release.promise;
    }
    const response=await call(url.pathname+url.search,'owner',request.postData()?JSON.parse(request.postData()):undefined,request.method());
    if (saving && ['lost','lostOnce'].includes(mode)) {
      assert.ok(response.ok);
      mode=mode==='lostOnce'?'':'offline';
      return request.abort('connectionreset');
    }
    await request.respond({status:response.status,contentType:response.headers.get('content-type'),body:Buffer.from(await response.arrayBuffer())});
    if (workspaceRequest && url.searchParams.get('view')==='page') firstPage.resolve();
  });
  const click=async selector=>(await page.waitForSelector(selector,{visible:true})).click();
  const read=async()=> (await (await workspace()).json()).data;
  try {
    assert.ok((await write(empty(),0,['tasks'])).ok);
    await page.goto(origin+'/?studio=main#tasks');
    // Data may arrive before permissions, but must never render before them.
    let pageTimeout;
    try {
      await Promise.race([firstPage.promise,new Promise((_,reject)=>{
        pageTimeout=setTimeout(()=>reject(Error('Workspace read waited for access')),5000);
      })]);
      assert.equal(await page.$('.first-record [data-action=task]'),null);
    } finally { clearTimeout(pageTimeout); allowAccess.resolve(); }
    await page.waitForSelector('.first-record [data-action=task]');
    mode='offline';
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForSelector('#studio-sync-note',{visible:true});
    mode='';
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.waitForSelector('#studio-sync-note',{hidden:true});
    assert.equal(pages,1,'unchanged workspace should not be fetched again');
    await click('.first-record [data-action=task]');
    const title='#edit-form textarea[name=title]',submit='#edit-form button[type=submit]:enabled';
    await page.waitForSelector(title);
    await page.type(title,'Проверить отправку');
    mode='offline';
    await click(submit);
    await page.waitForSelector('#edit-form .dialog-error',{visible:true});
    assert.equal((await read()).tasks.length,0);
    assert.equal(await page.$eval(title,e=>e.value),'Проверить отправку');
    mode='lost';
    await click(submit);
    await page.waitForFunction(()=>document.querySelector('#edit-form button[type=submit]:enabled') && document.querySelector('#edit-form .dialog-error:not([hidden])'));
    assert.equal((await read()).tasks.length,1);
    mode='';
    await click(submit);
    await page.waitForSelector('.board-task-title',{visible:true});
    assert.equal((await read()).tasks.length,1,'Retry created a duplicate');
    await click('.board-task-title');
    await page.waitForSelector(title);
    await page.type(title,' повторно');
    mode='delay';
    const before=puts;
    await click(submit);
    const timeout=setTimeout(()=>delayed.reject(Error('Delayed write did not start')),6500);
    try { await delayed.promise; } finally { clearTimeout(timeout); }
    await new Promise(resolve=>setTimeout(resolve,1000));
    assert.ok(await page.$('#edit-form[inert] button[type=submit]:disabled'));
    await page.$eval('#edit-form',form=>form.requestSubmit());
    assert.equal(puts,before+1);
    release.resolve();
    await page.waitForSelector('dialog[open]',{hidden:true});
    assert.equal(puts,before+1);
    mode='';
    await click('.board-task-title');
    await page.waitForSelector(title);
    await page.$eval(title,el=>{el.value='Новая версия';el.dispatchEvent(new Event('input',{bubbles:true}));});
    mode='lostOnce';
    const sent=puts;
    await click(submit);
    await page.waitForSelector('dialog[open]',{hidden:true});
    assert.equal(puts,sent+1);
    assert.equal((await read()).tasks[0].title,'Новая версия');
    await page.goto(origin+'/?studio=main#projects');
    await click('.first-record [data-action=project]');
    await page.waitForSelector('#edit-form [name=name]');
    await page.type('#edit-form [name=name]','Новый сайт');
    mode='unavailable';
    await click(submit);
    await page.waitForSelector('#edit-form .dialog-error',{visible:true});
    assert.equal((await read()).projects.length,0);
    assert.equal(await page.$eval('#edit-form [name=name]',e=>e.value),'Новый сайт');
    mode='lost';
    await click(submit);
    await page.waitForSelector('#edit-form:not([inert]) button[type=submit]:enabled');
    assert.equal((await read()).projects.length,1);
    mode='';
    await click(submit);
    await page.waitForSelector('.project-setup');
    assert.equal((await read()).projects.length,1);
    await page.goto(origin+'/?studio=main#documents/new');
    await page.waitForSelector('#document-editor [name=title]');
    await page.type('#document-editor [name=title]','Бриф');
    await page.type('#document-editor [name=body]','Содержание');
    mode='lost';
    await click('#document-editor [type=submit]');
    await page.waitForSelector('#document-editor:not([inert]) [type=submit]:enabled');
    mode='';
    await click('#document-editor [type=submit]');
    await page.waitForSelector('[data-publish]');
    const docs=await (await workspace('owner','main','&view=documents')).json();
    assert.equal(docs.documents.length,1);
    console.log('Offline draft, lost acknowledgements, retry and double submission passed');
  } finally {
    release.resolve();
    await context.close();
    cleanup.forEach(fn=>fn());
  }
}
