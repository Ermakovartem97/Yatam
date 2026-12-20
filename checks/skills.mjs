import assert from 'node:assert/strict';

export async function checkSkills(a,origin) {
  await a.bringToFront();
  const go=async selector=>{
    await a.waitForSelector(selector,{visible:true,timeout:5000});
    await a.click(selector);
  };
  const doc=await a.evaluate(async()=>{
    async function put(view,body) {
      const res=await fetch('/api/workspace?studio=main&view='+view,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if (!res.ok) throw Error(await res.text());
      return res.json();
    }
    await put('agents',{name:'Лея',persona:'SKILL_TEST',revision:0,connection:'default',enabled:true,managersOnly:false});
    return put('documents',{version:0,personal:false,title:'План'.repeat(35),body:'До текст после',folder:''});
  });
  await a.setViewport({width:1366,height:900});
  await a.goto(origin+'/?studio=main#skills');
  await a.waitForSelector('.skill-start [data-route="skills/new"]');
  await go('[data-route="skills/plan"]');
  await a.waitForSelector('#skill-editor',{timeout:5000});
  await a.focus('#skill-editor [name=name]');
  await a.keyboard.press('Tab');
  assert.equal(await a.evaluate(()=>document.activeElement.name),'instruction');
  const id=await a.$eval('select[name=agent]',n=>Array.from(n.options).find(o=>o.text==='Лея').value);
  await a.select('select[name=agent]',id);
  await go('#skill-editor [data-entry-tab=extra]');
  assert.equal(await a.$('#skill-editor summary'),null);
  await go('input[value="'+doc.id+'"]');
  await go('input[name=suggest]');
  assert.equal(await a.$eval('#skill-editor a[href="#profile/agents"]',n=>n.target),'_blank');
  const snapshot=()=>a.$eval('#skill-editor',form=>[...new FormData(form)]);
  const draft=await snapshot();
  await go('[data-reload-options]');
  await a.waitForSelector('[data-reload-options]:enabled');
  assert.deepEqual(await snapshot(),draft);
  await go('#skill-editor [type=submit]');
  await a.waitForSelector('[data-preview]',{visible:true,timeout:5000});
  for (const width of [1366,360]) {
    await a.setViewport({width,height:840});
    assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && document.querySelector('.skill-space').scrollWidth<=document.querySelector('.skill-space').clientWidth+1));
  }
  await go('[data-preview]');
  await a.waitForSelector('[data-send]',{timeout:5000});
  assert.match(await a.$eval('#dialog',n=>n.textContent),/Бюджет студии/);
  assert.match(await a.$eval('.skill-prompt',n=>n.textContent),/До текст после/);
  await go('[data-send]');
  await go('[data-accept]');
  await a.waitForFunction(()=>document.querySelector('[data-skill-history]').textContent.includes('Принято 1'),{timeout:5000});
  await a.type('#skill-editor [name=instruction]',' Обновлено');
  await go('#skill-editor [type=submit]');
  a.once('dialog',d=>d.message().startsWith('Создать версию с текстом')?d.accept():d.dismiss());
  await go('[data-skill-restore]');
  await a.waitForFunction(()=>document.querySelector('#skill-editor h2')?.textContent.endsWith('v3'),{timeout:5000});
  assert.ok(!(await a.$eval('#skill-editor [name=instruction]',n=>n.value)).includes('Обновлено'));
  a.once('dialog',d=>d.message().startsWith('Опубликовать для студии')?d.accept():d.dismiss());
  await go('[data-share]');
  await a.waitForFunction(()=>document.querySelector('[data-answer]').textContent.includes('доступен команде'),{timeout:5000});
  await a.setViewport({width:1280,height:840});
  await a.goto(origin+'/?studio=main#documents/'+doc.id);
  await go('.skill-review summary');
  await a.waitForSelector('.skill-review textarea',{timeout:5000});
  await a.$eval('#document-editor [name=body]',el=>{el.focus();el.setSelectionRange(3,8);});
  await a.type('.skill-review textarea','Перепиши');
  await go('[data-ask]');
  await go('[data-send]');
  await a.waitForSelector('[data-apply]',{timeout:5000});
  const body=()=>a.$eval('#document-editor [name=body]',el=>el.value);
  assert.equal(await body(),'До текст после');
  await go('[data-apply]');
  await a.waitForFunction(()=>document.querySelector('#document-editor [name=body]')?.value==='До Этап, результат и риски после',{timeout:5000});
  console.log('Skills: preview, metrics, restore, sharing and approved document change passed.');
}
