# 腾讯云 CVM 灰度部署手册

本手册把“中京智价”部署为腾讯云 CVM 上的单机 Next.js 服务。新系统先使用
独立 beta 子域名，原静态站保持不变；验收完成后再切换主域名。

## 最快操作地图

先记住两个端口：

- `3000`：现有静态站，整个灰度阶段继续保留，本文脚本不会停止或覆盖它；
- `3001`：新系统，只监听 `127.0.0.1`，通过独立 beta 域名访问。

代码推送到 GitHub 后，先在仓库页面点 `Actions`，确认最新一条 `CI` 是绿色对勾。
然后只在腾讯云网页终端依次执行：

```bash
cd /srv/zhongjing-quote
git checkout <已验收的commit或tag>
bash deploy/tencent/deploy.sh
bash deploy/tencent/health-check.sh http://127.0.0.1:3001
```

灰度验收通过后才切主域名。任何升级前先备份：

```bash
sudo bash deploy/tencent/backup.sh
```

如果新版本异常，先查看可回滚版本，再指定一个版本回滚：

```bash
sudo ls -1 /opt/zhongjing/releases
sudo bash deploy/tencent/rollback.sh <release-id>
```

回滚脚本会先备份数据；如果指定版本启动失败，会自动恢复原应用版本。应用版本
回滚不会删除 `/var/lib/zhongjing`，也不会动现有 3000 静态站。

## 1. 部署边界

- 适用系统：Ubuntu/Debian、systemd、Nginx。
- Node.js 必须 `>= 22.13.0`，建议服务器固定 Node 24.x。
- 当前数据库为本机 SQLite，上传文件也在本机磁盘，因此只能运行一个应用进程。
- 不要启用 PM2 cluster、多个 systemd 实例或多台 CVM 负载均衡。
- 当前实际文件上传仅支持 `UPLOAD_STORAGE_PROVIDER=local`。
- 动态站不能用原来的 `dist-cvm` 代替；正式产物必须在 Linux 服务器现场构建。
- 应用端口 3001 只监听 `127.0.0.1`，腾讯云安全组不要开放 3001。

目录规划：

```text
/srv/zhongjing-quote/                  # 发布源码
/opt/zhongjing/releases/<版本>/        # 不可变 standalone 版本
/opt/zhongjing/current -> releases/... # 当前版本符号链接
/var/lib/zhongjing/db/                 # SQLite 持久数据
/var/lib/zhongjing/uploads/            # 上传文件持久数据
/etc/zhongjing/quote-agent.env         # 生产环境变量
```

## 2. 发布前准备

### 2.1 保存现有静态站信息

先确认原网站配置，不要停用或修改它：

```bash
sudo nginx -t
sudo nginx -T > "$HOME/nginx-before-zhongjing-$(date +%F-%H%M%S).txt" 2>&1
sudo ss -lntp
```

记录原静态站的：

- 主域名；
- Nginx 配置文件路径；
- 网站根目录；
- HTTPS 证书和私钥路径。

### 2.2 准备 beta 域名

在腾讯云 DNSPod 新增 A 记录，例如：

```text
quote-beta.你的域名 -> 腾讯云 CVM 公网 IP
```

为 beta 域名签发 HTTPS 证书。可以使用腾讯云 SSL 证书或现有证书管理方式。
最终把证书放到服务器，并记下实际路径。

不要使用 `主域名/beta` 做灰度。当前 Next.js 没有配置 `basePath`，使用子路径会
导致 `/_next` 静态资源和客户端路由异常。

### 2.3 安装基础软件

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git sqlite3 openssl
if ! sudo test -x /usr/sbin/nginx; then
  sudo apt-get install -y nginx
fi
sudo nginx -t
node --version
npm --version
```

这台 CVM 已经运行旧静态站时，不要无条件升级或重装 Nginx。上面的判断只在
服务器尚未安装 Nginx 时安装；`sudo nginx -t` 必须继续通过。

如果 Node.js 低于 22.13，可从可信的软件源安装 Node 24。以下方式先下载脚本，
允许检查后再执行：

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh
less /tmp/nodesource_setup.sh
sudo -E bash /tmp/nodesource_setup.sh
sudo apt-get install -y nodejs
node --version
```

Node 应安装到 `/usr/bin/node`，systemd 不要依赖交互式 shell 中的 nvm。

### 2.4 上传发布源码

推荐从企业 Git 仓库拉取一个已经验收的 commit/tag：

```bash
sudo install -d -o "$USER" -g "$USER" -m 0750 /srv/zhongjing-quote
git clone <你的企业Git仓库地址> /srv/zhongjing-quote
cd /srv/zhongjing-quote
git checkout <已验收的commit或tag>
git status --short
```

