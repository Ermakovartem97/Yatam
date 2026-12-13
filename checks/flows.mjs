import assert from 'node:assert/strict';

export async function checkFlows(a,origin) {
  await a.bringToFront();
  const go=async selector=>{
    await a.waitForSelector(selector,{visible:true,timeout:6000});
    await a.click(selector);
  };
  await a.setViewport({width:1320,height:840});
  await a.goto(origin+'/?studio=main#flows');
  await go('[data-route="flows/week"]');
  await a.waitForSelector('#flow-editor');
  await a.focus('#flow-editor [name=project]');
  await a.keyboard.press('Tab');
  assert.equal(await a.evaluate(()=>document.activeElement.name),'weekday');
  await a.select('#flow-editor [name=project]','all');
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
  await go('[data-flow=publish]');
  await a.waitForFunction(()=>document.querySelector('.flow-draft summary')?.textContent.startsWith('Опубликовано'));
  console.log('Flows: keyboard, preview, pause, stop, automatic wakeup and manual publication passed.');
}
