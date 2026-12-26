import { esc } from './ui.js';

export function authLayout(title,content) {
  return `<div class="auth-layout">
    <aside class="auth-studio">
      <div class="auth-brand"><span class="brand-mark" aria-hidden="true"><i></i><i></i></span>Yatam</div>
      <div class="auth-studio-copy">
        <p>Вся работа<br>в одной студии</p>
        <span>Задачи, проекты и идеи команды под рукой.</span>
      </div>
      <div class="auth-board" aria-hidden="true">
        <div class="auth-board-bar"><span></span><span>Задачи</span><i></i></div>
        <div class="auth-board-lanes">
          <div class="auth-board-lane"><div><i></i> К выполнению</div>
            <div class="auth-board-task">Собрать идеи <small>Планирование</small><b>А</b></div>
            <div class="auth-board-task auth-board-muted">Проверить материалы</div></div>
          <div class="auth-board-lane"><div><i></i> В работе</div>
            <div class="auth-board-task auth-board-active">Обновить сайт <small>Дизайн</small><b>М</b></div></div>
          <div class="auth-board-lane"><div><i></i> Готово</div>
            <div class="auth-board-task">Проверить запуск <small>Сайт</small><b>К</b></div></div>
        </div>
      </div>
    </aside>
    <section class="hosted-login-card" aria-labelledby="auth-title">
      <h1 id="auth-title">${esc(title)}</h1>
      ${content}
      <a class="meta" href="/about.html#source" target="_blank" rel="noopener">Исходный код · AGPL-3.0-only</a>
    </section>
  </div>`;
}
