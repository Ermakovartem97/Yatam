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
    return req.continue();
  });
  try {
    await page.setViewport({width:360,height:720});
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
    await page.goto(origin+'/?studio='+ids[1]+'#profile/connections');
    const sync='[data-sync-devices]:enabled';
    await page.waitForSelector(sync,{visible:true});
    assert.match(await page.$eval('[data-devices]',e=>e.innerText),/повтори попытку/);
    await reach(page,sync,'Enter');
    await page.waitForSelector('[data-device-guide][open]');
    assert.match(await page.$eval('[data-devices]',e=>e.innerText),/install.cmd/);
    for (const width of [360,1280]) {
      await page.setViewport({width,height:800});
      assert.ok(await page.$eval('[data-devices]',e=>e.scrollWidth<=e.clientWidth && e.clientWidth<=innerWidth));
    }
    await reach(page,'#studio-switcher summary','Enter');
    await reach(page,'[data-studio-create]','Enter');
    await page.waitForSelector('#studio-create input:focus');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#studio-switcher summary:focus');
    assert.deepEqual(errors,[]);
    console.log('Keyboard studio creation, network retry and Connect setup passed.');
  } finally { await page.close(); }
}
