import { canWork } from '../core/studio-access.js';
import { data, lookup } from '../core/store.js';
import { $, button, firstRecord, card, dueText, empty, esc, heading, month, monthShort, monthText, options, rub, short } from '../core/ui.js';
import { viewState } from '../workspace/state.js';
import { projectOptions, projectTitle } from './projects.js';
import { route } from '../core/navigation.js';
import { isModuleEnabled } from '../core/modules.js';

const types = { revenue:'Оплата клиента', expense:'Расход', fee:'Комиссия', refund:'Возврат', payout:'Выплата на счёт' };

const journalGroups = {
  gross:{label:'Оплаты клиентов',types:['revenue']}, refunds:{label:'Возвраты',types:['refund']},
  revenue:{label:'Выручка',types:['revenue','refund']}, fees:{label:'Комиссии',types:['fee']},
  expenses:{label:'Расходы',types:['expense']}, costs:{label:'Расходы и комиссии',types:['expense','fee']},
  profit:{label:'Результат до налогов',types:['revenue','refund','expense','fee']}, payout:{label:'Выплаты на счёт',types:['payout']},
};

const scenarios = { base:'Базовый', low:'Осторожный', high:'Оптимистичный' };

const financeViews = {result:'Результат',payout:'Выплаты',journal:'Журнал'};

const defaults = {
  base:{traffic:10000, growth:10, conversion:2, price:500, fee:3.5, unit:60, fixed:30000},
  low:{traffic:6500, growth:0, conversion:1.4, price:500, fee:3.5, unit:75, fixed:30000},
  high:{traffic:14000, growth:18, conversion:2.6, price:500, fee:3.5, unit:55, fixed:30000},
};

const inputFields = [
  ['traffic','Посещения в первый месяц',0,1000000000,1], ['growth','Рост трафика в месяц, %',-100,1000,0.1],
  ['conversion','Конверсия в оплату, %',0,100,0.01], ['price','Средний чек, ₽',0,100000000,0.01],
  ['fee','Комиссия платежей, %',0,100,0.01], ['unit','Переменные расходы на оплату, ₽',0,100000000,0.01],
  ['fixed','Постоянные расходы в месяц, ₽',0,1000000000,0.01],
];

function amounts(rows) {
  const result = { revenue:0, refund:0, fee:0, expense:0, payout:0 };
  rows.forEach(row => { result[row.type] += Math.round(row.amount * 100); });
  const revenue = (result.revenue - result.refund) / 100;
  const costs = (result.expense + result.fee) / 100;
  return { revenue, costs, profit:Math.round((revenue-costs)*100)/100, payout:result.payout/100,
    gross:result.revenue/100, refunds:result.refund/100, fees:result.fee/100, expenses:result.expense/100 };
}

function projectOperations(period, project, service) {
  return data.transactions.filter(row=>row.date.startsWith(period) &&
    (project===undefined || row.project===project) && (service===undefined || (row.service || '')===service));
}

function actual(period, project, service) {
  return amounts(projectOperations(period,project,service));
}

function journalAmount(amount, key, {project,service,month}={}) {
  const projectAttr=project===undefined ? '' : ` data-project="${esc(project)}"`;
  const serviceAttr=service===undefined ? '' : ` data-id="${esc(service)}"`;
  const monthAttr=month ? ` data-month="${esc(month)}"` : '';
  return `<button type="button" class="journal-amount" data-action="open-journal" data-kind="${key}"${projectAttr}${serviceAttr}${monthAttr} aria-label="${esc(journalGroups[key].label)} · ${rub(amount)} · Открыть журнал">${rub(amount)}</button>`;
}

function kpis(values) {
  return `<div class="kpis">${values.map(([label,value,detail,icon,color]) => `<div class="kpi"><div class="kpi-title"><span class="kpi-icon ${color || ''}" aria-hidden="true">${icon}</span>${label}</div><div class="kpi-value ${color === 'green' ? 'green' : color === 'negative' ? 'negative' : ''}">${value}</div><small>${detail}</small></div>`).join('')}</div>`;
}