如果使用压缩包上传，必须排除 Windows 生成的 `node_modules`、`.next`、`data` 和
真实 `.env`。服务器端仍要重新执行 `npm ci` 和 `npm run build`。

### 2.5 确认 GitHub 自动检查通过

仓库已经配置 GitHub Actions。每次推送和 Pull Request 都会在 Node.js 22 环境
执行 `npm ci`、测试、类型检查、lint 和生产构建。

在 GitHub 仓库页面：

1. 点击顶部 `Actions`；
2. 点击左侧 `CI`；
3. 打开最上方、与准备部署的 commit 对应的一条记录；
4. 看到 `verify` 右侧绿色对勾后，再把同一个 commit 部署到腾讯云。

红色叉号表示检查没有通过，不要部署该 commit。GitHub CI 通过只证明代码检查
通过，仍然需要第 7 节的真实角色灰度验收。

## 3. 配置生产环境

创建环境目录并复制示例：

```bash
cd /srv/zhongjing-quote
sudo install -d -o root -g root -m 0750 /etc/zhongjing
sudo cp deploy/tencent/quote-agent.env.example /etc/zhongjing/quote-agent.env
sudo chmod 0600 /etc/zhongjing/quote-agent.env
openssl rand -hex 32
openssl rand -hex 32
sudo nano /etc/zhongjing/quote-agent.env
```

两次输出分别填写 `BOOTSTRAP_TOKEN` 和 `RATE_LIMIT_HASH_SECRET`，不得共用。
不得把真实令牌或密钥写回仓库或聊天。

必须保留以下绝对路径：

```dotenv
DATABASE_PATH=/var/lib/zhongjing/db/quote-agent.sqlite
UPLOAD_ROOT=/var/lib/zhongjing/uploads
UPLOAD_STORAGE_PROVIDER=local
```

HTTPS 部署必须设置：

```dotenv
SESSION_COOKIE_SECURE=true
```

登录保护和上传配额建议先保留示例默认值：

```dotenv
LOGIN_MAX_FAILURES=5
LOGIN_WINDOW_MINUTES=15
LOGIN_BLOCK_MINUTES=15
UPLOAD_DAILY_FILE_LIMIT=50
UPLOAD_USER_CAPACITY_BYTES=536870912
UPLOAD_GLOBAL_CAPACITY_BYTES=10737418240
```

登录失败计数持久化在 SQLite，达到阈值后返回 429 和 `Retry-After`。上传容量统计
包含已标记 `deleted` 的历史记录，防止通过反复删除绕过配额。未被知识库、模板或
报价引用的本地文件删除时会同步移除物理文件；已被引用的文件删除请求返回 409。
如需重置历史配额，必须由管理员在完成备份和审计后执行数据清理。

### 3.1 需要 AI 草拟时配置 DeepSeek

AI 接口不是确定性计价和审批闭环的前置条件；未配置时，手工报价、服务端计价、
审批和正式文件仍可使用。需要启用 AI 草拟时，在腾讯云网页终端执行：

```bash
sudo nano /etc/zhongjing/quote-agent.env
```

填写：

```dotenv
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=粘贴刚刚创建的完整Key
DEEPSEEK_MODEL=deepseek-v4-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com
```

注意：

- `DEEPSEEK_API_KEY` 只允许保存在 `/etc/zhongjing/quote-agent.env`，不要提交到 Git，
  不要粘贴到聊天、工单或截图；
- `AI_PROVIDER` 固定填写 `deepseek`，模型使用 `deepseek-v4-flash`；
- `DEEPSEEK_BASE_URL` 固定填写 DeepSeek 官方地址 `https://api.deepseek.com`；
- 环境文件继续保持 `root:root`、权限 `0600`。

在 nano 中按 `Ctrl+O`、回车保存，再按 `Ctrl+X` 退出。然后执行：

```bash
sudo chmod 0600 /etc/zhongjing/quote-agent.env
sudo systemctl restart zhongjing-quote
bash deploy/tencent/health-check.sh http://127.0.0.1:3001
```

然后登录系统，点击左下角 `进入管理后台`，再点击左侧 `系统设置`。页面顶部应显示
`AI 已连接`，并显示服务商 `DeepSeek`；如果显示 `AI 未配置`，优先检查 Key、模型 ID 和服务日志，不要在前端
页面填写或暴露密钥。

## 4. 构建并发布应用

部署脚本会依次完成：

