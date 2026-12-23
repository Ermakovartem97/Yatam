

const $ = selector => document.querySelector(selector);

const main = $('#main');

const dialog = $('#dialog');

const status = $('#save-status');

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);

const fmt = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2, trailingZeroDisplay: 'stripIfInteger' });

const short = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });

const rub = value => fmt.format(value);

const monthLabel = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const monthShort = new Intl.DateTimeFormat('ru-RU', { month: 'short', timeZone: 'UTC' });

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const localToday = new Intl.DateTimeFormat('sv-SE', { timeZone:'Europe/Moscow' }).format(new Date());

const month = (delta = 0, from = localToday.slice(0,7)) => {
  const [year, value] = from.split('-').map(Number);
  return new Date(Date.UTC(year, value - 1 + delta, 1)).toISOString().slice(0,7);
};

const monthText = (value, label = monthLabel) => label.format(new Date(value + '-01T00:00:00Z')).replace(' г.', '');

const dueText = value => value ? dateFormat.format(new Date(value + 'T00:00:00Z')) : 'Без срока';

const upcoming = days => new Date(Date.parse(localToday + 'T00:00:00Z') + days * 86400000).toISOString().slice(0,10);

const uid = () => crypto.randomUUID();

function badge(text, variant = '') { return `<span class="badge ${variant}">${esc(text)}</span>`; }

function button(text, action, extra = '', kind = '') {
  return `<button type="button" class="button ${kind}" data-action="${action}" ${extra}>${esc(text)}</button>`;
}

function empty(text) { return `<p class="empty">${esc(text)}</p>`; }

export function firstRecord({title,description,label,action,example,controls,sample}) {
  return `<section class="first-record">
    <div><h2>${esc(title)}</h2><p class="sub">${esc(description)}</p>
      ${controls || (action ? button(label,action,'','primary') : '<p class="meta">У тебя доступ на просмотр. Добавить запись может участник с правом редактирования.</p>')}
    </div>
    <aside class="record-sample"><span>Пример</span><strong>${esc(example)}</strong>
      ${sample}
    </aside>
  </section>`;
}

export function loadError(panel,subject,error,retry) {
  if (!panel.isConnected) return;
  const message=error instanceof TypeError || error.name==='TimeoutError'
    ? 'Проверь подключение к интернету.' : error.message;
  panel.innerHTML=`<div class="load-error"><p role="alert">Не удалось открыть ${esc(subject)}. ${esc(message)}</p>
    <button class="button" type="button" data-load-retry>Повторить</button></div>`;
  panel.querySelector('[data-load-retry]').onclick=()=>retry();
}

export function skeleton(label,rows=3) {
  return `<div class="loading-stack" role="status"><span class="sr-only">${esc(label)}</span>${'<i></i>'.repeat(rows)}</div>`;
}

function heading(title, description, actions = '', className = '', label = '') {
  return `<section class="page-head ${className}"><div>${label ? `<p class="eyebrow">${esc(label)}</p>` : ''}<h1>${esc(title)}</h1>${description ? `<p class="sub">${esc(description)}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</section>`;
}

function card(title, body, actions = '', extra = '') {
  return `<section class="card ${extra}"><div class="card-head"><h2>${esc(title)}</h2>${actions}</div>${body}</section>`;
}

function routeLink(label, path) { return `<button type="button" class="text-btn" data-route="${path}">${label}</button>`; }

function options(values, value, placeholder) {
  return (placeholder === undefined ? '' : `<option value="">${esc(placeholder)}</option>`) +
    Object.entries(values).map(([v,label])=>`<option value="${esc(v)}"${v===value?' selected':''}>${esc(label)}</option>`).join('');
}

export function editorLink(label,path) {
  return `<a class="text-btn" href="#${path}" target="_blank" rel="noopener" title="Откроется в новой вкладке">${label}</a>`;
}

export function entryTabs(primary,secondary) {
  return `<div class="task-tabs entry-tabs" role="group" aria-label="Разделы формы">
    <button type="button" aria-pressed="true" data-entry-tab="main">${esc(primary)}</button>
    <button type="button" aria-pressed="false" data-entry-tab="extra">${esc(secondary)}</button></div>`;
}

export function bindEntryTabs(form) {
  function show(id) {
    for (const tab of form.querySelectorAll('[data-entry-tab]')) tab.setAttribute('aria-pressed',String(tab.dataset.entryTab===id));
    for (const pane of form.querySelectorAll('[data-entry-pane]')) pane.hidden=pane.dataset.entryPane!==id;
  }
  for (const tab of form.querySelectorAll('[data-entry-tab]')) tab.onclick=()=>show(tab.dataset.entryTab);
  form.addEventListener('invalid',event=>{
    const pane=event.target.closest('[data-entry-pane]');
    if (pane && form.querySelector(':invalid')===event.target) show(pane.dataset.entryPane);
  },true);
}

function field(label,name,value='',config={}) {
  const {type='text',required=false,choices,placeholder,min,max,step,wide=false} = config;
  const attributes = `${!choices && placeholder?`placeholder="${esc(placeholder)}"`:''} name="${name}" ${required?'required':''} ${min!==undefined?`min="${min}"`:''} ${max!==undefined?`max="${max}"`:''} ${step!==undefined?`step="${step}"`:''}`;
  const control = choices ? `<select ${attributes}>${options(choices,value,placeholder)}</select>`
    : type==='textarea' ? `<textarea ${attributes} maxlength="1000">${esc(value)}</textarea>`
    : `<input type="${type}" ${attributes} ${type==='text' || type==='url' ? 'maxlength="180"' : ''} value="${esc(value)}">`;
  return `<label class="${wide?'full':''}">${label}${control}</label>`;
}

export { $, badge, button, card, dialog, dueText, empty, esc, field, heading, localToday, main, month, monthShort, monthText, options, routeLink, rub, short, status, uid, upcoming };
