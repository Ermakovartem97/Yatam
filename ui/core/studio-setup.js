import { button, esc } from './ui.js';
import { setupStep } from './setup-step.js';

export function isEmptyStudio(data) {
  return Boolean(data && !data.demo && ['projects','tasks','ideas','services','transactions'].every(key=>!data[key].length)
    && !Object.keys(data.models).length && !Object.keys(data.extensions ?? {}).length);
}

export function studioSetupScreen({name,project,projectsEnabled,hosted,home}) {
  return `<section class="studio-welcome studio-setup">
    <header class="studio-welcome-hero">
      <p class="studio-setup-name">${esc(name)}</p>
      <h1>${!projectsEnabled?'Проекты отключены':project?'Первый проект создан':'Создай первый проект'}</h1>
      <p>${!projectsEnabled?'Включи модуль «Проекты» в настройках студии.':project?esc(project.name):
        'Назови проект, например «Сайт». Затем добавь в него первую задачу.'}</p>
      ${!projectsEnabled ? button('Настроить модули','','data-route="profile/modules/setup"','primary') :
        project ? button('Открыть проект','','data-route="project/'+esc(project.id)+'"','primary') :
        button('Создать проект','project','','primary')}
    </header>
    <div class="setup-options">
      ${setupStep('team','Команда',hosted ? 'Приглашение даёт доступ ко всей студии.' :
        'Укажи почту коллеги и выбери его роль.',button('Пригласить коллегу','','data-route="profile/team/setup"','quiet'),'h2')}
      ${projectsEnabled?setupStep('overview','Модули','Выбери разделы и их порядок для всей команды.',
        button('Настроить модули','','data-route="profile/modules/setup"','quiet'),'h2'):''}
    </div>
    <div class="studio-setup-footer">${button('Открыть студию','','data-route="'+esc(home)+'"','quiet')}</div>
  </section>`;
}
