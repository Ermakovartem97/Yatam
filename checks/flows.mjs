import assert from 'node:assert/strict';

export async function checkFlows(a,origin) {
  await a.bringToFront();
  const go=async selector=>{
    await a.waitForSelector(selector,{visible:true,timeout:6000});
    await a.$eval(selector,el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await a.waitForFunction(sel=>{
      const el=document.querySelector(sel);
      if (!el) return false;
      const {x,y,width,height}=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x+width/2,y+height/2));
    },{timeout:3000},selector);
    await a.click(selector);
  };
  await a.setViewport({width:1320,height:840});
  await a.goto(origin+'/?studio=main#flows');
  await go('.flow-picks [data-route="flows/week"]');
  await a.waitForSelector('#flow-editor');
  await a.focus('#flow-editor [name=project]');
  await a.keyboard.press('Tab');
  assert.equal(await a.evaluate(()=>document.activeElement.name),'weekday');
  await a.select('#flow-editor [name=project]','all');
  assert.match(await a.$eval('[data-sample]',n=>n.textContent),/Все задачи студии/);
  assert.ok(await a.$eval('[data-recipient]',el=>el.textContent.includes(document.querySelector('[name=second]').selectedOptions[0].textContent)));
  await go('#flow-editor [name=share]');
  await go('#flow-editor [type=submit]');
  await a.waitForSelector('[data-enable]',{timeout:5000});
  assert.match(await a.$eval('[data-sample]',n=>n.textContent),/Без расходов/);
  await go('[data-enable]');
  await go('[data-flow=pause]');
  await go('[data-flow=resume]');
  await a.waitForSelector('[data-flow=pause]');
  a.once('dialog',d=>d.message().startsWith('Остановить сценарий')?d.accept():d.dismiss());
  await go('[data-flow=stop]');
  await a.waitForFunction(()=>document.querySelector('.flow-state')?.textContent==='Остановлено');
  await a.setViewport({width:360,height:800});
  await go('[data-route="flows/reply"]');
  await a.waitForSelector('#flow-editor');
  const id=await a.$eval('#flow-editor [name=task]',n=>n.options[1].value);
  await a.$eval('#flow-editor [name=task]',n=>{n.options[1].textContent='Очень длинное название задачи '.repeat(8);});
  await a.select('#flow-editor [name=task]',id);
  assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && document.querySelector('.flow-space').scrollWidth<=document.querySelector('.flow-space').clientWidth+1));
  await go('#flow-editor [data-entry-tab=extra]');
  await a.select('#flow-editor [name=steps]','1');
  await go('#flow-editor [type=submit]');
  await go('[data-enable]');
  await a.waitForSelector('[data-flow=pause]',{timeout:5000});
  await a.evaluate(async task=>{
    const res=await fetch('/api/workspace?studio=main&view=task-comments&task='+encodeURIComponent(task),{
      method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:crypto.randomUUID(),body:'Не отправлять модели'})});
    if (!res.ok) throw Error(await res.text());
  },id);
  await a.waitForSelector('.flow-draft summary',{timeout:14000});
  await go('.flow-draft summary');
  assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && !document.querySelector('.flow-draft').textContent.includes('Не отправлять модели')));
  await a.waitForSelector('.flow-draft[open] [data-flow=publish]',{visible:true});
  const [response]=await Promise.all([
    a.waitForResponse(r=>r.url().includes('view=flows') && r.request().method()==='PUT' &&
      JSON.parse(r.request().postData()).action==='publish'),
    go('[data-flow=publish]')
  ]);
  assert.equal(response.status(),200);
  await a.waitForFunction(()=>document.querySelector('.flow-draft summary')?.textContent.startsWith('Опубликовано'));
  console.log('Flows: keyboard, preview, pause, stop, automatic wakeup and manual publication passed.');
}
