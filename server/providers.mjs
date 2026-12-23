export const providers=new Map([
  ['OpenRouter','https://openrouter.ai/api/v1'],
  ['OpenAI','https://api.openai.com/v1'],
  ['Claude','https://api.anthropic.com/v1'],
  ['Z.ai','https://api.z.ai/api/paas/v4'],
  ['Kimi','https://api.moonshot.ai/v1'],
]);

export const validModel=id=>typeof id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(id);
export const validKey=key=>typeof key==='string' && /^[!-~]{1,2048}$/.test(key);
export const authHeaders=(provider,key)=>provider==='Claude' ?
  {'x-api-key':key,'anthropic-version':'2023-06-01'} : {Authorization:'Bearer '+key};

const fallback={
  'Z.ai':['glm-5.4','glm-5.3-flash','glm-5.3','glm-5.2','glm-5.1'],
  Kimi:['kimi-k3.1-pro','kimi-k3.1-pro-highspeed','kimi-k2.5'],
};

function catalogFailure(status) {
  if (status===429) return {error:'Провайдер ограничил частоту запросов.'};
  if (status===401 || status===403) return {error:'Ключ отклонён или не даёт доступа к списку моделей.'};
  return {error:'Провайдер не вернул модели. Повтори позже.'};
}

export async function modelCatalog(network,provider,key) {
  const base=providers.get(provider);
  if (!base || !validKey(key)) return {error:'Проверь провайдера и ключ.'};
  const signal=AbortSignal.timeout(12000);
  const get=path=>network(base+path,{headers:authHeaders(provider,key),cache:'no-store',redirect:'error',signal});
  try {
    // OpenRouter's public catalogue alone does not establish that the credential works.
    if (provider==='OpenRouter') {
      const check=await get('/key');
      if (!check.ok) return catalogFailure(check.status);
      const info=(await check.json())?.data;
      if (!info || typeof info!=='object' || Array.isArray(info)) return {error:'Не удалось подтвердить ключ OpenRouter.'};
    }
    const response=await get(provider==='Claude'?'/models?limit=1000':'/models');
    if ([404,405].includes(response.status) && Object.hasOwn(fallback,provider)) {
      return {models:fallback[provider],suggested:true};
    }
    if (!response.ok) return catalogFailure(response.status);
    const {data}=await response.json();
    const ids=data.filter(m=>validModel(m?.id) && !m.id.includes(key) &&
      (m.architecture?.output_modalities==null || (Array.isArray(m.architecture.output_modalities) && m.architecture.output_modalities.includes('text'))) &&
      !/(embedding|whisper|moderation|dall-e|transcribe|realtime|^tts-|^gpt-image|^sora-)/i.test(m.id))
      .map(m=>m.id);
    if (!ids.length) return {error:'Не найдено доступных текстовых моделей.'};
    return {models:[...new Set(ids)].sort().slice(0,1500)};
  } catch { return {error:'Не удалось загрузить список моделей. Проверь подключение и повтори.'}; }
}
