import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import worker from './dist/server/index.js';
import migrations from './dist/server/migrations.js';
import { projectGitHubRoute } from './server/project-github.mjs';

const db = new DatabaseSync(process.env.STUDIO_DB || process.env.DUET_DB || (existsSync('duet.sqlite') ? 'duet.sqlite' : 'studio.sqlite'));
const email=process.env.STUDIO_CREATOR_EMAIL || 'local@studio.test';
db.exec('CREATE TABLE IF NOT EXISTS local_migrations (tag TEXT PRIMARY KEY)');
const applied=db.prepare('SELECT tag FROM local_migrations WHERE tag = ?');
const markApplied=db.prepare('INSERT INTO local_migrations VALUES (?)');
for (const {tag,statements} of migrations) {
  if (applied.get(tag)) continue;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const sql of statements) db.exec(sql.replace(/CREATE TABLE (?!IF NOT EXISTS)/g,'CREATE TABLE IF NOT EXISTS '));
    markApplied.run(tag);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
const DB = {
  batch(statements) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const results=statements.map(({sql,args=[]})=>{
        const statement=db.prepare(sql);
        if (statement.columns().length) return {rows:statement.all(...args)};
        return {rowsAffected:Number(statement.run(...args).changes),rows:[]};
      });
      db.exec('COMMIT');
      return results;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  },
  prepare(query) {
    const statement = db.prepare(query);
    const execute = (...values) => ({
      first: () => statement.get(...values),
      all: () => ({results:statement.all(...values)}),
      run: () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
    });
    return { ...execute(), bind: execute };
  },
};
const port = Number(process.env.STUDIO_PORT || process.env.DUET_PORT || 4173);
createServer(async (req, res) => {
  try {
    const headers = new Headers(req.headers);
    headers.set('oai-authenticated-user-id', 'local-preview');
    headers.set('oai-authenticated-user-email',email);
    const origin = 'http://' + (req.headers.host || '127.0.0.1:' + port);
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : req;
    const request=new Request(origin + req.url, {
      method: req.method, headers, body, duplex: body ? 'half' : undefined,
    });
    const url=new URL(request.url);
    const response=url.pathname==='/api/project-github'
      ? await projectGitHubRoute(request,url,DB,email,fetch,email)
      : await worker.fetch(request,{ DB, STUDIO_CREATOR_EMAIL:email, network:fetch, AI_VAULT_KEY:process.env.AI_VAULT_KEY, AI_VAULT_PREVIOUS_KEY:process.env.AI_VAULT_PREVIOUS_KEY, AI_CONNECTIONS:process.env.AI_CONNECTIONS, OPENROUTER_STUDIOS:process.env.OPENROUTER_STUDIOS });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('Студия · http://127.0.0.1:' + port));
