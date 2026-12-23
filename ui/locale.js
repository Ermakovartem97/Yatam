const key='yatam.language';
function readLanguage(){
  try { return localStorage.getItem(key) ?? new URL(location.href).searchParams.get('lang'); } catch { return new URL(location.href).searchParams.get('lang'); }
}
const cached=readLanguage();
export const language=['ru','en'].includes(cached) ? cached :
  (/^ru(?:-|$)/i.test(navigator.language) ? 'ru' : 'en');

export function applyLanguage(next){
  if (!['ru','en'].includes(next)) return;
  try { localStorage.setItem(key,next); } catch { /* Use the URL on storage-restricted browsers. */ }
  if (next===language) return;
  if (readLanguage()===next) return location.reload();
  const url=new URL(location.href);
  if (url.searchParams.get('lang')!==next) {
    url.searchParams.set('lang',next);
    location.replace(url);
  }
}
