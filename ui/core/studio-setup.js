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
      <h1>Настрой свою студию</h1>
      <p>Начни с проекта и первой задачи. Модули можно настроить позже.</p>
    </header>
    <div class="studio-welcome-grid studio-setup-grid" aria-label="Начало работы">
      ${setupStep('＋',project?'Первый проект создан':'Создать первый проект',
        project ? project.name : projectsEnabled ? 'Добавь проект, чтобы собрать его задачи и расходы в одном месте.' : 'Включи модуль «Проекты» в настройках студии.',
        project && projectsEnabled ? button('Открыть проект','','data-route="project/'+esc(project.id)+'"') :
          projectsEnabled ? button('Создать проект','project','','primary') : button('Открыть настройки','','data-route="profile/modules/setup"'),'h2')}
      ${setupStep('link','Пригласить коллегу',hosted ? 'Создай одноразовую ссылку для доступа к студии.' :
        'Укажи почту коллеги и выбери его роль в студии.',button('Пригласить коллегу','','data-route="profile/team/setup"'),'h2')}
      ${setupStep('▦','Выбрать модули','Включи то, чем будете пользоваться. Порядок модулей можно поменять перетаскиванием.',
        button('Настроить модули','','data-route="profile/modules/setup"'),'h2')}
    </div>
    <div class="studio-setup-footer">${button('Открыть студию','','data-route="'+esc(home)+'"','quiet')}</div>
  </section>`;
}
