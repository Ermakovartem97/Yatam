export const partBytes=1000000;
export const unpackedLimit=120000000;
export async function checksum(content) {
  const bytes=new TextEncoder().encode(JSON.stringify(content));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

export async function unpackBackup(file) {
  if (!file?.format && typeof file?.studio==='string' && file.data && Number.isSafeInteger(file.revision)) {
    return {legacy:true,name:'Студия',revision:file.revision,data:file.data,comments:[],history:[],agents:[],hidden:[],order:[]};
  }
  if (file?.format!=='yatam-studio' || ![1,2,3,4].includes(file.version) || file.version===4 && !Array.isArray(file.content?.documents) || !file.content ||
      await checksum(file.content)!==file.sha256) throw Error('Копия повреждена или её версия не поддерживается.');
  return file.content;
}
