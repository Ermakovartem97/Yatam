import { partBytes, unpackedLimit } from './transfer-format.js';

export function requestError(response,result) {
  const message=response.status===413?'Слишком большой объём передачи. Уменьши файл или размер одной записи.':
    result?.message || ([401,403].includes(response.status)?'Проверь вход и права в студии.':'Сервер не подтвердил операцию. Проверь соединение.');
  return Object.assign(new Error(message),{code:result?.code,status:response.status,current:result?.current});
}

export async function upload(endpoint,body,type='application/json') {
  const send=(url,body)=>fetch(url,{method:'PUT',signal:AbortSignal.timeout(60000),cache:'no-store',headers:{'Content-Type':type},body});
  const file=body instanceof Blob?body:new Blob([body]);
  if (file.size<=partBytes) return send(endpoint,body);
  if (file.size>unpackedLimit) throw new Error('Для одной передачи доступно до 120 МБ.');
  const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  const sha=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  const url=endpoint+'&upload='+crypto.randomUUID();
  const count=Math.ceil(file.size/partBytes);
  for (let part=0;part<count;part++) {
    const response=await send(url+'&part='+part,file.slice(part*partBytes,(part+1)*partBytes));
    const result=await response.json().catch(()=>null);
    if (!response.ok || result?.received!==part) throw requestError(response,result);
  }
  return send(url+'&count='+count+'&sha='+sha,'');
}
