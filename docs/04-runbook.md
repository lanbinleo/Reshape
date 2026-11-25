# Reshape 运行手册

## 1. 部署（Docker）

```bash
git clone <repo> reshape && cd reshape
cp .env.example .env
cd server && node scripts/hash-password.ts '你的密码'   # 输出一行 $argon2id$...
# 填进 .env，必须用单引号包住（哈希里的 $ 会被 Compose 当变量插值吃掉）：
#   RESHAPE_PASSWORD_HASH='$argon2id$v=19$m=65536,t=3,p=1$xxxx$yyyy'
cd .. && docker compose up -d --build
docker compose logs -f            # 看到 [reshape] listening 即成功
```

- 数据在命名卷 `reshape-data` 的 `/data/reshape.db`，容器重建不丢
- 首次启动会自动建表并写入动作库/课程种子
- 健康检查：`GET /api/health`

### 内网 vs 公网

| 场景 | 做法 |
|---|---|
| 只有 Tailscale 内网 | 默认只绑 `127.0.0.1:3000`，用 `tailscale serve --bg 3000` 暴露成 https；临时可 `BIND=0.0.0.0 docker compose up -d` + `RESHAPE_INSECURE_COOKIE=1`（不安全，仅调试） |
| 公网 | 必须走 HTTPS 反代（Caddy/Nginx），`RESHAPE_INSECURE_COOKIE=0`，只暴露 443 |

`tailscale serve --bg 3000` 会给出 `https://<machine>.<tailnet>.ts.net` 证书，cookie 的 `Secure` 能正常工作。

反代只需转发，注意保留 `Host` 头（CSRF 校验用 Origin 与 Host 比对），并设置 `RESHAPE_TRUST_PROXY=1` 让登录限速按真实客户端 IP 计数（此时取 `X-Real-IP` 或 `X-Forwarded-For` 的**最右一跳**，避免客户端伪造）：

**反代不要给页面再注入 `Content-Security-Policy` 响应头。** 页面的 CSP 由构建产物里的 `<meta http-equiv>` 提供（含内联启动脚本的 sha256），再叠加一个没有该 hash 的响应头会让脚本被拦、页面白屏。API 的 CSP 由后端自己下发。

```
example.com {
  reverse_proxy 127.0.0.1:3000
}
```

## 2. 日常运维

```bash
docker compose restart reshape          # 重启
docker compose exec reshape node scripts/backup.ts   # 备份到容器内 ./backups
docker compose cp reshape:/app/backups ./backups     # 取出来
```

建议宿主机 cron 每天跑一次备份并把文件复制到宿主机：

```bash
0 4 * * * cd /srv/reshape && docker compose exec -T reshape node scripts/backup.ts && docker compose cp reshape:/app/backups/. /srv/backups/
```

备份文件名形如 `reshape-2026-11-25T04-34-11.db`（UTC 时间戳）。

恢复（用 compose 自带的 cp，卷名不用猜）：

```bash
docker compose stop reshape
docker compose cp ./backups/reshape-2026-11-25T04-34-11.db reshape:/data/restore.db
# 覆盖并修权限、清掉旧的 WAL/SHM，否则可能读到旧数据或写不进去
docker compose run --rm --entrypoint sh reshape -c \
  'mv /data/restore.db /data/reshape.db && rm -f /data/reshape.db-wal /data/reshape.db-shm'
docker compose up -d
```

> 容器内以 `node` 用户运行，恢复出来的文件属主必须是 `node`，否则启动后写入报只读。
> `docker compose cp` 会保留源文件属主，若从宿主机 root 拷入，先 `chown 1000:1000`。

## 3. 改密码

```bash
cd server && node scripts/hash-password.ts '新密码'
# 更新 .env 的 RESHAPE_PASSWORD_HASH
docker compose up -d            # 重建容器即可；已有会话不失效，需要的话清空 session 表
```

强制所有会话下线：

```bash
docker compose exec reshape node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/data/reshape.db');d.exec('DELETE FROM session');console.log('done')"
```

## 4. 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| 登录返回 503 `NOT_CONFIGURED` | `.env` 里 `RESHAPE_PASSWORD_HASH` 为空 |
| 登录成功但立刻掉线 | 用 http 访问时 cookie 带 `Secure` 被浏览器丢弃 → 内网调试设 `RESHAPE_INSECURE_COOKIE=1`，或改用 HTTPS |
| 写接口 403 `CSRF` | 反代没保留 `Host`，或域名/协议和访问地址不一致（HTTPS 反代要带 `X-Forwarded-Proto: https`） |
| 「今天」日期不对 | 检查 `TZ_APP` |
| 写入报 SQLITE_BUSY | 单连接进程内不会发生；若外挂 sqlite3 CLI 长事务，先退出 |
| 前端白屏、控制台报 CSP | 前端需用 `VITE_API_MODE=real` 重新构建（构建产物带 hash CSP meta）；另外检查反代有没有额外注入 CSP 响应头 |
| 登录一直「密码错误」 | `.env` 里的哈希没加单引号，`$` 被 Compose 插值破坏；`docker compose exec reshape printenv RESHAPE_PASSWORD_HASH` 看实际值 |
| 大文件导入返回 413 | 单请求体上限 1MB；`client_max_body_size` 也要 >= 1MB |

## 5. 从 mock 切到真实后端

- 生产：镜像构建时固定 `VITE_API_MODE=real`，无需改动
- 本地：`cd web && VITE_API_MODE=real pnpm dev`（走 Vite 代理到 3000）
- 想回到 mock：不设该变量即可（默认 mock，数据在 localStorage）
