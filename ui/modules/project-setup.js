import { button, esc } from '../core/ui.js';
import { setupStep } from '../core/setup-step.js';

export function projectSetupScreen(project,{task,repository,service,tasksEnabled,canManage}) {
  const projectPath='project/'+esc(project.id);
  const scope=`data-project="${esc(project.id)}"`;
  const section=(name,tab)=>button(name,'',`data-route="${projectPath}/${tab}"`);
  const tasks=tasksEnabled
    ? task ? section('Открыть задачи','tasks') : button('Добавить задачу','task',scope,'primary')
    : canManage ? button('Настроить модули','','data-route="profile/modules"') : '';
  return `<section class="studio-welcome studio-setup project-setup">
    <header class="studio-welcome-hero">
      <h2>${task && tasksEnabled?'Задача на доске':'Начни работу над проектом'}</h2>
      <p>${task && tasksEnabled && canManage?'Приглашённый коллега получит доступ ко всей студии.':'GitHub и сервисы можно подключить позже.'}</p>
      ${task && tasksEnabled && canManage ? button('Пригласить коллегу в студию','',`data-route="profile/team/setup/${esc(project.id)}"`,'primary') : ''}
    </header>
    <div class="studio-welcome-grid studio-setup-grid">
      ${setupStep('✓',
        task && tasksEnabled?'Первая задача добавлена':'Добавить первую задачу',
        tasksEnabled ? task?.title || 'Запиши, что сделать первым. Задача появится на доске этого проекта.'
          : 'Модуль «Задачи» выключен в этой студии.',tasks)}
      ${setupStep('link',
        repository?'Репозиторий привязан':'Привязать репозиторий GitHub',
        repository || 'Привяжи публичный репозиторий, чтобы видеть коммиты и пулл-реквесты.',
        section(repository?'Открыть GitHub':'Привязать репозиторий','github'))}
      ${setupStep('▦',
        service?'Первый сервис добавлен':'Добавить сервисы',
        service?.name || 'Добавь хостинг, оплату или аналитику, чтобы видеть их на карте проекта.',
        service?section('Открыть карту сервисов','map'):button('Добавить сервис','service',scope))}
    </div>
  </section>`;
}
