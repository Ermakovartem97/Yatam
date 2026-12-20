import { mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { setup, empty, project, task } from './fixture.mjs';

export async function checkCollaboration(browser,origin) {
  const members=Array.from({length:10},(_,i)=>'editor'+i);
  const cleanup=[];
  // libSQL can keep the file locked until process exit on Windows. CI checks disk persistence on Linux.
  const folder=process.platform==='win32'?null:await mkdtemp(join(tmpdir(),'yatam-team-'));
  const localFile=folder && join(folder,'team.db');
  const {call,workspace,access,write,reconnect}=await setup({after:fn=>cleanup.push(fn)},{members,localFile});
  const tasks=members.map((id,i)=>({...task,id,title:'Макет '+i,number:i+1}));
  const read=async()=> (await (await workspace()).json()).data;
  const contexts=[];
  const title='dialog[open] textarea[name=title]';
  const edit=async(page,id,value)=>{
    await page.$eval('.board-task-title[data-id="'+id+'"]',button=>button.click());
    await page.waitForSelector('dialog[open] #edit-form button[type=submit]:enabled');
    await page.$eval(title,(field,text)=>{
      field.value=text;
      field.dispatchEvent(new Event('input',{bubbles:true}));
    },value);
  };
  const submit=async page=>{
    const response=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().includes('view=task'));
    await page.$eval('dialog #edit-form button[type=submit]',button=>button.click());
    return (await response).status();
  };
  const sync=page=>page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  const board=async(page,expected)=>{
    await page.waitForFunction(titles=>[...document.querySelectorAll('.board-task-title')].map(e=>e.textContent).sort().join('|')===titles,
      {polling:100},expected.slice().sort().join('|'));
  };
  try {
    assert.ok((await write({...empty(),projects:[project],tasks,nextTaskNumber:11},0,['tasks','projects'])).ok);
    const pages=await Promise.all(members.map(async user=>{
      const context=await browser.createBrowserContext();
      contexts.push(context);
      const page=await context.newPage();
      page.setDefaultTimeout(12000);
      await page.setRequestInterception(true);
      page.on('request',async request=>{
        const url=new URL(request.url());
        if (!url.pathname.startsWith('/api/')) return request.continue();
        const response=await call(url.pathname+url.search,user,request.postData()?JSON.parse(request.postData()):undefined,request.method());
        return request.respond({status:response.status,contentType:response.headers.get('content-type'),body:Buffer.from(await response.arrayBuffer())});
      });
      await page.goto(origin+'/?studio=main#tasks');
      await board(page,tasks.map(t=>t.title));
      return page;
    }));
    const each=fn=>Promise.all(pages.map(fn));
    const updated=members.map((_,i)=>'Готово '+i);
    await each((p,i)=>edit(p,members[i],updated[i]));
    assert.deepEqual(await each(submit),members.map(()=>200));
    await each(sync);
    await each(p=>board(p,updated));
    console.log('10 isolated sessions converged after independent edits');
    await each((p,i)=>edit(p,members[0],'План '+i));
    const results=await each(submit);
    assert.equal(results.filter(s=>s===200).length,1);
    assert.equal(results.filter(s=>s===409).length,9);
    const winner=results.indexOf(200);
    updated[0]='План '+winner;
    const probe=pages[(winner+1)%pages.length];
    await probe.setViewport({width:360,height:720});
    await probe.bringToFront();
    await probe.waitForSelector('.task-comparison',{visible:true});
    const dismiss=async action=>{
      const prompt=new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('Missing draft confirmation')),3000);
        probe.once('dialog',async d=>{clearTimeout(timeout); await d.dismiss(); resolve();});
      });
      await Promise.all([prompt,action()]);
      assert.equal(await probe.$eval(title,e=>e.value),'План '+((winner+1)%pages.length));
    };
    await probe.waitForSelector('.studio-dialog-note',{visible:true});
    await probe.waitForSelector('.studio-dialog-note [data-copy-draft]:enabled',{visible:true});
    assert.ok(await probe.$('.task-modal-footer button[type=submit]:disabled'));
    assert.match(await probe.$eval('.studio-dialog-note',el=>el.textContent),/открой задачу заново/);
    assert.ok(await probe.$eval('.task-modal-close',el=>{
      const r=el.getBoundingClientRect();
      return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
    }));
    await dismiss(()=>probe.keyboard.press('Escape'));
    await dismiss(()=>probe.click('.task-modal-close'));
    await each(async(p,i)=>{
      if (i===winner) return;
      await p.waitForSelector('.task-comparison',{visible:true});
      assert.ok(await p.$eval('.task-comparison',(table,text)=>table.textContent.includes(text),updated[0]));
      assert.equal(await p.$eval(title,field=>field.value),'План '+i);
      p.once('dialog',d=>d.accept());
      await p.$eval('.task-modal-close',el=>el.click());
    });
    await each(p=>board(p,updated));
    const snapshot=await read();
    assert.deepEqual(snapshot.tasks.map(t=>t.title),updated);
    console.log('1 winning write, 9 recoverable drafts, all boards synchronized');
    const page=pages[0], email=members[0]+'@example.test';
    const role=async role=>{
      assert.equal((await access(role?{action:'grant',email,role}:{action:'revoke',email})).status,200);
      await sync(page);
    };
    await edit(page,members[0],'Черновик');
    await role('viewer');
    await page.waitForSelector('dialog [data-studio-paused]');
    assert.equal(await page.$eval(title,e=>e.readOnly && e.value),'Черновик');
    const attempt=()=>call('/api/workspace?studio=main&view=task',members[0],{action:'update',revision:12,task:tasks[0]});
    assert.equal((await attempt()).status,403);
    await role('member');
    await page.waitForFunction(selector=>document.querySelector(selector)?.readOnly===false,{},title);
    assert.equal(await page.$eval(title,e=>e.value),'Черновик');
    await role(null);
    await page.waitForSelector('html[data-studio-role=none]');
    assert.equal(await page.$('dialog[open],.board-task-title'),null);
    assert.equal((await attempt()).status,403);
    assert.equal((await workspace(members[0])).status,403);
    await Promise.all(pages.slice(1).map(async p=>{await p.reload(); await board(p,updated);}));
    assert.deepEqual(await read(),snapshot);
    await Promise.all(contexts.splice(0).map(c=>c.close()));
    if (localFile) {
      await reconnect();
      assert.deepEqual(await read(),snapshot);
      assert.equal((await workspace(members[0])).status,403);
      console.log('Database reopen passed');
    }
    console.log('Role downgrade, restoration, revocation and reload passed');
  } finally {
    await Promise.all(contexts.map(c=>c.close()));
    cleanup.forEach(fn=>fn());
    if (localFile) {
      await unlink(localFile);
      await rmdir(folder);
    }
  }
}
