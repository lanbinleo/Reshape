// 数据库热备份：VACUUM INTO 到 ./backups/reshape-<时间>.db
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DB_PATH } from '../src/config.ts';

const dir = resolve(process.env.RESHAPE_BACKUP_DIR ?? './backups');
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = resolve(dir, `reshape-${stamp}.db`);

if (!existsSync(DB_PATH)) {
	console.error(`数据库不存在：${DB_PATH}`);
	process.exit(1);
}
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA busy_timeout = 5000');
db.prepare('VACUUM INTO ?').run(out);
db.close();
console.log(`backup → ${out}`);