function metrics(summary, period, project) {
  const amount=key=>journalAmount(summary[key],key,{project});
  return kpis([
    ['Выручка',amount('revenue'),'За вычетом возвратов','₽'],
    ['Расходы',amount('costs'),'С учётом комиссий','−','amber'],
    ['Результат',amount('profit'),'До налогов','≈',summary.profit<0?'negative':'green'],
    ['Выплаты',amount('payout'),esc(monthText(period)),'⇄'],
  ]);
}

function comparisonChart(groups, labels, selected = null) {
  const numbers = groups.flatMap(group => group.values.filter(value => value !== null));
  const upper = Math.max(0,...numbers), lower = Math.min(0,...numbers);
  const interval = Math.max(upper-lower,1)/4;
  const base = 10 ** Math.floor(Math.log10(interval));
  const step = [1,2,2.5,5,10].map(n=>n*base).find(n=>n>=interval) || 1;
  const high = upper===0 && lower===0 ? step : Math.ceil(upper/step)*step;
  const low = Math.min(0,Math.floor(lower/step)*step);
  const range = high-low || 1;
  const position = value => (high-value)/range*100;
  const zero = position(0);
  const ticks = Array.from({length:Math.round((high-low)/step)+1},(_,i)=>high-i*step);
  return `<div class="comparison">
    <div class="comparison-legend">${labels.map(name=>`<span>${esc(name)}</span>`).join('')}</div>
    <div class="comparison-body">
      <div class="comparison-axis" aria-hidden="true">${ticks.map(value=>`<span style="--at:${position(value)}%">${short.format(value)} ₽</span>`).join('')}</div>
      <div class="comparison-plot" style="--columns:${groups.length}">
        <div class="comparison-grid" aria-hidden="true">${ticks.map(value=>`<i class="${value===0?'zero':''}" style="--at:${position(value)}%"></i>`).join('')}</div>
        ${groups.map(group=>{
          const label=group.values.map((value,i)=>labels[i]+': '+(value===null?'нет данных':rub(value))).join(', ');
          const bars=`<span class="comparison-marks" aria-hidden="true">${group.values.map((value,i)=>value===null
            ? `<i class="comparison-missing" style="--top:${zero}%" title="${esc(labels[i])}: нет данных"></i>`
            : `<i class="comparison-bar ${i ? 'series-two' : ''}" style="--top:${Math.min(zero,position(value))}%;--size:${Math.abs(zero-position(value))}%" title="${esc(labels[i])}: ${rub(value)}"></i>`).join('')}</span>
            <span class="comparison-label">${esc(group.label)}</span>`;
          const title=group.label+', '+label;
          return selected===null
            ? `<div class="comparison-group" role="img" aria-label="${esc(title)}">${bars}</div>`
            : `<button type="button" class="comparison-group" data-action="chart-month" data-month="${group.period}" aria-pressed="${selected===group.period}" aria-label="${esc(title)}" title="${esc(title)}">${bars}</button>`;
        }).join('')}
      </div>
    </div>
  </div>`;
}

function chart(project) {
  const periods = Array.from({length:6}, (_, i) => month(i-5,viewState.chartAnchor || viewState.chosenMonth));
  const groups = periods.map(period => {
    const {revenue,costs}=actual(period,project);
    return {period,label:monthText(period,monthShort).replace('.',''),values:[revenue,costs]};
  });
  if (!groups.some(group=>group.values.some(value=>value!==0))) return empty('За последние шесть месяцев выручки и расходов пока нет.');
  return comparisonChart(groups,['Выручка','Расходы'],viewState.chosenMonth);
}

function monthControl() { return `<label>Период<input type="month" data-filter="month" value="${viewState.chosenMonth}" required></label>`; }

