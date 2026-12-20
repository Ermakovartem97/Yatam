import { esc } from './ui.js';
import { railIcon } from './rail.js';

export function setupStep(icon,title,description,action,heading='h3') {
  return `<article class="setup-option">
    ${railIcon(icon)}
    <div><${heading}>${esc(title)}</${heading}><p>${esc(description)}</p></div>
    ${action}
  </article>`;
}
