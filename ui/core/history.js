import { restoreButton, saveArchive } from './backup.js';
import { button, disclosure, esc } from './ui.js';
import { studioEndpoint, selectedStudioId } from './studio-directory.js';

const labels={tasks:'Задачи',ideas:'Идеи',projects:'Проекты',finance:'Финансы',documents:'Документы'};
const date=new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'});

export function historyPanel() {
  return `<section class="studio-team-section">${disclosure('История и резервные копии',`
    <p class="meta">Храним 20 предыдущих версий и копии перед первой правкой за 7 активных дней (UTC). В копию .yatam входят общие документы со всеми версиями, данные модулей, история, обсуждения и настройки командных агентов. Личные документы остаются в исходной студии. Без ключей, устройств и прав доступа. Файл не зашифрован.</p>
    <div class="actions">${button('Скачать копию','','data-archive')}${document.documentElement.hasAttribute('data-guest-session')?'':restoreButton()}</div>
    <div data-versions></div><p role="status" class="meta"></p>`,
    {description:'Скачать копию, открыть файл или вернуть версию',attributes:'data-history'})}</section>`;
}

function versionRow(v,index) {
  const title=v.restored ? 'Возврат к №'+v.restored :
    v.modules?.map(id=>labels[id] || id).join(' · ') || 'Данные студии';
  return `<li><div><strong>№${v.revision} · ${esc(title)}${v.backupDay?` · Копия на ${v.backupDay}`:''}</strong>
    <div class="meta">${v.at?date.format(v.at)+' · '+esc(v.author):'До включения истории'}</div></div>
    ${index?button('Вернуть','','data-restore="'+v.revision+'"','quiet'):'Сейчас'}</li>`;
}

export function bindHistory(main) {
  async function run(panel,action) {
    if (panel.getAttribute('aria-busy')==='true') return;
    panel.setAttribute('aria-busy','true');
    const status=panel.querySelector('[role=status]');
    status.textContent='Загрузка…';
    const endpoint=studioEndpoint('/api/workspace');
    const id=selectedStudioId;
    try {
      const restore=Number(action?.dataset.restore);
      const revision=Number(panel.dataset.revision);
      const download=action?.hasAttribute('data-backup');
      const archive=action?.hasAttribute('data-archive');
      const response=await fetch(endpoint+(archive?'&view=backup':download?'':'&view=history'),{cache:'no-store',
        ...(restore?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,restore})}:{})});
      if (archive && response.ok) {
        await saveArchive(response,id);
        status.textContent='Файл подготовлен. Храни копию в безопасном месте.';
        return;
      }
      const result=await response.json().catch(()=>null);
      if (!panel.isConnected || id!==selectedStudioId) return;
      if (!response.ok || !result) throw new Error(result?.message || 'Студия недоступна.');
      status.textContent='';
      if (restore) {
        document.dispatchEvent(new Event('studio-committed'));
        location.reload();
      } else if (download) {
        const link=document.createElement('a');
        link.download=`yatam-${id}-v${result.revision}.json`;
        link.href=URL.createObjectURL(new Blob([JSON.stringify({studio:id,...result})],{type:'application/json'}));
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      } else {
        const current=result.versions[0];
        panel.dataset.revision=current?.revision ?? 0;
        panel.querySelector('[data-versions]').innerHTML=current?`
          <div class="actions">${button('JSON без обсуждений','','data-backup')}
            <span class="meta">${Math.ceil(current.bytes/1000).toLocaleString('ru-RU')} КБ · текущие данные модулей</span></div>
          <ul class="studio-member-list history-list">${result.versions.map(versionRow).join('')}</ul>`:'Пока нет сохранённых данных.';
      }
    } catch (error) {
      status.textContent=error instanceof TypeError?'Проверь соединение и открой историю заново.':error.message;
    } finally { panel.removeAttribute('aria-busy'); }
  }
  main.addEventListener('toggle',event=>{
    if (event.target.matches('[data-history][open]')) run(event.target);
  },true);
  main.addEventListener('click',event=>{
    const action=event.target.closest('[data-restore],[data-backup],[data-archive]');
    if (!action) return;
    const target=action.dataset.restore;
    if (target && !confirm(`Вернуть все модули студии, включая выключенные, к версии №${target}? Текущая версия останется в истории. Обсуждения сохраняемых задач останутся актуальными. Несохранённые правки формы будут потеряны.`)) return;
    run(action.closest('[data-history]'),action);
  });
}
