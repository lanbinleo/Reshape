# Reshape

一个只追踪两件事的健身应用：**身体数据**（体重 / 体脂率 / 骨骼肌）和**力量训练**（计划 → 记录 → 双轨渐进）。

- `web/` SvelteKit 5 + TypeScript，PWA，手机与电脑同一套界面
- `server/` Node 24 + Hono + SQLite，单用户，密码登录
- `docs/` 产品与接口文档（先文档后代码）

## 两种运行方式

**只跑前端（mock 数据，存在浏览器 localStorage）**

```bash
cd web && pnpm install && pnpm dev      # http://127.0.0.1:5173，密码 reshape
```

**前后端一起（真实数据，SQLite）**

```bash
cd server && pnpm install
export RESHAPE_PASSWORD_HASH=$(node scripts/hash-password.ts 'dev-pass')
export RESHAPE_DB=./data/dev.db RESHAPE_PUBLIC=../web/build RESHAPE_INSECURE_COOKIE=1
pnpm dev                                 # http://127.0.0.1:3000
```

前端联调：`cd web && VITE_API_MODE=real pnpm dev`（Vite 把 `/api` 代理到 3000）。

## 部署

```bash
cp .env.example .env    # 填 RESHAPE_PASSWORD_HASH
docker compose up -d --build
```

详见 `docs/04-runbook.md`。

## 文档

| 文件 | 内容 |
|---|---|
| `docs/00-brainstorm.md` | 最初的取舍与范围 |
| `docs/01-prd.md` | 产品需求、已定决策 |
| `docs/02-program.md` | 训练方案（A/B 课、组数、次数区间） |
| `docs/03-backend-spec.md` | 数据模型、API 契约、渐进算法、安全要求 |
| `docs/04-runbook.md` | 部署与运维 |
| `docs/05-schedule-notify.md` | 训练日程（周模式/单日覆盖）与推送提醒 |
| `docs/templates/body-import.csv` | 历史体重导入模板 |
