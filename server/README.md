# Reshape 后端

单用户健身追踪应用的服务端：REST API + SQLite + 同容器托管前端静态文件。

- 运行时：Node 24（TypeScript 通过 Node 原生 type-stripping 直接运行，**不需要编译步骤**）
- 框架：Hono（`@hono/node-server`）
- 数据库：`node:sqlite`（Node 内置，无原生依赖）
- 密码：argon2id（`hash-wasm`，纯 WASM，无原生依赖）
- 接口契约：`docs/03-backend-spec.md`，类型见 `src/types.ts`（与前端共享）

## 本地开发

```bash
cd server
pnpm install
export RESHAPE_PASSWORD_HASH=$(node scripts/hash-password.ts 'dev-pass')
export RESHAPE_DB=./data/dev.db
export RESHAPE_PUBLIC=../web/build      # 前端构建产物；不设则只提供 API
export RESHAPE_INSECURE_COOKIE=1        # 本地 http 调试
pnpm dev                                 # node --watch
```

前端联调：`cd web && VITE_API_MODE=real pnpm dev`，Vite 已把 `/api` 代理到 `127.0.0.1:3000`。

## 脚本

| 命令 | 说明 |
|---|---|
| `pnpm test` | vitest：渐进算法、看板计算、CSV、接口集成、与前端算法一致性 |
| `pnpm check` | `tsc --noEmit` 类型检查 |
| `pnpm hash-password '<密码>'` | 生成 `RESHAPE_PASSWORD_HASH` |
| `pnpm backup` | 热备份到 `./backups/`（`VACUUM INTO`） |

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `RESHAPE_DB` | `/data/reshape.db` | SQLite 文件路径，目录不存在会自动建 |
| `RESHAPE_PUBLIC` | `./public` | 前端构建目录 |
| `RESHAPE_PASSWORD_HASH` | 空 | **必填**，argon2id 编码串；为空时登录返回 503 |
| `TZ_APP` | `Asia/Shanghai` | 业务时区，决定「今天」和 `date` 字段 |
| `RESHAPE_INSECURE_COOKIE` | `0` | 设 1 时 cookie 不带 `Secure`，仅限内网 http 调试 |
| `RESHAPE_TRUST_PROXY` | `0` | 设 1 才采信 `X-Forwarded-For`/`X-Real-IP`（可信反代后开启，否则限速可被伪造 IP 绕过） |

## 目录

```
src/
  index.ts        启动
  app.ts          组装、中间件、静态托管
  auth.ts         登录、会话、限速
  db.ts           建表 / 迁移 / 种子
  seed.ts         动作库与默认课程（与前端同源）
  repo.ts         行 → API 对象
  routes/         body / exercises / workouts
  lib/            progression（双轨渐进）、compute（周均/CSV）、time、errors
tests/
  progression.test.ts  算法用例（升档、过渡、降档、不适、到顶…）
  compute.test.ts      周均、减脂占比、斜率、CSV 边界
  api.test.ts          接口集成（app.request，不占端口）
  parity.test.ts       与前端同一份算法结果对比，防漂移
```

## 说明

- `tests/parity.test.ts` 直接引用 `../web/src/lib/api/{progression,compute}.ts`，两侧算法一旦漂移测试就会失败。因此 `tsconfig.json` 把该文件排除在 `tsc` 之外（前端代码用无扩展名 import，NodeNext 解析不了），但它仍由 vitest 运行。
- 结算（`POST /workouts/:id/finish`）幂等：事务内用 `UPDATE ... WHERE status='in_progress'` 抢占，只有抢到的一方结算；结果存进 `workout.result_json`，重复调用返回同一份 changes。**多实例共享同一 SQLite 也成立**（已用两个进程并发验证）。
- 请求体限制：`/api/*` 1MB，登录 10KB；CSV 另按字节复核 1MB + 5000 行 + 每条 note ≤ 500 字 + 必须有表头。
- 登录限速按 TCP 源地址；只有 `RESHAPE_TRUST_PROXY=1` 才采信代理头，且取最右一跳。
- `workout_exercise.suggestion_json` 保存开始训练时的建议快照，历史记录不会因为后续调整区间而变化。
