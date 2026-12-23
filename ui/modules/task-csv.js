const headers={status:'stage',assignee:'owner',labels:'tags','due date':'due',название:'title',описание:'description',статус:'stage',проект:'project',
  срок:'due',приоритет:'priority',тип:'type',метки:'tags',исполнитель:'owner'};
const lower=value=>value.trim().toLowerCase();
const same=(a,b)=>lower(a)===lower(b);

function readRows(text) {
  text=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const first=text.split('\n',1)[0];
  const separator=first.includes(';')?';':first.includes('\t')?'\t':',';
  const rows=[];
  let row=[],value='',quoted=false,closed=false;
  for (let i=0;i<=text.length;i++) {
    const c=text[i] ?? '\n';
    if (quoted) {
      if (c!=='"') value+=c;
      else if (text[i+1]==='"') { value+='"'; i++; }
      else { quoted=false; closed=true; }
    } else if (c===separator || c==='\n') {
      row.push(value.trim()); value=''; closed=false;
      if (c==='\n') { if (row.some(Boolean)) rows.push(row); row=[]; }
    } else if (c==='"' && !value && !closed) quoted=true;
    else if (c==='"' || closed && !/\s/.test(c)) throw Error('Проверь кавычки в CSV.');
    else value+=c;
  }
  if (quoted) throw Error('В CSV не закрыты кавычки.');
  if (rows.length<2 || rows.length>1001) throw Error('Нужны заголовки и от 1 до 1000 задач.');
  return rows;
}

export function parseTasks(text,{columns,projects,people,types,priorities}) {
  const [head,...rows]=readRows(text);
  const fields=head.map(key=>Object.hasOwn(headers,lower(key))?headers[lower(key)]:
    Object.values(headers).find(v=>v===lower(key)));
  if (!fields.includes('title') || fields.includes(undefined) || new Set(fields).size!==fields.length)
    throw Error('Проверь названия и повторы столбцов. Обязательно поле «Название».');
  return rows.map((row,i)=>{
    const fail=reason=>{ throw Error('Запись '+(i+1)+' · '+reason); };
    if (fields.length!==row.length) fail('не совпадает количество полей');
    const item=Object.fromEntries(fields.map((key,j)=>[key,row[j]]));
    const find=(list,key,value,label)=>{
      const matches=list.filter(v=>v.id===value || same(v[key],value));
      if (matches.length!==1) fail('уточни поле «'+label+'»');
      return matches[0];
    };
    const choice=(choices,key,fallback,label)=>item[key]?
      find(Object.entries(choices).map(([id,name])=>({id,name})),'name',item[key],label).id:fallback;
    if (!item.title || item.title.length>180 || (item.description?.length ?? 0)>1000)
      fail('нужно название до 180 символов и описание до 1000 символов');
    if (item.due && (!/^\d{4}-\d\d-\d\d$/.test(item.due) || !Number.isFinite(Date.parse(item.due)) ||
        new Date(item.due).toISOString().slice(0,10)!==item.due)) fail('дата нужна в формате ГГГГ-ММ-ДД');
    const person=item.owner && find(people,'name',item.owner,'Исполнитель');
    return {...item,owner:person?.name || '',assigneeId:person?.id || '',
      project:item.project?find(projects,'name',item.project,'Проект').id:'',
      stage:item.stage?find(columns,'title',item.stage,'Статус').id:columns.find(c=>!c.done).id,
      type:choice(types,'type','task','Тип'),priority:choice(priorities,'priority','normal','Приоритет'),
      tags:[...new Set((item.tags || '').split(/[,|]/).map(s=>s.trim()).filter(Boolean))]};
  });
}
