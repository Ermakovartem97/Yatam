import {language} from './locale.js';

document.documentElement.lang=language;
const entry=document.querySelector('script[data-entry]').dataset.entry;
if (language==='en') {
  const {translate}=await import('/en/markup.js');
  // Only the original page shell exists here. Never scan rendered workspace content.
  const nodes=document.createTreeWalker(document,NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) {
    const node=nodes.currentNode;
    if (!node.parentElement.closest('style,script')) node.data=translate(node.data);
  }
  for (const element of document.querySelectorAll('[title],[aria-label],[placeholder],[content],[alt]')) {
    for (const name of ['title','aria-label','placeholder','content','alt']) {
      if (element.hasAttribute(name)) element.setAttribute(name,translate(element.getAttribute(name)));
    }
  }
}
await import((language==='en'?'/en':'')+entry);
