export const recordModules=Object.freeze({
  projects:'projects',services:'projects',ideas:'ideas',transactions:'finance',models:'finance',
});

// Only split a change if applying it reproduces the complete requested document.
export function singleRecordChange(before,after,scope) {
  if (!before || scope.length!==1) return null;
  const same=(a,b)=>a===b || JSON.stringify(a)===JSON.stringify(b);
  const fields=[...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>!same(before[k],after[k]));
  const [kind]=fields;
  if (fields.length!==1 || !Object.hasOwn(recordModules,kind) || recordModules[kind]!==scope[0]) return null;
  const entries=data=>kind==='models'?Object.entries(data[kind]):data[kind].map(item=>[item?.id,item]);
  const old=entries(before),next=entries(after);
  const valid=list=>list.every(([id,value])=>typeof id==='string' && id && id.length<=180 &&
    value && typeof value==='object' && !Array.isArray(value)) && new Map(list).size===list.length;
  if (!valid(old) || !valid(next)) return null;
  const i=old.findIndex((entry,index)=>!same(entry,next[index]));
  if (i===-1 && next.length===old.length+1) {
    const [id,value]=next.at(-1);
    return {kind,id,value,action:'create'};
  }
  if (i<0) return null;
  const [id]=old[i];
  if (old.length===next.length+1 && same(old.slice(i+1),next.slice(i))) return {kind,id,action:'delete'};
  if (old.length===next.length && next[i][0]===id && same(old.slice(i+1),next.slice(i+1))) {
    return {kind,id,action:'update',value:next[i][1]};
  }
  return null;
}
