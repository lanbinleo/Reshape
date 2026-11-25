# Reshape 后端技术规格 v0.1

> 读者：后端实现者。前端已按本文 §4 的接口用 mock 实现（`web/src/lib/api/`），后端只需实现同一契约。
> 业务背景见 `01-prd.md`、`02-program.md`。

## 1. 约束
- 单用户，自用；部署 Docker，先 Tailscale 内网，后续可能上公网 → 按公网安全标准
- 数据量极小（每天 1 条体重 + 每周 3 次训练），SQLite 足够
- 服务端是唯一数据源；前端 PWA 离线时只读缓存，不做离线写入（v0.1）

## 2. 技术栈（已实现，实现在 `server/`）
- 运行时：Node 24 + TypeScript（Node 原生 type-stripping 直接运行，无编译步骤）
- 框架：Hono + `@hono/node-server`
- 数据库：SQLite 走 Node 内置 `node:sqlite`（不用 `better-sqlite3`，省掉原生编译）；迁移靠 `PRAGMA user_version`
- 密码：argon2id（`hash-wasm`，纯 WASM）
- 前端为 SvelteKit 静态构建（adapter-static），由后端同容器托管于 `/`，API 在 `/api`
  （同源，避免 CORS 和跨站 cookie 问题）

## 3. 数据模型

所有时间戳 ISO 8601 UTC；`date` 为本地日期 `YYYY-MM-DD`（时区固定 `Asia/Shanghai`，由环境变量 `TZ_APP` 配置）。重量单位一律 kg。

```sql
CREATE TABLE body_entry (
  date TEXT PRIMARY KEY,              -- YYYY-MM-DD，每天一条
  weight_kg REAL NOT NULL CHECK (weight_kg BETWEEN 20 AND 300),
  body_fat_pct REAL CHECK (body_fat_pct BETWEEN 2 AND 70),
  skeletal_muscle_kg REAL CHECK (skeletal_muscle_kg BETWEEN 5 AND 100),
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE exercise (
  id TEXT PRIMARY KEY,                -- slug，如 lat-pulldown
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('compound','isolation','lower_light','core_timed')),
  muscle TEXT NOT NULL CHECK (muscle IN ('back','chest','shoulder','legs','glutes','arms','core')),
  load_type TEXT NOT NULL CHECK (load_type IN ('machine','dumbbell','bodyweight','timed')),
  load_steps TEXT,                    -- JSON number[]，可用重量档位，升序
  sets INTEGER NOT NULL,
  rep_low INTEGER NOT NULL,
  rep_high INTEGER NOT NULL,          -- timed 类型时单位为秒
  rest_sec INTEGER NOT NULL,
  substitute_id TEXT REFERENCES exercise(id),
  paused INTEGER NOT NULL DEFAULT 0,  -- 暂停（如缺指导的硬拉）
  cue TEXT                            -- 动作要点
);

CREATE TABLE template (               -- 用户自定义课程，sort 即轮换顺序
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL
);

CREATE TABLE template_slot (
  template_id TEXT NOT NULL REFERENCES template(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  exercise_id TEXT NOT NULL REFERENCES exercise(id),
  PRIMARY KEY (template_id, position)
);

CREATE TABLE progression_state (      -- 每个动作当前建议
  exercise_id TEXT PRIMARY KEY REFERENCES exercise(id),
  load_kg REAL,                       -- bodyweight/timed 为 NULL
  target_low INTEGER NOT NULL,        -- 过渡期内可低于 rep_low
  target_high INTEGER NOT NULL,
  in_transition INTEGER NOT NULL DEFAULT 0,
  miss_streak INTEGER NOT NULL DEFAULT 0,  -- 连续未达下限次数
  updated_at TEXT NOT NULL
);

CREATE TABLE workout (
  id TEXT PRIMARY KEY,                -- uuid
  date TEXT NOT NULL,
  day TEXT NOT NULL,                  -- template.id（课程删除后仍保留历史）
  status TEXT NOT NULL CHECK (status IN ('in_progress','finished','abandoned')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  note TEXT,
  result_json TEXT                    -- finish 的 changes 快照，保证重复 finish 幂等
);

CREATE TABLE workout_exercise (
  workout_id TEXT NOT NULL REFERENCES workout(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  exercise_id TEXT NOT NULL REFERENCES exercise(id),
  discomfort INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  suggestion_json TEXT NOT NULL,       -- 开始训练时的建议快照，后续改区间不影响历史
  PRIMARY KEY (workout_id, position)
);

CREATE TABLE set_log (
  id TEXT PRIMARY KEY,
  workout_id TEXT NOT NULL,
  position INTEGER NOT NULL,          -- 对应 workout_exercise.position
  set_index INTEGER NOT NULL,         -- 从 1 开始
  load_kg REAL,
  reps INTEGER NOT NULL,              -- timed 时为秒
  rpe INTEGER CHECK (rpe BETWEEN 6 AND 10),
  logged_at TEXT NOT NULL,
  FOREIGN KEY (workout_id, position) REFERENCES workout_exercise(workout_id, position) ON DELETE CASCADE,
  UNIQUE (workout_id, position, set_index)
);

CREATE TABLE session (
  id_hash TEXT PRIMARY KEY,           -- sha256(token)，不存明文 token
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
```

