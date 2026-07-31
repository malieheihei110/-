# 中京智价

广东中京企业内部报价系统。当前版本已经形成可实际操作的职业卫生现状评价闭环：

- 首次初始化、企业账号登录、会话与退出；
- 管理员创建业务员、技术审核人、商务审批人和管理员；
- 客户资料上传、知识发布、报价模板上传；
- 职业卫生现状评价服务端确定性计价；
- 范围确认、技术审核、商务审批、正式出具；
- 真正的 OOXML DOCX 报价文件、文件哈希与下载审计；
- SQLite 持久化、角色权限、并发修订号和完整审计日志。

职业卫生现状评价当前规则版本为 `OH-CURRENT-1.0`。专家评审为“需要”或“待确认”时含税报价为 `¥95,000`；明确无需专家评审时为 `¥89,000`。金额只能由服务端规则计算，客户端不能传入或修改正式价格。

## 当前边界

这是已经可用的规则报价系统，但 OpenAI API 尚未接入，因此暂不宣称已经具备“AI 自动阅读资料、自动追问、自动引用知识”的能力。知识库与模板已真实持久化；接入 API 后再增加资料抽取和对话式报价，AI 只负责理解与起草，最终金额仍由规则引擎决定。

`legacy:build-static` 只用于保留旧静态展示站，产物没有后端、登录或数据库，禁止作为正式系统部署。

## 本地运行

需要 Node.js `>=22.13.0`，推荐 Node.js 24。

```bash
npm ci
npm run dev
```

至少配置：

```dotenv
DATABASE_PATH=C:\absolute\path\quote-agent.sqlite
UPLOAD_ROOT=C:\absolute\path\uploads
BOOTSTRAP_TOKEN=至少32字符的一次性随机令牌
SESSION_COOKIE_SECURE=false
COMPANY_NAME=广东中京检测认证有限公司
```

`DATABASE_PATH` 和 `UPLOAD_ROOT` 必须是绝对路径。生产 HTTPS 环境使用 `SESSION_COOKIE_SECURE=true`。

## 验证

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

上线验收见 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)，腾讯云灰度部署见 [DEPLOY-TENCENT.md](DEPLOY-TENCENT.md)。

## 企业 DOCX 模板

管理员上传“报价方案”DOCX 后，新建报价会锁定当时的模板版本和文件。模板至少需要这些占位符：

```text
{quoteNo}
{customerName}
{totalAmount}
{#lineItems}
{no} {itemName} {note} {amount}
{/lineItems}
```

没有上传企业 DOCX 模板时，系统使用内置的职业卫生报价模板。模板更新不会改变已经创建和审批的报价快照。

## 数据与安全

- 数据库迁移的唯一来源是 `db/migrations.ts`。
- API 密钥和初始化令牌只能放在服务器环境变量。
- 初始化完成后应删除 `BOOTSTRAP_TOKEN` 并重启服务。
- SQLite 与上传目录必须放在 release 目录之外，并同时备份。
- 当前单机版只运行一个 Node 进程；不要启用多进程集群或多机共享本地 SQLite。
