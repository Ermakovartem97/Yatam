import { esc } from './ui.js';

const symbols=new Map([
  ['details','M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0'],
  ['team','M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20a7 6 0 0 1 14 0M16 4a4 4 0 0 1 0 8m2 3a6 6 0 0 1 4 5'],
  ['agents','M12 3v4M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2M9 12v3m6-3v3'],
  ['palette','M12 3a9 9 0 1 0 0 18c5 0-1-6 4-6h2c5 0 4-12-6-12M7 11h1m3-4h1m4 2h1'],
  ['plug','M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4'],
  ['inbox','M6 9a6 6 0 0 1 12 0c0 5 2 6 2 8H4c0-2 2-3 2-8M10 20a2.5 2.5 0 0 0 4 0'],
  ['overview','M3 4h7v7H3zM14 4h7v4h-7zM3 15h7v5H3zM14 12h7v8h-7z'],
  ['projects','M3 8V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8h18'],
  ['tasks','M19 11v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h9M8 11l4 4 9-10'],
  ['ideas','M9 17c0-3-4-4-4-8a7 7 0 0 1 14 0c0 4-4 5-4 8zM10 21h4M12 17v-6'],
  ['flows','M8 3H4v5h5V3H8M20 16h-5v5h5zM9 5h6a3 3 0 0 1 3 3v5m-3-3 3 3 3-3M6 11v5a3 3 0 0 0 3 3h3'],
  ['skills','M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5zM19 2v4m-2-2h4'],
  ['documents','M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6'],
  ['finance','M3 20h18M5 16v-5M12 16V4M19 16V8'],
  ['date','M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M7 3v4m10-4v4M3 10h18'],
  ['focus','M12 3l2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9z'],
  ['clock','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2'],
  ['settings','M3 7h3m4 0h11M3 17h11m4 0h3M6 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
]);

export function railIcon(id,fallback) {
  const path=symbols.get(id);
  return path ? `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.65" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>` : esc(fallback);
}

export function railLinks(modules,current) {
  return modules.map(module=>{
    const group=module.shortcuts?.(current);
    if (!group?.links.length) return '';
    return `<div class="rail-group"><span class="nav-label">${esc(group.title)}</span>${group.links.map(link=>
      `<button class="rail-link" data-route="${esc(link.route)}" title="${esc(link.label)}" ${link.active?'aria-current="location"':''}>
        ${railIcon(module.id,module.icon)}<span>${esc(link.label)}</span></button>`).join('')}</div>`;
  }).join('');
}

export function bindRail() {
  const toggle=document.querySelector('#rail-toggle');
  const key='yatam:compact-menu';
  function apply(compact) {
    document.body.classList.toggle('compact-menu',compact);
    toggle.setAttribute('aria-expanded',String(!compact));
    toggle.title=compact?'Развернуть меню':'Свернуть меню';
    toggle.setAttribute('aria-label',toggle.title);
  }
  let compact=false;
  try { compact=localStorage.getItem(key)==='1'; } catch { /* Storage is optional. */ }
  apply(compact);
  toggle.onclick=()=>{
    compact=!compact;
    apply(compact);
    try { localStorage.setItem(key,compact?'1':'0'); } catch { /* Keep this tab's preference. */ }
  };
}