种子数据：`exercise`（常见动作库约 30 个）与 `template`/`template_slot` 按 `02-program.md` 初始化；`progression_state` 用其中的"起始建议"。
种子可直接复用前端 `web/src/lib/api/seed.ts`（同一份数据）。

## 4. API 契约

JSON，前缀 `/api`。除 `POST /api/auth/login` 外均需会话 cookie，否则 `401`。
错误格式：`{ "error": { "code": "VALIDATION", "message": "...", "details"?: any } }`。
TypeScript 类型以 `web/src/lib/api/types.ts` 为准（单一事实来源）。

### 4.1 鉴权
| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /auth/login | `{password}` → 204 + Set-Cookie；错误 401 |
| POST | /auth/logout | 删除会话 → 204 |
| GET | /auth/me | 204 已登录 / 401 |

### 4.2 身体数据
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /body?from=&to= | `BodyEntry[]`，按日期升序 |
| PUT | /body/:date | upsert 一条 → `BodyEntry` |
| DELETE | /body/:date | 204 |
| POST | /body/import?dry_run=1 | body 为 CSV 文本（`text/csv`）→ `ImportPreview` |
| POST | /body/import | 实际写入，同日覆盖 → `ImportPreview` |
| GET | /dashboard | `Dashboard`（见 §5） |

CSV 格式：`docs/templates/body-import.csv`。必须带表头（`date,weight_kg,...`），兼容 UTF-8 BOM、CRLF、空行；
单行错误不阻断整体，`ImportPreview = { total, valid, conflicts: string[], errors: {line, message}[] }`。
上限 5000 行 / 1MB（按**字节**算）、单条 note ≤ 500 字；`Content-Type` 必须为 `text/csv`（否则 415）；
超过 1MB 由请求体限制返回 413。日期必须是真实存在的日历日且不晚于今天。

**其他通用限制**：`/api/*` 请求体 ≤ 1MB（登录接口 ≤ 10KB，超出 413）；`GET /workouts?limit=` 只能是非负整数，`0` 表示全部（备份用），上限 200。

### 4.3 训练
| 方法 | 路径 | 说明（→ 为响应体） |
|---|---|---|
| GET | /exercises | → `Exercise[]`（含 progression） |
| POST | /exercises | body 为 `Exercise`；→ `Exercise`（201）；id 冲突 409 |
| PATCH | /exercises/:id | 改区间、组数、档位、paused、当前重量；→ `Exercise` |
| DELETE | /exercises/:id | 仍被课程引用时 409 `IN_USE`；→ 204 |
| GET | /templates | → `Template[]`，按轮换顺序 |
| PUT | /templates | 整体替换课程列表（含顺序）；引用未知动作 400；→ `Template[]` |
| GET | /today?day= | → `TodayPlan`；不传 day 按轮换推荐，传则返回指定课程（课程不存在 404） |
| POST | /workouts | body `{day}` → 创建 in_progress 训练，→ `Workout`（201）；已有进行中的 409 |
| GET | /workouts?limit= | → `Workout[]`（含 `sets`，按开始时间倒序，默认 50 上限 200） |
| GET | /workouts/:id | → `Workout`（含组记录） |
| PUT | /workouts/:id/sets | upsert 一组 `{position, set_index, load_kg, reps, rpe}`（幂等）；→ 更新后的 `Workout`；训练已结束 409 `NOT_EDITABLE` |
| DELETE | /workouts/:id/sets/:position/:set_index | → 更新后的 `Workout` |
| PATCH | /workouts/:id/exercises/:position | `{discomfort?, skipped?, note?, exercise_id?}`；换动作会清空该位置已记的组；→ 更新后的 `Workout` |
| POST | /workouts/:id/finish | 结算 → `{ workout, changes: ProgressionChange[] }`；已结算的重复调用返回同一份结果 |
| POST | /workouts/:id/abandon | 不结算 → 204 |