1. 检查环境变量、Node 版本和 Git 工作区；
2. 在 Linux 现场执行 `npm ci`、测试、lint 和 Next build；
3. 组装 `.next/standalone`，额外复制 `.next/static` 与 `public`；
4. 创建独立 SQLite/上传持久目录；
5. 安装 systemd unit；
6. 原子切换 `/opt/zhongjing/current`；
7. 健康检查失败时自动切回上一应用版本。

执行：

```bash
cd /srv/zhongjing-quote
bash deploy/tencent/deploy.sh
sudo systemctl status zhongjing-quote --no-pager
bash deploy/tencent/health-check.sh http://127.0.0.1:3001
```

正常响应会包含：

```json
{"ok":true,"data":{"status":"healthy","database":"sqlite","initialized":false}}
```

如果失败：

```bash
sudo journalctl -u zhongjing-quote -n 100 --no-pager
```

`health-check.sh` 同时检查 `/api/health` 和未登录的登录页/首页入口。退出码含义：

| 退出码 | 含义 |
| --- | --- |
| `0` | 全部通过 |
| `10` | 参数或服务器依赖错误 |
| `20` | `/api/health` 无法访问或 HTTP 状态错误 |
| `21` | 健康接口内容不是 `healthy/sqlite` |
| `30` | 登录页/首页入口无法访问或 HTTP 状态错误 |
| `31` | 页面缺少“中京智价”标识 |

脚本默认拒绝部署脏 Git 工作区。应先提交发布版本，不建议使用
`ALLOW_DIRTY=1` 绕过。

## 5. 启用 beta Nginx

复制配置：

```bash
cd /srv/zhongjing-quote
sudo cp deploy/tencent/nginx-beta.conf /etc/nginx/conf.d/zhongjing-quote-beta.conf
sudo nano /etc/nginx/conf.d/zhongjing-quote-beta.conf
```

必须替换：

- 两处 `quote-beta.example.com`；
- `ssl_certificate`；
- `ssl_certificate_key`。

然后检查并平滑加载：

```bash
sudo nginx -t
sudo systemctl reload nginx
curl -fsS https://quote-beta.你的域名/api/health
```

Nginx 配置会传递 `Host`、`X-Forwarded-Host` 和 `X-Forwarded-Proto`。这些请求头
是生产环境同源校验所必需的，不要删除。
配置同时对登录和实际文件上传接口做 IP 级限流；应用层仍会继续执行持久化的
账号哈希与 IP 哈希联合限流及容量配额。

腾讯云安全组建议：

- 22：只允许企业固定出口 IP；
- 80、443：允许访问；
- 3001：不开放。

## 6. 初始化首位管理员

推荐直接打开：

```text
https://quote-beta.你的域名
```

在首次初始化界面填写令牌、管理员企业邮箱、姓名和强密码。

也可以使用 curl。生产环境必须带与访问域名完全一致的 `Origin`：

```bash
curl -i -X POST 'https://quote-beta.你的域名/api/auth/bootstrap' \
  -H 'Origin: https://quote-beta.你的域名' \
  -H 'Content-Type: application/json' \
  -H 'X-Bootstrap-Token: 请粘贴一次性令牌' \
  --data '{"email":"管理员企业邮箱","displayName":"管理员姓名","password":"至少12位且包含字母和数字的强密码"}'
```

初始化成功后立即删除 `BOOTSTRAP_TOKEN` 整行：

```bash
sudo nano /etc/zhongjing/quote-agent.env
sudo systemctl restart zhongjing-quote
curl -fsS https://quote-beta.你的域名/api/health
```

此时健康检查中的 `initialized` 应为 `true`。

## 7. 灰度验收

至少使用真实业务角色完成以下检查：

1. 管理员、业务、技术审核、商务审批账号均可按权限登录；
2. 上传 PDF/Word/Excel 后可再次下载，且重启服务后仍存在；
3. 创建报价、保存版本、技术审核、商务审批和正式导出闭环可用；
4. 未审批报价不能导出正式文件；
5. 浏览器刷新、退出登录、再次登录正常；
6. `sudo systemctl restart zhongjing-quote` 后数据库和文件不丢失；
7. 手机和办公电脑通过 HTTPS 访问正常；
8. `journalctl`、Nginx error log 没有持续 5xx。

至少正式出具一份验收报价后，再在服务器核验 DOCX 与数据库记录一致：

```bash
sudo find /var/lib/zhongjing/uploads/generated -type f -name '*.docx' -print
sudo unzip -t /var/lib/zhongjing/uploads/generated/请替换为实际文件.docx
sudo sha256sum /var/lib/zhongjing/uploads/generated/请替换为实际文件.docx
sudo sqlite3 /var/lib/zhongjing/db/quote-agent.sqlite \
  "SELECT object_key,sha256,size_bytes FROM generated_documents ORDER BY generated_at DESC LIMIT 1;"
```

