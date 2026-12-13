import { getDatabase } from './vercel-db.mjs';
import { rotateVault } from './personal-connections.mjs';

try {
  const result=await rotateVault({...process.env,DB:await getDatabase(process.env)});
  console.log(result);
  if (result.failed) process.exitCode=1;
} catch {
  console.error('Перенос не завершён. Проверь подключение и ключи. Не удаляй предыдущий ключ.');
  process.exitCode=1;
}
