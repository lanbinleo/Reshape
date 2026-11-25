# 训练日程与提醒 v0.1

## 1. 现状与问题

现在只有「课程轮换」：A→B→A→B……与星期几无关。
所以系统不知道哪天该休息，也不会提醒；「今天该练什么」按上一次训练推算，而不是按日历。

## 2. 目标

1. **周模式**：默认周一/三/五训练，其余休息；可改。
2. **日历**：在计划页看整月，哪天练、哪天休息一眼清楚。
3. **临时调整**：某天改成休息、某天临时加练、某天换别的课——只影响那一天。
4. **提醒**：每天 07:10 提醒称重；训练日 19:00 提醒当天要练什么。

## 3. 数据模型

```sql
-- 周模式：1=周一 … 7=周日
CREATE TABLE schedule (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  weekdays TEXT NOT NULL,        -- JSON number[]，如 [1,3,5]
  updated_at TEXT NOT NULL
);

-- 单日覆盖：只影响该日期
CREATE TABLE schedule_override (
  date TEXT PRIMARY KEY,         -- YYYY-MM-DD
  kind TEXT NOT NULL CHECK (kind IN ('rest','train')),
  template_id TEXT,              -- kind='train' 时可指定课程；空则按轮换
  note TEXT
);

CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  weight_reminder_at TEXT NOT NULL DEFAULT '07:10',
  workout_reminder_at TEXT NOT NULL DEFAULT '19:00',
  notify_enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE push_subscription (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

-- 已发提醒，防重复
CREATE TABLE notification_log (
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('weight','workout')),
  sent_at TEXT NOT NULL,
  PRIMARY KEY (date, kind)
);
```

## 4. 判定规则

```
day_kind(date):
  override = schedule_override[date]
  if override == 'rest'  → 休息
  if override == 'train' → 训练（课程 = override.template_id ?? 轮换）
  if ISO weekday(date) ∈ schedule.weekdays → 训练（课程 = 轮换）
  else → 休息
```

- 轮换只在**实际训练**时推进：取最近一次 finished 训练的课程，在课程列表里取下一个。
- 休息日不影响轮换。
- **日历只对未来生成**：今天及之后的日期按周模式/覆盖推算；过去的日期一律按真实训练记录回看
  （那天有 finished 训练就是训练日，否则是休息日），不受周模式和覆盖影响。`/api/calendar` 每天带
  `source: 'history' | 'schedule'` 区分。
- 「临时加练」= 给当天写一条 `kind='train'` 覆盖；「今天休息」= `kind='rest'`；
  「恢复默认」= 删除覆盖。

## 5. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /api/schedule | `{ weekdays: number[], overrides: {date,kind,template_id}[] }` |
| PUT | /api/schedule | 同上，整体替换；weekdays 去重校验 1–7 |
| GET | /api/calendar?month=YYYY-MM | 该月每天的 `{date, kind, template_id, template_name, is_past}` |
| GET | /api/settings | 提醒时间与开关 |
| PUT | /api/settings | 同上 |
| GET | /api/push/key | VAPID 公钥（服务端未启用推送时 503，当前总是可用） |
| POST | /api/push/subscribe | 保存订阅 |
| DELETE | /api/push/subscribe | 退订（body 带 endpoint） |
| POST | /api/push/test | 立刻给所有订阅发一条测试通知 |

`GET /today` 增加字段：`is_rest_day`、`next_training_date`、`day_kind`。

## 6. 提醒实现

- 服务端每分钟检查一次业务时区（`TZ_APP`）的时间：
  - `HH:MM == weight_reminder_at` 且今天没发过 → 发称重提醒
  - `HH:MM == workout_reminder_at` 且今天是训练日 → 发「今天练 X 课」
- 发送走 Web Push（`web-push` 库 + VAPID），订阅存 `push_subscription`
- `notification_log` 先抢占再发送（`INSERT OR IGNORE`），失败会撤销抢占，因此并发/重启都不会重复发
- 提醒时间到点后 10 分钟内仍在补发窗口，服务重启或休眠不会漏发
- 今天已经录过体重就不发称重提醒
- 单日覆盖指定了课程时，训练提醒用那门课的名字
- 应用被关掉也能收到：推送由服务端发起，不依赖浏览器醒着

## 7. 前提与限制（必须知道）

1. **必须 HTTPS**。Web Push 只能在安全上下文里注册；`localhost` 例外。所以内网 http 访问时，通知功能会提示不可用，需要 `tailscale serve` 或反代证书。
2. **Firefox Android 支持 Web Push**（装成 PWA 后可以收到）；iOS 上的 Firefox 不支持，只能换 Safari 加到主屏。
3. 通知权限由用户在设置页手动开启，浏览器不允许静默申请。
4. 推送服务（Mozilla autopush）不通时会在日志里报错，不影响其它功能。

## 8. 不做

- 不做「训练中途提醒」「补练提醒」
- 不做邮件/短信/微信
- 不做多用户各自的日程
