import { checkLargeBoard, checkUsability, checkWelcome, reach } from './usability.mjs';
import { checkNetwork } from './network.mjs';
import { checkCollaboration } from './collaboration.mjs';
import { checkOnboarding } from './onboarding.mjs';
import { checkDesk } from './desk.mjs';
import { checkFlows } from './flows.mjs';
import { checkSkills } from './skills.mjs';
import { checkDocuments } from './documents.mjs';
import { checkShell } from './shell.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const executablePath=process.env.CHROME_BIN;
const {default:puppeteer}=await import(executablePath?'puppeteer-core':'puppeteer');
process.env.STUDIO_DB=':memory:';
process.env.STUDIO_PORT='4215';
process.env.AI_CONNECTIONS=JSON.stringify({main:{default:{provider:'OpenAI',model:'test-only',key:'fake'}}});
const realFetch=globalThis.fetch;
let modelCalls=0;
const modelReply=Promise.withResolvers();
globalThis.fetch=(url,options)=>{
  if (String(url).startsWith('https://api.github.com/repos/owner/repo')) {
    const sha='a'.repeat(40);
    if (url.endsWith('owner/repo')) return Response.json({full_name:'owner/repo',private:false});
    if (url.includes('commits?')) return Response.json([{sha,commit:{message:'Release '.repeat(24)}}]);
    if (url.includes('pulls?')) return Response.json([{number:17,title:'Уточнить описание '.repeat(12),state:'closed'}]);
    if (url.includes('deployments?')) return Response.json([{sha,id:5,creator:{login:'vercel[bot]'},environment:'Production'}]);
    if (url.includes('deployments/5/statuses')) return Response.json([{state:'success',environment_url:'https://demo.vercel.app'}]);
    if (url.endsWith('/status')) return Response.json({statuses:[{context:'Vercel',state:'success',target_url:'https://vercel.com/team/app/deploy'}]});
    if (url.endsWith('pulls/17')) return Response.json({state:'closed',number:17,head:{sha}});
    if (url.includes('check-runs')) return Response.json({total_count:1,check_runs:[{status:'completed',conclusion:'success'}]});
    return Response.json({sha});
  }
  if (url!=='https://api.openai.com/v1/chat/completions') return realFetch(url,options);
  if (JSON.parse(options.body).messages.at(-1).content==='DESK_TEST') return new Response('',{status:500});
  if (JSON.parse(options.body).messages[0].content.includes('SKILL_TEST'))
    return Promise.resolve(Response.json({choices:[{message:{content:'Этап, результат и риски'}}]}));
  modelCalls++;
  const content=JSON.parse(options.body).messages.at(-1).content;
  assert.match(content,/Справка по проекту/);
  assert.doesNotMatch(content,/Проверить пароль|НЕ ПЕРЕДАВАТЬ/);
  return modelReply.promise.then(()=>Response.json({
    choices:[{message:{content:'Название: Новая форма\nПриоритет: Высокий\nОписание: <b>Только предложение</b>\n- Сверить поля\n- Проверить перевод'}}]
  }));
};
await import('../local.mjs');
const origin='http://127.0.0.1:4215';
const endpoint=origin+'/api/workspace?studio=main';
const browser=await puppeteer.launch({headless:true,pipe:true,executablePath,args:['--accept-lang=ru-RU']});
const folder=await mkdtemp(join(tmpdir(),'yatam-ci-'));
const csv=join(folder,'tasks.csv');
try {
  const state={tasks:[{id:'one',title:'Alpha',stage:'todo',number:1,extra:'keep',project:'project'},{id:'two',title:'Beta',stage:'todo',number:2}],
    nextTaskNumber:3,ideas:[],projects:[{id:'project',name:'Проект',description:'Справка по проекту',notes:'НЕ ПЕРЕДАВАТЬ',stage:'development'}],services:[],models:{},transactions:[],demo:false};
  const seed=await fetch(endpoint,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:0,data:state})});
  assert.equal(seed.status,200);
  await checkWelcome(browser,origin);
  await checkOnboarding(browser,origin);
  await checkCollaboration(browser,origin);
  await checkNetwork(browser,origin);
  await checkShell(browser,origin);
  await checkUsability(browser,origin);
  await checkLargeBoard(browser,origin);
  const a=await browser.newPage(),b=await browser.newPage(),errors=[];
  for (const page of [a,b]) {
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>errors.push(error.message));
  }
  async function edit(page,id,title) {
    await page.bringToFront();
    await page.goto(origin+'/?studio=main#overview');
    await page.reload();
    for (const selector of ['.day-switch button:nth-child(2):enabled','[data-focus] .row-link[data-id="'+id+'"]']) {
      await page.waitForSelector(selector,{visible:true});
      await page.click(selector);
    }
    await page.waitForSelector('dialog #edit-form button[type=submit]:enabled');
    await page.$eval('dialog textarea[name=title]',(input,value)=>{
      input.value=value;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    },title);
  }
  async function save(page) {
    const response=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().includes('view=task'));
    await page.$eval('dialog #edit-form button[type=submit]',button=>button.click());
    return (await response).status();
  }
  await edit(a,'one','first edit');
  await edit(b,'two','second edit');
  assert.deepEqual(await Promise.all([save(a),save(b)]),[200,200]);
  const {data}=await (await fetch(endpoint)).json();
  assert.deepEqual(data.tasks.map(t=>t.title),['first edit','second edit']);
  assert.equal(data.tasks[0].extra,'keep');
  await edit(a,'one','saved title');
  await edit(b,'one','local draft');
  assert.equal(await save(a),200);
  assert.equal(await save(b),409);
  await b.waitForSelector('.task-comparison',{visible:true});
  const comparison=await b.$eval('.task-comparison',node=>node.textContent);
  for (const text of ['first edit','saved title','local draft']) assert.ok(comparison.includes(text));
  assert.equal(await b.$eval('dialog textarea[name=title]',node=>node.value),'local draft');
  await writeFile(csv,'Название;Статус\nТест CSV;В работе');
  await a.bringToFront();
  await a.goto(origin+'/?studio=main#tasks');
  await a.waitForSelector('[data-action="tasks:csv"]',{visible:true});
  await a.setViewport({width:1920,height:960});
  await a.waitForSelector('.rail-link[data-route="project/project"]');
  const menuWidth=()=>a.$eval('#studio-rail',node=>node.offsetWidth);
  const expanded=await menuWidth();
  await a.focus('#rail-toggle');
  await a.keyboard.press('Enter');
  assert.ok(await menuWidth()<expanded);
  await a.reload();
  await a.waitForSelector('#rail-toggle[aria-expanded="false"]');
  for (const selector of ['.brand','#studio-switcher summary','.command-trigger','#profile-shortcut','#nav [data-route=tasks]']) {
    await a.waitForSelector(selector,{visible:true});
  }
  await a.click('#rail-toggle');
  assert.equal(await menuWidth(),expanded);
  await a.click('.rail-link');
  await a.waitForSelector('.rail-link[aria-current="location"]');
  await a.setViewport({width:360,height:720});
  await a.evaluate(()=>location.hash='finance');
  await a.waitForSelector('#nav [data-route=finance][aria-current]');
  assert.ok(await a.$eval('#nav [aria-current]',node=>{
    const rect=node.getBoundingClientRect();
    return rect.left>=0 && rect.right<=innerWidth && document.documentElement.scrollWidth===innerWidth;
  }));
  await a.setViewport({width:1920,height:960});
  await a.click('#nav [data-route=tasks]');
  const board='#task-results';
  const card='[data-task-card="one"]';
  const lane=id=>'[data-column="'+id+'"]';
  await a.waitForSelector(card);
  assert.equal(await a.$eval(card+' .task-ticket',el=>el.textContent),'Д-1');
  assert.ok(await a.$eval(board,node=>node.clientWidth>1500 && node.scrollWidth===node.clientWidth));
  await a.focus(board);
  await a.keyboard.press('Tab');
  assert.ok(await a.$eval('.task-lane-head button',node=>node===document.activeElement));
  await a.setRequestInterception(true);
  let pending;
  const intercept=req=>{
    if (req.method()==='PUT' && req.url().includes('/api/workspace')) pending.resolve(req);
    else req.continue();
  };
  a.on('request',intercept);
  async function drop(target) {
    pending=Promise.withResolvers();
    const from=await (await a.$(card)).boundingBox();
    const to=await (await a.$(lane(target))).boundingBox();
    await a.mouse.move(from.x+20,from.y+20);
    await a.mouse.down();
    await a.mouse.move(to.x+60,to.y+160,{steps:10});
    await a.mouse.up();
    // The request is still blocked here, including when moving into an empty lane.
    assert.ok(await a.$(lane(target)+' '+card));
    assert.equal(await a.$eval(lane(target)+' .lane-count',n=>n.textContent),'1');
    return pending.promise;
  }
  const moving=await drop('doing');
  const persisted=a.waitForResponse(r=>r.request()===moving);
  await moving.continue();
  assert.ok((await persisted).ok());
  await a.reload();
  await a.waitForSelector(lane('doing')+' '+card);
  const rejected=await drop('done');
  await rejected.respond({status:503,contentType:'application/json',body:'{"message":"Test rejection"}'});
  await a.waitForSelector(lane('doing')+' '+card);
  assert.equal(await a.$eval(lane('done')+' .lane-count',n=>n.textContent),'0');
  await a.setRequestInterception(false);
  a.off('request',intercept);
  await a.setViewport({width:375,height:760});
  assert.ok(await a.$eval(board,node=>node.scrollWidth>node.clientWidth && document.documentElement.scrollWidth===innerWidth));
  await a.$eval(card,node=>{
    node.querySelector('.board-task-title').textContent='ОченьДлинноеНазвание'.repeat(8);
    node.querySelector('.task-project-name').textContent='Проект'.repeat(30);
  });
  assert.ok(await a.$eval(card,node=>node.scrollWidth===node.clientWidth && node.clientWidth>=250));
  await a.setViewport({width:1280,height:800});
  await a.click('[data-action="tasks:csv"]');
  await (await a.waitForSelector('#task-import input[type=file]')).uploadFile(csv);
  await a.waitForSelector('#task-import [type=submit]:enabled');
  await a.click('#task-import [type=submit]');
  await a.waitForSelector('#task-import',{hidden:true});
  const last=(await (await fetch(endpoint)).json()).data.tasks.at(-1);
  assert.equal(last.title,'Тест CSV');
  assert.equal(last.stage,'doing');
  await a.goto(origin+'/?studio=main#ideas');
  await a.waitForSelector('main [data-action="idea-create"]',{visible:true});
  await a.click('main [data-action="idea-create"]');
  await a.waitForSelector('#idea-create input[name=title]',{visible:true});
  await a.type('#idea-create input[name=title]','Standalone idea');
  await a.click('#idea-create [data-entry-tab=extra]');
  await a.waitForSelector('#idea-create [name=test]',{visible:true,timeout:2000});
  await a.click('#idea-create [data-entry-tab=main]');
  assert.equal(await a.$eval('#idea-create [name=title]',el=>el.value),'Standalone idea');
  const savedResponse=a.waitForResponse(r=>r.request().method()==='PUT' && r.url().includes('/api/workspace'));
  await a.click('#idea-create button[type=submit]');
  const response=await savedResponse;
  assert.equal(response.status(),200);
  assert.equal(new URL(response.url()).searchParams.get('view'),'record');
  const latest=await (await fetch(endpoint)).json();
  assert.equal(latest.data.ideas.at(-1).title,'Standalone idea');
  assert.equal(latest.data.tasks.at(-1).title,last.title);
  const post=async(view,body)=>{
    const response=await fetch(endpoint+'&view='+view,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.equal(response.status,200);
    return response.json();
  };
  const entry=await post('connect',{task:'one',action:'create',prompt:'private'});
  const {receipt}=await post('connect-client',{action:'claim',code:entry.code});
  await post('connect-client',{action:'start',code:receipt});
  await post('connect-client',{action:'finish',code:receipt,answer:'private result'});
  await post('connect',{action:'cancel',task:'one',id:entry.id,state:'done'});
  const secret=crypto.randomUUID().replaceAll('-','').repeat(2);
  const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))).toString('hex');
  const paired=await fetch(origin+'/api/profile?view=devices',{method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'pair',name:'Test PC',hash})});
  const device=await paired.json();
  await post('connect-client',{action:'activate',secret,id:device.id,opencode:true});
  await a.bringToFront();
  await a.goto(origin+'/?studio=main#overview');
  await a.reload();
  await reach(a,'.day-switch button:nth-child(2):enabled','Enter');
  await reach(a,'[data-focus] .row-link[data-id="one"]','Enter');
  await reach(a,'dialog [data-task-tab=ai]','Enter');
  await a.setRequestInterception(true);
  const offline=req=>req.url().includes('view=devices')?req.abort():req.continue();
  a.on('request',offline);
  await reach(a,'dialog [data-agent]:enabled','End');
  await a.waitForFunction(()=>document.querySelector('dialog [data-state]').textContent.includes('Не удалось загрузить компьютеры'));
  await a.setRequestInterception(false);
  a.off('request',offline);
  await reach(a,'dialog [data-refresh-code]','Enter');
  await a.waitForSelector('dialog [data-job-log] button[aria-controls]',{visible:true});
  await reach(a,'dialog [data-job-log] button[aria-controls]','Enter');
  const log=await a.$eval('dialog [data-jobs]',node=>node.innerText);
  assert.match(log,/Доставлено/);
  assert.doesNotMatch(log,/private/);
  const program='dialog [data-engine=opencode]';
  await a.waitForSelector(program,{visible:true});
  await a.setViewport({width:390,height:844});
  await reach(a,program);
  await a.keyboard.press('Space');
  await a.waitForSelector(program+'[aria-pressed=true]');
  assert.match(await a.$eval('dialog [data-help]',el=>el.innerText),/обучения/);
  assert.ok(await a.$eval('dialog [data-connect]',el=>el.scrollWidth<=el.clientWidth && el.clientWidth<390));
  await a.setViewport({width:1280,height:900});
  await reach(a,'dialog [data-intent] button:last-child','Space');
  assert.match(await a.$eval('dialog [data-intent-help]',el=>el.textContent),/список шагов/);
  assert.equal(await a.$eval('dialog .task-modal-footer',el=>el.offsetHeight),0);
  await reach(a,'dialog [data-create-code]','Enter');
  await a.waitForFunction(()=>document.querySelector('dialog [data-state]').textContent.includes('OpenCode'));
  const picked=await post('connect-client',{action:'poll',secret,id:device.id,opencode:true});
  assert.equal(picked.engine,'opencode');
  assert.match(picked.prompt,/Составь план/);
  await post('connect-client',{action:'start',code:picked.receipt});
  await post('connect-client',{action:'finish',code:picked.receipt,answer:'- Проверить форму регистрации с очень длинным адресом электронной почты и убедиться, что сообщение об ошибке видно целиком\n- Проверить пароль'});
  await reach(a,'dialog [data-refresh-code]','Enter');
  const check='dialog [data-review] label:last-of-type input';
  await a.waitForSelector(check,{visible:true});
  assert.ok(await a.$eval('dialog [data-review]',e=>document.activeElement===e));
  await reach(a,check);
  await a.keyboard.press('Space');
  await a.waitForSelector('dialog [data-accept]',{visible:true});
  for (const width of [360,1280]) {
    await a.setViewport({width,height:900});
    await a.$eval('dialog [data-accept]',el=>el.scrollIntoView({block:'center'}));
    assert.ok(await a.$eval('dialog [data-accept]',el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
    assert.ok(await a.$eval('dialog [data-review]',el=>el.scrollWidth<=el.clientWidth && el.clientWidth<innerWidth));
  }
  assert.match(await a.$eval('dialog [data-count]',e=>e.textContent),/1/);
  await reach(a,'dialog [data-accept]','Enter');
  await a.waitForSelector('dialog[open]',{hidden:true});
  const afterPlan=await (await fetch(endpoint)).json();
  assert.deepEqual(afterPlan.data.tasks.find(t=>t.id==='one').subtasks.map(s=>s.title),['Проверить пароль']);
  await edit(a,'one','saved title');
  await a.click('dialog [data-task-tab=ai]');
  await a.waitForSelector('#dialog [data-send]:enabled',{visible:true});
  await a.click('dialog [data-intent] button:last-child');
  assert.match(await a.$eval('#dialog [data-model]',el=>el.innerText),/Платит студия/);
  await a.click('dialog [data-materials] > button');
  await a.waitForSelector('dialog .plan-sources input',{visible:true});
  assert.equal(await a.$eval('dialog .plan-sources',el=>el.querySelectorAll(':checked').length),0);
  await a.click('dialog .plan-sources input');
  await a.click('dialog [data-insert]');
  assert.match(await a.$eval('dialog [data-assistant] textarea',el=>el.value),/Справка по проекту/);
  await a.click('#dialog [data-send]');
  await a.waitForFunction(()=>document.querySelector('dialog [data-state]').textContent.includes('Выполняется'));
  modelReply.resolve();
  await a.waitForSelector(check,{visible:true});
  await a.keyboard.press('Escape');
  await edit(a,'one','saved title');
  await a.click('dialog [data-task-tab=ai]');
  await a.waitForSelector(check,{visible:true});
  await a.setViewport({width:390,height:844});
  assert.equal(await a.$('dialog .plan-field b'),null);
  await a.focus('dialog [data-plan-field=priority]');
  await a.keyboard.press('Space');
  await a.focus(check);
  await a.keyboard.press('Space');
  await a.click('dialog [data-accept]');
  await a.waitForSelector('dialog[open]',{hidden:true});
  assert.equal(modelCalls,1);
  const updated=await (await fetch(endpoint)).json();
  const saved=updated.data.tasks.find(t=>t.id==='one');
  assert.equal(saved.priority,'high');
  assert.equal(saved.title,'saved title');
  assert.ok(!saved.description);
  await edit(a,'one','saved title');
  await a.click('dialog [data-task-tab=journal]');
  await a.waitForSelector('dialog [data-plan-journal] [data-outcome=accepted]',{visible:true});
  const journalText=await a.$eval('dialog [data-plan-journal]',el=>el.innerText);
  assert.match(journalText,/Приоритет/);
  assert.doesNotMatch(journalText,/Только предложение|Проверить пароль|Справка по проекту/);
  await a.keyboard.press('Escape');
  assert.deepEqual(updated.data.tasks.find(t=>t.id==='one').subtasks.map(s=>s.title),['Проверить пароль','Проверить перевод']);
  await a.setViewport({width:1280,height:900});
  await a.goto(origin+'/?studio=main#profile/team');
  await a.waitForSelector('[data-team-tab=agents]',{visible:true});
  await a.focus('[data-team-tab=agents]');
  await a.keyboard.press('Space');
  await a.waitForSelector('[data-policy]');
  await a.focus('[data-auto]');
  await a.keyboard.press('Space');
  await a.focus('[data-policy]');
  await a.keyboard.press('Space');
  await a.waitForFunction(()=>document.querySelector('[data-agents=studio]').innerText.includes('расписание остановлено'));
  const secondEditor=await browser.newPage();
  secondEditor.setDefaultTimeout(10000);
  secondEditor.on('pageerror',error=>errors.push(error.message));
  await a.bringToFront();
  await checkDocuments(a,secondEditor,origin);
  await secondEditor.close();
  await checkSkills(a,origin);
  await checkFlows(a,origin);
  await checkDesk(a,origin);
  await a.goto(new URL('../dist/public/brandbook.html',import.meta.url).href);
  const colors=await a.$$eval('.tone',nodes=>nodes.map(el=>[el.querySelector('code').textContent,el.style.getPropertyValue('--tone')]));
  assert.equal(colors.length,18);
  for (const [key,color] of colors) assert.equal(await b.evaluate(k=>getComputedStyle(document.documentElement).getPropertyValue(k).trim(),key),color);
  for (const width of [390,1280]) {
    await a.setViewport({width,height:900});
    assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      [...document.querySelectorAll('nav a')].every(a=>document.querySelector(a.hash))));
  }
  assert.deepEqual(errors,[]);
  console.log('Concurrent writes, comparison, draft retention, CSV, independent idea creation and Connect history passed.');
} finally {
  await browser.close();
  await unlink(csv).catch(()=>{});
  await rmdir(folder);
}
process.exit(0);
