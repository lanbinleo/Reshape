// 生成 argon2id 密码哈希：node scripts/hash-password.ts '你的密码'
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { hashPassword } from '../src/auth.ts';

let pw = process.argv[2] ?? process.env.RESHAPE_PASSWORD ?? '';
if (!pw) {
	const rl = createInterface({ input: stdin, output: stdout });
	pw = await rl.question('输入密码：');
	rl.close();
}
if (pw.length < 6) {
	console.error('密码至少 6 位');
	process.exit(1);
}
console.log(await hashPassword(pw));
