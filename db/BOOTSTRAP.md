# 数据库与首位管理员初始化

后端默认使用 SQLite，数据库文件由 `DATABASE_PATH` 指定。腾讯云 systemd
部署请以根目录的 `DEPLOY-TENCENT.md` 为准，并设置：

```dotenv
DATABASE_PATH=/var/lib/zhongjing/db/quote-agent.sqlite
UPLOAD_ROOT=/var/lib/zhongjing/uploads
BOOTSTRAP_TOKEN=请生成至少32字符的一次性随机令牌
SESSION_TTL_HOURS=8
SESSION_COOKIE_SECURE=true
UPLOAD_STORAGE_PROVIDER=local
MAX_UPLOAD_BYTES=26214400
```

系统不会内置管理员邮箱或密码。首次启动后，在数据库仍然没有任何用户时，
使用一次性令牌调用：

```bash
curl -X POST https://你的域名/api/auth/bootstrap \
  -H "Origin: https://你的域名" \
  -H "Content-Type: application/json" \
  -H "X-Bootstrap-Token: 你配置的一次性令牌" \
  -d '{
    "email": "管理员企业邮箱",
    "displayName": "管理员姓名",
    "password": "至少12位且同时包含字母和数字的临时密码"
  }'
```

初始化成功后：

1. 立即从服务器环境变量中删除 `BOOTSTRAP_TOKEN` 并重启服务。
2. 使用管理员后台创建业务员、技术审核人和商务审批人，不共享管理员账号。

`/api/auth/bootstrap` 会在已有任何用户时返回冲突错误，因此令牌不能用于
重复创建管理员。生产环境应使用 SQLite `.backup` 在线备份数据库，并同时
备份 `/var/lib/zhongjing/uploads`；不要只复制正在写入的主文件。

未来如需迁移腾讯云 MySQL，应先冻结写入并编写经过验收的数据迁移程序；
不要直接修改当前 SQLite 表结构或绕过 `db/migrations.ts`。
