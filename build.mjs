import { readFile, mkdir, writeFile, copyFile, cp, readdir, rm } from 'node:fs/promises';

import {dirname} from 'node:path';
import {addEnglish} from './localization.mjs';

const files=await readdir('ui',{recursive:true,withFileTypes:true});
const assets=Object.fromEntries(await Promise.all(files.flatMap(entry=>{
  if (!entry.isFile()) return [];
  const file=(entry.parentPath+'/'+entry.name).replaceAll('\\','/');
  const mime=file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'';
  return mime?[readFile(file,'utf8').then(content=>[file==='ui/index.html'?'/':file.slice(2),[mime,content]])]:[];
})));

addEnglish(assets);

// Do not distribute files left behind by renamed or removed modules.
await Promise.all(['server','public'].map(directory=>
  rm(new URL('./dist/'+directory,import.meta.url),{recursive:true,force:true})));
await mkdir('dist/server/ui/core',{recursive:true});
await mkdir('dist/server/runtime',{recursive:true});
await mkdir('dist/.openai', { recursive: true });
try { await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json'); }
catch (error) {
  if (error.code!=='ENOENT') throw error;
  await rm('dist/.openai/hosting.json',{force:true});
}
const journal=JSON.parse(await readFile('drizzle/meta/_journal.json','utf8'));
const migrations=await Promise.all(journal.entries.map(async ({tag})=>({
  tag, statements:(await readFile('drizzle/'+tag+'.sql','utf8')).split('--> statement-breakpoint').map(sql=>sql.trim()).filter(Boolean),
})));
const runtimeFiles=['project-github.mjs','desk.mjs','flows.mjs','skills.mjs','skill-resources.mjs','documents.mjs','records.mjs','transfer.mjs','connect.mjs','workspace.mjs','studio-access.mjs','studio-profile.mjs','task-comments.mjs','tasks.mjs','plans.mjs','assistant.mjs','agents.mjs','providers.mjs','personal-connections.mjs','http.mjs'];
const sharedFiles=['github-repository.js','record-change.js','transfer-format.js','relation-data.js','workspace-scope.js'];
await Promise.all([
  ...runtimeFiles.map(file=>copyFile('server/'+file,'dist/server/runtime/'+file)),
  ...sharedFiles.map(file=>copyFile('ui/core/'+file,'dist/server/ui/core/'+file)),
  writeFile('dist/server/index.js',`import worker from './runtime/workspace.mjs';
export { getStudioAccess } from './runtime/studio-access.mjs';
const assets = ${JSON.stringify(assets)};
export default { fetch: (request, env) => worker.fetch(request, env, assets) };
`),
  writeFile('dist/server/migrations.js','export default '+JSON.stringify(migrations)+';\n'),
  cp('ui','dist/public',{recursive:true}),
]);
await Promise.all(Object.entries(assets).filter(([path])=>path.startsWith('/en/')).map(async ([path,[,source]])=>{
  const file='dist/public'+path;
  await mkdir(dirname(file),{recursive:true});
  await writeFile(file,source);
}));
await copyFile('docs/brandbook.html','dist/public/brandbook.html');