`unzip -t` 必须显示无错误，`sha256sum` 必须与数据库最新记录一致。正式 DOCX
默认位于 `uploads/generated/YYYY/MM/`，原始附件和企业模板位于
`uploads/uploads/YYYY/MM/`。

通过构建和接口测试不等于真实业务验收。完成上述灰度检查后，才能切主域名。

## 8. 切换主域名并保留旧站

推荐先把旧静态站迁到 `legacy.你的域名`，验证它仍可访问，再切主域名。

由于每台服务器现有 Nginx 文件名和证书路径不同，部署脚本不会自动修改主站。
切换时遵循：

1. 备份原主站 Nginx 配置文件；
2. 为旧静态站配置 `legacy` 域名；
3. 复制 beta 配置作为新的主域名配置，并替换域名和证书；
4. 确认不会出现两个相同 `server_name`；
5. 执行 `sudo nginx -t`；
6. 只在检查通过后执行 `sudo systemctl reload nginx`。

应用仍使用 `127.0.0.1:3001`，不需要重新构建。

回滚主域名时只恢复原静态站 Nginx 配置：

```bash
sudo nginx -t
sudo systemctl reload nginx
```

不要删除 `/var/lib/zhongjing`。Nginx 回滚不会回滚或丢失新系统数据。

## 9. 备份、升级与应用回滚

### 9.1 手工备份

SQLite 使用 WAL 模式，不能在持续写入时只复制主 `.sqlite` 文件。使用仓库内的
备份脚本：

```bash
cd /srv/zhongjing-quote
sudo bash deploy/tencent/backup.sh
sudo ls -lh /var/backups/zhongjing
```

脚本默认会短暂停止新系统服务，分别备份并校验：

- `quote-agent.sqlite`；
- 原始上传文件 `uploads.tar.gz`；
- 正式出具文件 `generated-documents.tar.gz`；
- 包含来源与 SHA-256 的 `MANIFEST.txt`。

每个备份目录使用 UTC 时间戳，例如 `20260731T020000Z`。默认保留 14 天，可在
单次执行时调整：

```bash
sudo BACKUP_RETENTION_DAYS=30 bash deploy/tencent/backup.sh
```

备份只会暂停 `zhongjing-quote`（3001），不会停止现有 3000 静态站。除了本机
备份，至少还要把备份目录同步到一台异机或腾讯云 COS，并定期演练恢复。

### 9.2 每天自动备份

在腾讯云终端执行 `sudo crontab -e`，在编辑器最后新增一行：

```cron
15 2 * * * cd /srv/zhongjing-quote && BACKUP_RETENTION_DAYS=14 bash deploy/tencent/backup.sh >> /var/log/zhongjing-backup.log 2>&1
```

保存后执行：

```bash
sudo crontab -l
sudo tail -n 50 /var/log/zhongjing-backup.log
```

### 9.3 升级

升级前：

```bash
cd /srv/zhongjing-quote
sudo bash deploy/tencent/backup.sh
git fetch --all --tags
git checkout <新的已验收commit或tag>
git status --short
bash deploy/tencent/deploy.sh
```

脚本不会自动删除旧 release，便于应用版本回退。数据库迁移属于持久状态，未来
新增迁移前仍需先备份数据库与上传文件。

### 9.4 回滚到指定 release

先列出已有版本：

```bash
sudo ls -1 /opt/zhongjing/releases
```

复制目标目录名作为 `release-id`，例如：

```bash
cd /srv/zhongjing-quote
sudo bash deploy/tencent/rollback.sh 20260731020000-a1b2c3d4e5f6
```

回滚脚本只接受发布目录中的安全版本名，并确认目标包含 `server.js`。执行顺序是：

1. 停止新系统 3001 服务；
2. 备份 SQLite、上传文件和正式出具文件；
3. 原子切换 `/opt/zhongjing/current`；
4. 重启并检查接口和登录页/首页入口；
5. 指定版本检查失败时自动恢复原应用版本。

该操作回滚应用代码，不自动回退数据库迁移，也不恢复历史数据。需要恢复数据时
必须先保留当前数据，并按已演练的恢复流程处理。回滚过程中现有 3000 静态站继续
运行。

## 10. 上线结论

完成本手册后，系统达到“单台腾讯云 CVM 灰度/小规模生产”部署条件，不等于：

- 高可用；
- 多机扩容；
- 腾讯云 MySQL/COS 容灾；
- 已通过真实业务、等保或渗透测试。

需要多实例或跨机容灾时，应先把 SQLite 迁移到受管数据库，并把本地上传迁移到
COS，再增加负载均衡。
