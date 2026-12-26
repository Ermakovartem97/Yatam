import assert from 'node:assert/strict';
const executablePath=process.env.CHROME_BIN;
const {default:puppeteer}=await import(executablePath?'puppeteer-core':'puppeteer');
process.env.STUDIO_DB=':memory:';
process.env.STUDIO_PORT='4292';
await import('../local.mjs');
const origin='http://127.0.0.1:4292';
const url=origin+'/?studio=main#';
const browser=await puppeteer.launch({headless:true,pipe:true,executablePath,args:['--accept-lang=ru-RU']});
try {
  const title='Создать проект';
  const data={tasks:[{id:'one',title,stage:'todo',number:1}],nextTaskNumber:2,ideas:[],projects:[],services:[],models:{},transactions:[],demo:false};
  const seed=await fetch(origin+'/api/workspace?studio=main',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:0,data})});
  assert.equal(seed.status,200);
  const page=await browser.newPage(),errors=[];
  for (const [lang,label] of [['ru','Исходный код'],['en','Source code']]){
    for (const width of [320,1280]){
      await page.setViewport({width,height:850});
      await page.goto(origin+'/about.html?lang='+lang);
      const links=await page.$$eval('#source a',nodes=>nodes.map(a=>[a.innerText,a.href]));
      assert.equal(links[0][0],label);
      assert.equal(links[1][0],'AGPL-3.0-only');
      assert.match(links[0][1],/^https:\/\/github\.com\/[^/]+\/[^/]+\/tree\/(main|[0-9a-f]{40})$/);
      assert.equal(links[1][1],links[0][1].replace('/tree/','/blob/')+'/LICENSE');
      await page.focus('#source a');
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(()=>document.activeElement.relList.contains('license') && document.documentElement.scrollWidth<=innerWidth));
      await page.goto(origin+'/connect.html?lang='+lang);
      assert.deepEqual(await page.$$eval('main p a',nodes=>nodes.map(a=>[a.innerText,a.href])),links);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
  }
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  const picker='#profile-settings select[name=language]';
  const settings=async (page,lang)=>{
    await page.waitForSelector('html[lang='+lang+'] '+picker,{visible:true});
    assert.equal(await page.$eval(picker,e=>e.value),lang);
  };
  const change=async lang=>{
    await page.select(picker,lang);
    await Promise.all([page.waitForNavigation(),page.click('.profile-footer button[type=submit]')]);
    await settings(page,lang);
  };
  await page.goto(url+'profile/settings');
  await settings(page,'ru');
  async function checkTicket(alias){
    await page.goto(url+'tasks');
    const field='input[data-filter="taskSearch"]';
    await page.waitForSelector(field,{visible:true});
    await page.type(field,alias);
    await page.waitForFunction((selector,query)=>document.querySelector(selector)?.value===query &&
      document.querySelector('.board-task')?.innerText.includes('Создать проект'),{},field,alias);
    await page.type(field,'9');
    await page.waitForFunction(()=>!document.querySelector('.board-task'));
    await page.focus(field);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.board-task');
    await page.goto(url+'profile/settings');
    await page.waitForSelector(picker,{visible:true});
  }
  await checkTicket('T-1');
  await change('en');
  await checkTicket('Д-1');
  assert.equal(await page.evaluate(async ()=>{
    const {readResponse}=await import('/en/messages.js');
    const result=await readResponse(Response.json({message:'Проверь поля и настройки профиля.'},{status:400}));
    return result.message;
  }),'Check profile fields and settings.');
  const formats=await page.evaluate(async ()=>{
    const {rub,dueText}=await import('/en/core/ui.js');
    return [rub(1000),rub(1000000.25),dueText('2026-12-17')];
  });
  assert.match(formats[0],/1,000$/);
  assert.match(formats[1],/1,000,000\.25$/);
  assert.equal(formats[2],'Dec 17');
  await page.reload();
  await settings(page,'en');
  const other=await (await browser.createBrowserContext()).newPage();
  await other.goto(url+'profile/settings');
  await settings(other,'en');
  await other.close();
  for (const width of [1280,320]){
    await page.setViewport({width,height:850});
    for (const route of ['overview','tasks','projects','ideas','finance','documents','skills','flows','inbox','profile/settings']){
      await page.goto(url+route);
      await page.waitForFunction(()=>document.querySelector('#main h1') && !document.querySelector('#main [aria-busy=true]'));
      await new Promise(resolve=>setTimeout(resolve,140));
      const body=await page.$eval('#main',e=>e.innerText);
      assert.doesNotMatch(body.replaceAll(title,'').replaceAll('Русский',''),/[а-яё]/i,route);
      assert.match(body,/^[A-Z]/,route);
      if (route==='profile/settings') assert.match(body,/Source code · AGPL-3.0-only/);
      if (route==='finance') assert.match(body,/25,500/);
      if (route==='tasks') assert.ok(body.includes(title));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    }
  }
  await change('ru');
  const login=await (await browser.createBrowserContext()).newPage();
  await login.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'language',{value:'en-GB'}));
  await login.setRequestInterception(true);
  const requests=[];
  login.on('request',req=>{
    if (new URL(req.url()).pathname==='/api/auth/email') {
      requests.push(req);
      return;
    }
    return new URL(req.url()).pathname==='/api/auth/session'
    ?req.respond({status:200,contentType:'application/json',body:JSON.stringify({provider:'github',authenticated:false,ready:true,emailLogin:true})})
    :req.continue();
  });
  await login.goto(origin+'/');
  await login.waitForSelector('html[lang=en] .sample',{timeout:5000});
  assert.doesNotMatch(await login.evaluate(()=>document.body.innerText),/[а-яё]/i);
  await login.goto(origin+'/?login=1');
  const address='#email-login input[name=email]';
  await login.waitForSelector(address);
  assert.equal(await login.$eval('a[href="/about.html#source"]',a=>a.innerText),'Source code · AGPL-3.0-only');
  await login.type(address,'example@example.test');
  const submit='#email-login button[type=submit]';
  for(const [index,response] of [{status:502,body:'<html>Bad gateway</html>'},{status:200,body:'{"challenge":"example"}'}].entries()){
    const sent=login.waitForRequest(req=>req.url().endsWith('/api/auth/email'));
    await login.click(submit);
    await sent;
    assert.equal(requests[index].headers()['x-yatam-language'],'en');
    assert.equal(await login.$eval(address,input=>input.readOnly),true);
    await requests[index].respond(response);
    await login.waitForSelector(submit+':enabled');
    if (!index) {
      assert.equal(await login.$eval('#email-login [role=status]',node=>node.textContent),'Could not sign in.');
      assert.equal(await login.$eval(address,input=>input.readOnly),false);
    }
  }
  await login.waitForSelector('#email-login input[name=code]',{visible:true});
  assert.equal(requests.length,2);
  await login.close();
  assert.deepEqual(errors,[]);
  console.log('Language round trip passed');
} catch(error){console.error(error);process.exitCode=1;}
finally { await browser.close(); process.exit(process.exitCode??0); }
