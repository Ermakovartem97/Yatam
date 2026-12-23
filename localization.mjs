import {tokenizer,parse} from 'acorn';
import dictionary from './translations.json' with {type:'json'};

const words=/[а-яА-ЯёЁ][а-яА-ЯёЁ ,.?…!:;№0-9«»%—–·()\-]*[а-яА-ЯёЁ]|[а-яА-ЯёЁ]/g;
// Match mixed-script labels as a unit so the product name can change position.
const mixed=Object.keys(dictionary).filter(key=>/[a-z]/i.test(key)).sort((a,b)=>b.length-a.length);
const phrase=new RegExp([...mixed.map(key=>RegExp.escape(key)),words.source].join('|'),'g');
const options={ecmaVersion:'latest',sourceType:'module'};
function lookup(key){
  if (!Object.hasOwn(dictionary,key)) throw Error('Missing English translation: '+key);
  return dictionary[key];
}

// Translate source literals before interpolation. Identifiers, regexes and stored values stay intact.
export function englishModule(source){
  let output='',cursor=0;
  for (const token of tokenizer(source,options)){
    if (!['string','template'].includes(token.type.label)) continue;
    const value=source.slice(token.start,token.end);
    const translated=value.replace(phrase,lookup).replaceAll('ru-RU','en-US')
      .replace(/^'ru'$/,match=>/\b(?:toLocaleString|localeCompare)\([^()]*$/.test(source.slice(Math.max(0,token.start-80),token.start))?"'en'":match).replaceAll('API-key','API key');
    output+=source.slice(cursor,token.start)+translated;
    cursor=token.end;
  }
  output+=source.slice(cursor);
  if (output.includes('response.json()')) {
    output="import {readResponse} from '/en/messages.js';\n"+output.replaceAll('response.json()','readResponse(response)');
  }
  parse(output,options);
  return output;
}

function translator(table){
  return 'const table='+JSON.stringify(table)+';\nexport const translate=text=>text.replace('+phrase+',key=>table[key]??key);\n';
}

export function addEnglish(assets){
  const markup={};
  for (const [path,[mime,source]] of Object.entries(assets)){
    if (mime==='text/html') {
      for (const key of source.match(phrase)??[]) markup[key]=lookup(key);
    }
    if (mime!=='text/javascript') continue;
    const skip=/\/(notes\.example|locale|bootstrap)\.js$/.test(path);
    assets['/en'+path]=[mime,skip?source:englishModule(source)];
  }
  assets['/en/markup.js']=['text/javascript',translator(markup)];
  assets['/en/messages.js']=['text/javascript',`
export async function readResponse(response){
  const data=await response.json();
  if (!response.ok && typeof data?.message==='string') {
    const {translate}=await import('./errors.js');
    data.message=translate(data.message);
  }
  return data;
}`];
  assets['/en/errors.js']=['text/javascript',translator(dictionary)];
}