function rowsTable(rows, showProject, narrowed=false) {
  if (!rows.length) return empty(narrowed ? 'За этот месяц нет операций по выбранным условиям.' : 'За этот месяц операций пока нет.');
  return `<div class="table-scroll"><table><thead><tr><th>Дата</th><th>Операция</th>${showProject ? '<th>Проект</th>' : ''}<th>Сервис</th><th>Сумма</th></tr></thead><tbody>
    ${[...rows].sort((a,b)=>b.date.localeCompare(a.date)).map(t=>`<tr><td>${dueText(t.date)}</td><td><button class="row-link" data-action="transaction" data-id="${t.id}">${types[t.type]}</button>${t.note ? `<p class="meta">${esc(t.note)}</p>` : ''}</td>
    ${showProject ? `<td>${esc(projectTitle(t.project))}</td>` : ''}<td>${esc(lookup('services',t.service)?.name || '—')}</td><td>${rub(t.amount)}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function expenseBreakdown(rows) {
  const byService = new Map();
  for (const row of rows) {
    if (row.type!=='expense' && row.type!=='fee') continue;
    const service=row.service || '';
    byService.set(service,(byService.get(service) || 0)+Math.round(row.amount*100));
  }
  const items = [...byService].sort((a,b)=>b[1]-a[1]);
  const total = items.reduce((sum,[,amount])=>sum+amount,0);
  if (!total) return empty('За выбранный месяц расходов и комиссий пока нет.');
  return `<div class="expense-list">${items.map(([id,amount])=>{
    const service=lookup('services',id);
    const name=service?.name || 'Без сервиса';
    const share=Math.round(amount/total*100);
    return `<button type="button" class="expense-row" data-action="open-journal" data-kind="costs" data-id="${esc(id)}">
      <span class="expense-label"><span><strong>${esc(name)}</strong>${service && viewState.financeProject===undefined && route().page!=='project' ? `<small>${esc(projectTitle(service.project))}</small>` : ''}</span><b>${rub(amount/100)}</b></span>
      <span class="expense-track" aria-hidden="true"><i style="--share:${share}%"></i></span>
      <small>${share}% расходов</small>
    </button>`;
  }).join('')}</div>`;
}

function financeContent(project, showProjectFilter = false) {
  const rows=projectOperations(viewState.chosenMonth,project);
  const group=journalGroups[viewState.financeKind];
  const service=viewState.financeService;
  const filtered=rows.filter(row=>(service===null || (row.service || '')===service) && (!group || group.types.includes(row.type)));
  const filters = `<div class="finance-filters">${monthControl()}${showProjectFilter ? `<label>Проект<select data-filter="financeProject"><option value="all" ${project===undefined?'selected':''}>Вся студия</option>${options({'':'Общее по студии',...projectOptions()},project)}</select></label>` : ''}</div>`;
  const views=Object.entries(financeViews).map(([id,label])=>`<button type="button" class="view-tab" aria-pressed="${id===viewState.financeView}" data-action="finance-view" data-id="${id}">${label}</button>`).join('');
  const selection=group || service!==null ? `<div class="finance-selection" id="journal-selection" tabindex="-1">
    ${group ? `<span class="pill">${group.label}</span>` : ''}${service!==null ? `<span class="pill">${esc(lookup('services',service)?.name || 'Без сервиса')}</span>` : ''}
    <span class="meta">${esc(monthText(viewState.chosenMonth))}</span>${button('Показать все операции','clear-journal')}</div>` : '';
  const current=amounts(rows);
  const previous=actual(month(-1,viewState.chosenMonth),project);
  const payouts=rows.filter(t=>t.type==='payout');
  const panes = {
    result:()=>`${metrics(current,viewState.chosenMonth,project)}<div class="grid-home finance-grid">${card('Из чего сложился результат',incomeStatement(current,previous))}
      ${card('Расходы по сервисам',expenseBreakdown(rows))}
      ${card('Динамика за полгода',chart(project),'','full')}</div>`,
    payout:()=>`<div class="grid-home finance-grid">${card('Выплаты за месяц',`<p class="home-result">${journalAmount(current.payout,'payout')}</p><p class="sub">${varianceText(current.payout-previous.payout)} к прошлому месяцу</p>`)}
      ${card('Что показывает этот раздел',`<p class="muted">Поступления от платёжных сервисов, внесённые в журнал как выплаты. Оплаты клиентов учитываются в результате проекта.</p>`)}
      ${card('Журнал выплат',rowsTable(payouts,project===undefined),'','full')}</div>`,
    journal:()=>card('Журнал операций',selection+rowsTable(filtered,project===undefined,Boolean(selection)),'','finance-grid'),
  };
  return `<div class="finance-toolbar">${filters}<div class="view-tabs" role="group" aria-label="Раздел финансов">${views}</div></div>`+panes[viewState.financeView]();
}

function incomeStatement(current,previous) {
  const lines=[
    ['Оплаты клиентов',current.gross,'gross'],
    ['Возвраты',-current.refunds,'refunds'],
    ['Выручка после возвратов',current.revenue,'revenue'],
    ['Комиссии платежей',-current.fees,'fees'],
    ['Расходы на сервисы и прочее',-current.expenses,'expenses'],
  ];
  return `<dl class="statement">${lines.map(([label,value,key])=>`<div class="${key==='revenue'?'statement-subtotal':''}"><dt>${label}</dt><dd>${journalAmount(value || 0,key)}</dd></div>`).join('')}</dl>
    <div class="statement-result"><div><p>Результат до налогов</p><p class="meta">${varianceText(current.profit-previous.profit)} к прошлому месяцу</p></div><strong class="${current.profit<0?'negative':''}">${journalAmount(current.profit,'profit')}</strong></div>`;
}

function financePage() {
  if (!data.transactions.length) return heading('Финансы','') + firstRecord({
    title:'Доходы и расходы студии',description:'Первая операция появится в журнале и в итогах месяца. Её можно отнести к проекту или ко всей студии.',
    label:'Добавить операцию',action:canWork() && 'transaction',example:'Итог месяца',
    sample:`<div class="balance-example">
      <b>25 500 ₽</b>
      <div class="balance-split" aria-hidden="true"></div>
      <div><span>Осталось 85%</span><span>Расходы 15%</span></div>
      <div><span>Выручка 30 000 ₽</span><span>4 500 ₽</span></div>
    </div>`,
  });
  return heading('Финансы','',button('Добавить операцию','transaction',`data-project="${viewState.financeProject ?? ''}"`,'primary')) +
    financeContent(viewState.financeProject,true) +
    (viewState.financeProject!==undefined || viewState.financeView!=='result' ? '' : `<div class="finance-projects">${card('По проектам',data.projects.length ? `<div class="table-scroll"><table><thead><tr><th>Проект</th><th>Выручка</th><th>Расходы</th><th>Результат</th></tr></thead><tbody>${[...data.projects,{id:'',name:'Общее по студии'}].map(p=>{
      const v=actual(viewState.chosenMonth,p.id);
      return `<tr><td>${p.id && isModuleEnabled('projects') ? `<button class="row-link" data-route="project/${p.id}/finance">${esc(p.name)}</button>` : esc(p.name)}</td>${['revenue','costs','profit'].map(key=>`<td>${journalAmount(v[key],key,{project:p.id})}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>` : empty('Создай проект, чтобы сравнивать результаты.'))}</div>`);
}

function forecast(assumptions,index) {
  const traffic = Math.round(assumptions.traffic * (1 + assumptions.growth/100)**index);
  const sales = Math.round(traffic * assumptions.conversion/100);
  const revenue = sales * assumptions.price;
  const costs = revenue*assumptions.fee/100 + sales*assumptions.unit + assumptions.fixed;
  return {traffic,sales,revenue,costs,profit:revenue-costs};
}

function modelPage(project) {
  const model = data.models[project.id]?.[viewState.scenario] || defaults[viewState.scenario];
  viewState.modelStart = model.start || viewState.chosenMonth;
  return `<div class="detail-grid model-layout"><form class="card" id="model-form" data-project="${esc(project.id)}"><div class="card-head"><h2>Допущения</h2><button class="button primary" type="submit">Сохранить</button></div>
    <div class="form-grid"><label>Сценарий<select data-filter="scenario">${options(scenarios,viewState.scenario)}</select></label>
    <label>Первый месяц прогноза<input data-filter="modelStart" type="month" value="${viewState.modelStart}" required></label>
    ${inputFields.map(([key,label,min,max,step])=>`<label>${label}<input type="number" name="${key}" min="${min}" max="${max}" step="${step}" value="${model[key]}" required></label>`).join('')}</div>
    <p class="sub" id="model-status">Модель разовых оплат. Факт берётся из журнала операций.</p></form>
    ${card('Прогноз и факт на три месяца',`<p class="sub" id="forecast-scope"></p><div id="forecast-chart"></div>
      <p class="forecast-breakeven">Оплат в месяц для безубыточности <strong id="breakeven"></strong></p>`)}
    ${card('Расчёт по месяцам',`<div class="table-scroll forecast-table"><table><thead><tr><th>Месяц</th><th>Оплаты</th><th>Выручка</th><th>Расходы</th><th>Прогноз результата</th><th>Факт</th><th>Факт − прогноз</th></tr></thead><tbody id="forecast-body"></tbody></table></div>`,'','full')}</div>`;
}

function varianceText(value) {
  const rounded=Math.round(value*100)/100;
  return rounded>0 ? '+'+rub(rounded) : rub(rounded===0 ? 0 : rounded);
}

function refreshForecast(form) {
  if (!form.checkValidity()) return;
  $('#forecast-scope').textContent=scenarios[viewState.scenario]+' сценарий · с '+monthText(viewState.modelStart);
  const assumptions = Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,Number(value)]));
  const margin = assumptions.price*(1-assumptions.fee/100)-assumptions.unit;
  const stableMargin = Math.round(margin*1e8)/1e8;
  $('#breakeven').textContent = assumptions.fixed===0 && stableMargin>=0 ? '0' : stableMargin>0 ? Math.ceil(assumptions.fixed/stableMargin).toLocaleString('ru-RU') : 'Недостижимо';
  const points = [0,1,2].map(index=>{
    const f=forecast(assumptions,index), period=month(index,viewState.modelStart);
    const rows=projectOperations(period,form.dataset.project);
    return {f,period,observed:rows.some(row=>row.type!=='payout') ? amounts(rows).profit : null};
  });
  $('#forecast-chart').innerHTML = comparisonChart(points.map(({f,period,observed})=>({
    label:monthText(period,monthShort).replace('.','')+' '+period.slice(0,4),values:[f.profit,observed],
  })),['Прогноз результата','Фактический результат']);
  $('#forecast-body').innerHTML = points.map(({f,period,observed})=>{
    const delta=observed===null ? null : observed-f.profit;
    return `<tr><td>${monthText(period)}</td><td>${f.sales.toLocaleString('ru-RU')}</td><td>${rub(f.revenue)}</td><td>${rub(f.costs)}</td><td class="${f.profit<0?'negative':'green'}">${rub(f.profit)}</td><td>${observed===null ? '—' : journalAmount(observed,'profit',{project:form.dataset.project,month:period})}</td><td class="${delta===null || Math.abs(delta)<.005 ? '' : delta<0?'negative':'green'}">${delta===null ? '—' : varianceText(delta)}</td></tr>`;
  }).join('');
}

export { actual, amounts, defaults, journalAmount, metrics, monthControl, projectOperations, refreshForecast, types, varianceText };

export default {
  id:'finance', title:'Финансы', icon:'₽', render:financePage,
  create:{label:'Операцию',action:'transaction',projectScoped:true},
  projectSections:{
    finance:{title:'Финансы',render:project=>financeContent(project.id),create:{label:'Добавить операцию',action:'transaction'}},
    model:{title:'Финансовая модель',render:modelPage},
  },
  afterRender(root) {
    const form=root.querySelector('#model-form');
    if (form) refreshForecast(form);
  },
};