**轮换判定**：取最近一次 finished 训练的 day，在模板列表中取下一个（循环）；无历史或已被删除则取第一个。

## 5. Dashboard 计算

- 周：ISO 周（周一起）。周均 = 该周所有记录的算术平均，空值不参与
- 脂肪量 = 体重 × 体脂率 / 100；去脂 = 体重 − 脂肪量（按周均计算）
- 起点 = 最早一周；当前 = 最近一周
- 减脂占比 = (起点脂肪量 − 当前脂肪量) / (起点体重 − 当前体重)；体重未下降时为 null
- 近 4 周速率 = 最近 4 个周均做最小二乘斜率（kg/周），并给出占当前体重百分比
- `warning`：速率 > 1%/周 → `"fast_loss"`；骨骼肌近 4 周下降 > 0.5kg → `"muscle_drop"`

返回结构见 `types.ts` 的 `Dashboard`。

## 6. 双轨渐进算法（finish 时对每个非 skipped 动作执行）

输入：本次该动作的工作组、`progression_state`、`exercise`。

```
sets = 本次工作组（忽略 set_index > exercise.sets 的额外组）
if sets 为空: 不变
allTop  = sets.length >= exercise.sets && 每组 reps >= target_high
anyMiss = 存在一组 reps < target_low
avgRpe  = 有 rpe 的组的平均

if allTop and (avgRpe 为空 or avgRpe <= 9) and not discomfort:
    升档: load = 档位中下一档（bodyweight: 区间整体 +3/+5 且上限 30，timed: 上限 +10 秒且封顶 60，见下）
    target_low = rep_low - 2; target_high = rep_high; in_transition = 1; miss_streak = 0
    change = "up"
elif anyMiss:
    miss_streak += 1
    if miss_streak >= 2: 降一档, miss_streak = 0, in_transition = 0, 区间复原, change = "down"
    else change = "hold"
else:
    miss_streak = 0
    if in_transition and 每组 reps >= rep_low: in_transition = 0, 区间复原
    change = "hold"
```

- 档位：machine/dumbbell 取 `load_steps` 中严格大于（降档：严格小于）当前值的最近一档；已到顶/底则不变并返回 `change="capped"`
- 若实际做的重量与建议不同，以本次**最后一个工作组的重量**作为当前值再计算
- bodyweight：达标后区间上移 +3/+5（如 15–20 → 18–25），上限 30 后返回 `capped` 并提示"改为单腿或负重"；`target_low` 不会超过 `target_high`
- timed：达标后上限 +10 秒，达到 60 秒返回 `capped`
- 结算是幂等的：重复 finish 返回同一结果，不重复推进

`ProgressionChange = { exercise_id, change: 'up'|'hold'|'down'|'capped', from: Suggestion, to: Suggestion, reason: string }`

**必须有单元测试**，至少覆盖：升档、过渡期结束、连续两次未达标降档、不适不升档、到顶、RPE 10 不升档、额外组被忽略。

## 7. 安全
- 密码：`RESHAPE_PASSWORD_HASH`（argon2id）环境变量；提供 `npm run hash-password` 脚本
- 会话：32 字节随机 token，cookie `rs_session`，`HttpOnly; Secure; SameSite=Lax; Path=/`，30 天滑动过期；库中只存 sha256
- 内网 HTTP 调试可设 `RESHAPE_INSECURE_COOKIE=1`，默认关闭
- 登录限速：同 IP 每 15 分钟 5 次失败后锁定 15 分钟（内存实现即可）
- 写请求校验 `Origin` 与 Host 一致（CSRF 防护）
- 所有输入用 zod 校验；SQL 全部参数化
- 安全响应头：CSP（`default-src 'self'`）、`X-Content-Type-Options`、`Referrer-Policy`
- 日志不记录密码、cookie

## 8. 部署
- 单镜像多阶段构建：构建前端 → 复制到后端 `public/` → 运行
- 数据目录 `/data`（`reshape.db`），挂载卷；启动时自动迁移
- 非 root 用户运行；`HEALTHCHECK` 访问 `/api/health`
- 备份：`sqlite3 .backup` 或 `VACUUM INTO`，提供 `npm run backup`
- 环境变量：`PORT`、`RESHAPE_PASSWORD_HASH`、`TZ_APP`、`RESHAPE_INSECURE_COOKIE`
- HTTPS 由前置反代或 `tailscale serve` 提供

## 9. 交付验收
1. `docker compose up` 后可登录，前端所有页面数据来自真实 API
2. 前端把 `VITE_API_MODE=mock` 改为 `real` 无需改其他代码
3. §6 单元测试通过；CSV 导入模板文件可成功导入
