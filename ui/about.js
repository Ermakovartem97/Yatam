const tabs=document.querySelectorAll('.sample-tabs button');
const screens=document.querySelectorAll('.sample section');
const next=document.querySelector('[data-next]');
const labels=['Поручить агенту','Посмотреть план','К началу'];
let step=0;
function show(index) {
  step=index;
  tabs.forEach((tab,i)=>{
    tab.setAttribute('aria-pressed',String(i===index));
    screens[i].hidden=i!==index;
  });
  next.previousElementSibling.textContent='0'+(index+1)+' / 03';
  next.textContent=labels[index];
}
tabs.forEach((tab,i)=>tab.onclick=()=>show(i));
next.onclick=()=>show((step+1)%tabs.length);

document.querySelector('.example-trigger').onclick=()=>{
  show(step===1?2:1);
  document.getElementById('example').scrollIntoView({block:'center'});
  tabs[step].focus({preventScroll:true});
};
