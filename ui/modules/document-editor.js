import { esc } from '../core/ui.js';

// Only generate our own elements. Imported Markdown and embedded HTML stay text.
export function preview(text,editable=false) {
  return text.split('\n').map((line,i)=>{
    const heading=line.match(/^(#{1,3}) (.*)$/);
    if (heading) {
      const level=heading[1].length+1;
      return `<h${level}>${esc(heading[2])}</h${level}>`;
    }
    const task=line.match(/^- \[([ xX])\] (.*)$/);
    if (task) return `<label><input type="checkbox" data-line="${i}" ${editable?'':'disabled'} ${task[1]===' '?'':'checked'}>${esc(task[2])}</label>`;
    if (line.startsWith('- ')) return `<p>•  ${esc(line.slice(2))}</p>`;
    return `<p>${esc(line) || '<br>'}</p>`;
  }).join('');
}

const formats=[['# ','H1','Заголовок'],['## ','H2','Подзаголовок'],['- ','• Список','Список'],['- [ ] ','☑ Шаг','Чекбокс']];
export function editorBody(body,editable) {
  return `${editable?`<div class="doc-tools">${formats.map(([,text,label],i)=>
    `<button type="button" data-format="${i}" title="${label}">${text}</button>`).join('')}
    <button type="button" data-preview aria-pressed="false">Просмотр</button></div>
    <textarea name="body" aria-label="Текст документа" maxlength="100000" placeholder="Напиши текст или начни с заголовка…">${esc(body)}</textarea>`:''}
    <div class="doc-preview" ${editable?'hidden':''}>${editable?'':preview(body)}</div>`;
}

export function bindEditor(form) {
  const field=form.elements.body;
  const output=form.querySelector('.doc-preview');
  const toggle=form.querySelector('[data-preview]');
  const change=()=>field.dispatchEvent(new Event('input',{bubbles:true}));
  toggle.onclick=()=>{
    field.hidden=!field.hidden;
    output.hidden=!field.hidden;
    toggle.textContent=field.hidden?'Редактировать':'Просмотр';
    toggle.setAttribute('aria-pressed',String(field.hidden));
    if (field.hidden) output.innerHTML=preview(field.value,true);
    else field.focus();
  };
  output.onchange=event=>{
    const lines=field.value.split('\n');
    const index=Number(event.target.dataset.line);
    lines[index]=lines[index].replace(/^-\s\[.\]/,event.target.checked?'- [x]':'- [ ]');
    field.value=lines.join('\n');
    change();
  };
  for (const control of form.querySelectorAll('[data-format]')) control.onclick=()=>{
    if (field.hidden) toggle.click();
    const prefix=formats[control.dataset.format][0];
    const start=field.value.slice(0,field.selectionStart).lastIndexOf('\n')+1;
    const end=field.value.indexOf('\n',Math.max(start,field.selectionEnd-1));
    const updated=field.value.slice(start,end<0?undefined:end).split('\n').map(line=>
      line.startsWith(prefix) && !(prefix==='- ' && line.startsWith('- [')) ? line.slice(prefix.length)
        : prefix+line.replace(/^(?:#{1,3} |- \[[ xX]\] |- )/,'')).join('\n');
    field.setRangeText(updated,start,end<0?field.value.length:end,'end');
    field.focus();
    change();
  };
}
