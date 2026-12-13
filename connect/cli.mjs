import { execFile } from 'node:child_process';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stripVTControlCharacters } from 'node:util';

const clean=text=>stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}]/gu,c=>c==='\n'?c:' ');
const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>
  /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|USERPROFILE|HOME|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|CODEX_HOME|LANG)$/i.test(name)));

async function codex(args,input='') {
  const cwd=await mkdtemp(join(tmpdir(),'yatam-'));
  try {
    return await new Promise((resolve,reject)=>{
      const child=execFile('codex',args,{cwd,env,windowsHide:true,timeout:input?300000:15000,maxBuffer:1024*1024},
        (error,stdout,stderr)=>{
          if (error) reject(new Error('Проверь установку Codex CLI, версию и вход через codex login.'));
          else resolve({stdout,stderr});
        });
      child.stdin?.on('error',()=>{});
      child.stdin?.end(input);
    });
  } finally { await rmdir(cwd).catch(()=>{}); }
}

async function checkLogin() {
  const login=await codex(['login','status']);
  if (!/logged in using chatgpt/i.test(login.stdout+login.stderr)) {
    throw new Error('Для Connect нужен вход через ChatGPT в Codex CLI.');
  }
}

async function execute(prompt) {
  await checkLogin();
  const {stdout}=await codex(['exec','--ignore-user-config','--ignore-rules','--skip-git-repo-check',
    '--ephemeral','--sandbox','read-only','--color','never','-c','web_search="disabled"',
    ...['shell_tool','unified_exec','apps','plugins','multi_agent'].flatMap(name=>['--disable',name]),'-'],
    'Дай текстовый ответ по запросу. Не используй инструменты, файлы и сетевые источники.\n'+prompt);
  const answer=clean(stdout.trim());
  if (!answer || answer.length>12000) throw new Error('Ответ пустой или длиннее 12 000 символов. Он не отправлен.');
  return answer;
}

export async function runConnect({ask,log,request,run=execute}) {
  const code=(await ask('Одноразовый код из задачи Yatam: ')).trim();
  if (!/^[a-f0-9]{32}$/.test(code)) throw new Error('Неверный формат кода.');
  const job=await request({action:'claim',code});
  const confirm=async question=>(await ask(question+' [да/Нет] ')).trim().toLowerCase()==='да';
  let answer,started=false;
  try {
    log('\nЗапрос из задачи\n'+clean(job.prompt)+'\n──── Конец запроса ────');
    if (await confirm('Передать текст в Codex с расходом лимита ChatGPT?')) {
      const permission=await request({action:'start',code:job.receipt});
      if (!permission.started) throw Error('Запуск не подтверждён.');
      started=true;
      answer=await run(job.prompt);
      log('\nОтвет Codex\n'+answer+'\n──── Конец ответа ────');
      if (!await confirm('Вернуть ответ в Yatam для личного просмотра?')) answer=null;
    }
  } catch (error) {
    await request({action:started?'unknown':'decline',code:job.receipt}).catch(()=>{});
    throw error;
  }
  const delivery={action:answer?'finish':'decline',code:job.receipt,answer};
  for (;;) {
    try { await request(delivery); break; }
    catch (error) {
      if (!answer || error.final || !await confirm('Доставка не подтверждена. Сохрани текст из терминала. Повторить только доставку без запуска Codex?')) throw error;
    }
  }
  log(answer?'Нажми «Проверить статус» в задаче.':'Ответ не отправлен.');
}

async function main() {
  if (process.argv[2]==='--check') {
    const {stdout}=await codex(['--version']);
    console.log(clean(stdout.trim())+' · CLI найден.');
    await checkLogin();
    console.log('Codex сообщает о входе через ChatGPT.');
    return;
  }
  if (!process.stdin.isTTY) throw new Error('Запусти Connect в интерактивном терминале.');
  const origin=process.argv[2]==='--local'?'http://127.0.0.1:4173':'https://yatam.vercel.app';
  async function request(body) {
    const response=await fetch(origin+'/api/workspace?view=connect-client',{
      method:'PUT',redirect:'error',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(15000)
    });
    if (!response.ok) throw Object.assign(new Error('Проверь код, срок действия и доступ к задаче в Yatam.'),{final:[400,401,403,409,410].includes(response.status)});
    return response.json();
  }
  console.log('Yatam Connect · '+origin);
  const rl=createInterface({input:process.stdin,output:process.stdout,historySize:0});
  try { await runConnect({ask:q=>rl.question(q),log:console.log,request}); }
  finally { rl.close(); }
}

if (import.meta.main) main().catch(error=>{ console.error(error.message); process.exitCode=1; });
