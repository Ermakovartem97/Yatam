const hash=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
const status=document.querySelector('[role=status]');
const form=document.querySelector('form');
const submit=form.querySelector('button');
async function check() {
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    status.textContent='Выбери «Подключить» в меню Yatam Connect на панели Windows.';
    return;
  }
  try {
    const response=await fetch('/api/profile?view=devices');
    if (!response.ok) throw Error();
    status.textContent='Аккаунт · '+(await response.json()).account;
    form.querySelector('strong').textContent=hash.slice(0,8).toUpperCase();
    form.hidden=false;
    window.removeEventListener('focus',check);
  } catch {
    status.textContent='Открой Yatam по ссылке ниже, войди и вернись в эту вкладку.';
    window.addEventListener('focus',check);
  }
}
form.onsubmit=async event=>{
  event.preventDefault();
  submit.disabled=true;
  try {
    const response=await fetch('/api/profile?view=devices',{method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'pair',hash,name:form.querySelector('input').value})});
    if (!response.ok) throw Error((await response.json()).message);
    const {id}=await response.json();
    form.hidden=true;
    status.textContent='Остался один шаг. В окне Yatam Connect на компьютере проверь аккаунт и нажми «Разрешить».';
    if (!id) return;
    const until=Date.now()+300000;
    while (Date.now()<until) {
      await new Promise(resolve=>setTimeout(resolve,3000));
      try {
        const {devices}=await (await fetch('/api/profile?view=devices',{cache:'no-store'})).json();
        if (devices.some(device=>device.id===id)) {
          status.textContent='Компьютер подключён. Открой задачу → ИИ-помощник → Yatam Connect.';
          return;
        }
      } catch { /* Recheck the same pairing, never submit it again. */ }
    }
    status.textContent='Подключение не подтверждено. Проверь «Профиль → Подключения» или начни заново из трея.';
  } catch (error) { status.textContent=error.message; submit.disabled=false; }
};
check();
