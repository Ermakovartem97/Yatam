import { upload, requestError } from './transfer.js';
import { unpackedLimit, unpackBackup } from './backup-format.js';
import { button, dialog } from './ui.js';

export const restoreButton=()=>button('Восстановить из файла','','data-import-studio','quiet');

export async function saveArchive(response,id) {
  const blob=await response.blob();
  const link=document.createElement('a');
  link.download='yatam-'+id+'-'+new Date().toISOString().replaceAll(':','-')+'.yatam';
  link.href=URL.createObjectURL(blob);
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

async function preview(file) {
  if (!file || file.size>unpackedLimit) throw Error('Выбери файл до 120 МБ.');
  const magic=new Uint8Array(await file.slice(0,2).arrayBuffer());
  let stream=file.stream();
  if (magic[0]===31 && magic[1]===139) stream=stream.pipeThrough(new DecompressionStream('gzip'));
  const reader=stream.getReader();
  const chunks=[];
  let size=0;
  while (true) {
    const {value,done}=await reader.read();
    if (done) break;
    size+=value.length;
    if (size>unpackedLimit) { await reader.cancel(); throw Error('Слишком большой архив.'); }
    chunks.push(value);
  }
  return unpackBackup(JSON.parse(await new Blob(chunks).text()));
}

export function openBackup() {
  if (dialog.open) return;
  dialog.innerHTML=`<form class="dialog-inner" id="backup-import">
    <h2>Восстановить из файла</h2>
    <p class="meta">Создадим отдельную студию с доступом только для тебя. Исходная студия останется без изменений.</p>
    <label>Копия Yatam<input type="file" accept=".yatam,.json" required></label>
    <div class="day-answer" data-summary></div>
    <label>Название новой студии<input name="studioName" required maxlength="80" placeholder="Например, Студия · копия"></label>
    <p class="meta">Переносятся только общие документы с историей. Участников нужно пригласить заново. Командные агенты будут выключены. Используй только доверенные файлы.</p>
    <p role="status" class="meta"></p>
    <div class="dialog-actions">${button('Отмена','','data-dismiss')}<button type="submit" class="button primary" disabled>Создать копию</button></div>
  </form>`;
  const form=dialog.querySelector('form');
  const input=form.querySelector('input[type=file]');
  const submit=form.querySelector('[type=submit]');
  const cancel=form.querySelector('[data-dismiss]');
  const summary=form.querySelector('[data-summary]');
  const status=form.querySelector('[role=status]');
  const name=form.elements.studioName;
  cancel.onclick=()=>dialog.close();
  input.onchange=async()=>{
    submit.disabled=true;
    summary.textContent='';
    status.textContent='Проверяем файл…';
    const file=input.files[0];
    try {
      const copy=await preview(file);
      if (file!==input.files[0]) return;
      const data=copy.data;
      if (data && !Array.isArray(data.tasks)) throw Error();
      name.value=(copy.name.slice(0,70)+' · копия');
      summary.textContent=[copy.name+' · версия '+copy.revision,
        'Задач '+(data?.tasks.length ?? 0)+' · Проектов '+(data?.projects.length ?? 0)+' · Идей '+(data?.ideas.length ?? 0),
        'Комментариев с архивом '+copy.comments.length+' · Версий в истории '+copy.history.length+' · Агентов '+copy.agents.length,
        'Версий общих документов '+(copy.documents?.length ?? 0)].join('\n');
      status.textContent=copy.legacy?'Старый JSON содержит только модули. Обсуждений, истории и контрольной суммы нет.':'Контрольная сумма совпала.';
      submit.disabled=false;
    } catch { status.textContent='Выбери целую копию .yatam или прежний JSON Yatam до 120 МБ.'; }
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if (submit.disabled || !name.value.trim()) return;
    submit.disabled=input.disabled=cancel.disabled=name.disabled=true;
    const prevent=e=>e.preventDefault();
    dialog.addEventListener('cancel',prevent);
    status.textContent='Восстанавливаем данные…';
    try {
      const response=await upload('/api/studios?view=restore&name='+encodeURIComponent(name.value.trim()),input.files[0],'application/octet-stream');
      const result=await response.json().catch(()=>null);
      if (!response.ok || !result) throw requestError(response,result);
      if (!response.ok || !result.studio?.id) throw Error(result.message || 'Ошибка при восстановлении.');
      location.assign('/?studio='+encodeURIComponent(result.studio.id)+'#overview');
    } catch (error) {
      status.textContent=error instanceof TypeError?'Нет связи. Проверь «Твои студии» перед повтором.':error.message;
      submit.disabled=input.disabled=cancel.disabled=name.disabled=false;
    } finally { dialog.removeEventListener('cancel',prevent); }
  };
  dialog.showModal();
}
