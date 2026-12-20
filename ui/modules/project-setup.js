import { button, esc } from '../core/ui.js';
import { setupStep } from '../core/setup-step.js';

export function projectSetupScreen(project,{task,taskCount,repository,service,tasksEnabled,canManage}) {
  const projectPath='project/'+esc(project.id);
  const scope=`data-project="${esc(project.id)}"`;
  const section=(name,tab,kind='quiet')=>button(name,'',`data-route="${projectPath}/${tab}"`,kind);
  const action=tasksEnabled
    ? task ? section('Открыть доску проекта','tasks','primary') : button('Создать задачу','task',scope,'primary')
    : canManage ? button('Настроить модули','','data-route="profile/modules"','primary') : '';
  return `<section class="studio-welcome studio-setup project-setup">
    <header class="studio-welcome-hero">
      <h2>${!tasksEnabled?'Задачи отключены':taskCount>1?'Доска проекта':task?'Первая задача на доске':'Добавь первую задачу'}</h2>
      <p>${!tasksEnabled?'Для работы с доской включи модуль «Задачи» в настройках студии.':taskCount>1?'Задач в проекте — '+taskCount:task
        ? (Number.isSafeInteger(task.number)?'Д-'+task.number+' · ':'')+esc(task.title)
        : 'Достаточно названия. Задача появится в проекте «'+esc(project.name)+'».'}</p>
      ${action}
    </header>
    <div class="setup-options">
      ${canManage && task && tasksEnabled ? setupStep('team','Работа с коллегами','Приглашение даёт доступ ко всей студии.',
        button('Пригласить коллегу','',`data-route="profile/team/setup/${esc(project.id)}"`,'quiet')) : ''}
      ${setupStep('plug','GitHub',repository || 'Подключи публичный репозиторий, чтобы видеть коммиты и пулл-реквесты.',
        section(repository?'Открыть GitHub':'Подключить','github'))}
      ${setupStep('overview','Сервисы проекта',service?.name || 'На карте можно отметить хостинг, оплату и аналитику.',
        service?section('Открыть карту','map'):button('Добавить сервис','service',scope,'quiet'))}
    </div>
  </section>`;
}
