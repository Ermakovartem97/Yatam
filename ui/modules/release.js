import { esc } from '../core/ui.js';

const labels={success:'Готово',failure:'Ошибка',error:'Ошибка',pending:'Сборка',queued:'В очереди',in_progress:'Сборка',inactive:'Неактивно',unknown:'Нет данных'};
const external=(url,label)=>`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;

export function releaseLine(item,repo,compact=false) {
  if (!item || compact && item.state==='unknown') return '';
  const env=item.environment;
  return `<div class="release-line" data-release="${esc(item.state)}">
    <strong>Vercel · ${labels[item.state] || labels.unknown}</strong>
    ${env?`<span>${esc(env)}</span>`:''}
    ${external('https://github.com/'+repo+'/commit/'+item.sha,item.sha.slice(0,7))}
    ${item.details?external(item.details,'Сборка'):''}
    ${item.site?external(item.site,env.toLowerCase()==='production'?'Открыть версию':'Предпросмотр'):''}
    ${item.state==='unknown' && !compact?'<span>Для этого коммита нет доступного статуса Vercel.</span>':''}
  </div>`;
}
