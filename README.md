# 中京智价

广东中京企业内部报价系统。当前版本已经形成可实际操作的职业卫生现状评价闭环：

- 首次初始化、企业账号登录、会话与退出；
- 管理员创建业务员、技术审核人、商务审批人和管理员，审批职责分离；
- 客户资料上传、知识发布、报价模板上传；
- 对话式 AI 草稿、资料引用和待补问题整理；
- 职业卫生现状评价服务端确定性计价及项目级精确目标总价；
- 范围确认、技术审核、商务审批、正式出具；
- 正式 DOCX 零占位门禁、文件哈希与下载审计；
- SQLite 持久化、角色权限、并发修订号和完整审计日志。

职业卫生现状评价当前规则版本为 `OH-CURRENT-1.0`。专家评审为“需要”或“待确认”时，规则基准价为 `¥95,000`；明确无需专家评审时，规则基准价为 `¥89,000`。每个项目可以采用单独确认的目标总价，例如 `¥200,000`，但必须同时记录价格调整原因。服务端会校验金额、重新分配明细并保存规则基准价、项目目标价和调整原因，客户端不能直接提交任意正式报价明细。

## AI 与企业公开信息检索

对话式报价支持多轮补充、已解析上传资料和已发布知识引用。AI 只负责识别客户原话中的事实、整理草稿和提出缺失问题；AI 自己的推测不能变成“客户已确认”，正式金额仍由服务端计价。

AI 草稿需要配置模型服务：

```dotenv
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=服务器中的真实密钥
DEEPSEEK_MODEL=已开通的模型名称
DEEPSEEK_BASE_URL=https://api.deepseek.com
```

企业公开信息检索是独立的可选能力，不等同于大模型联网。支持 `bing` 或兼容 JSON 搜索服务：

```dotenv
COMPANY_SEARCH_PROVIDER=bing
COMPANY_SEARCH_API_KEY=搜索服务密钥
COMPANY_SEARCH_BASE_URL=https://搜索服务的HTTPS接口
```

未配置检索服务时，系统会明确显示不可用，不会伪造企业地址。检索结果始终标记为“未核验”，必须由经办人确认后才能用于报价；项目地址也不能默认等同于企业注册地址。

## 账号与审批职责分离

真实审批至少需要三个不同业务账号：

1. 业务员：创建报价、确认范围并提交审核；
2. 技术审核人：只处理技术审核；
3. 商务审批人：只处理商务审批。

报价创建人不能审核自己的报价，同一人不能同时完成同一报价的技术审核和商务审批，系统管理员也不能代替业务审批角色。管理员负责账号、模板和系统治理。

## 当前边界

- AI 生成的是可核对的报价草稿，不会替代人工确认、技术审核和商务审批。
- 企业检索只有配置真实搜索服务后才可用，结果不是工商权威结论。
- 在线预览使用受限的 HTML 预览页；正式交付文件仍是服务器生成并校验的 DOCX。
- 浏览器下载安全依赖有效 HTTPS。通过 `http://IP:端口` 访问时，即使文件响应头正确，浏览器仍可能提示“不安全下载”；生产环境必须使用域名、有效证书和 `SESSION_COOKIE_SECURE=true`。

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

`DATABASE_PATH` 和 `UPLOAD_ROOT` 必须是绝对路径。本地未启用 HTTPS 时使用 `SESSION_COOKIE_SECURE=false`；生产环境必须通过 HTTPS 访问并使用 `SESSION_COOKIE_SECURE=true`。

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

完整的项目化模板还可直接使用：

```text
{projectAddress} {projectProfile} {requirements}
{#scopeItems}{no} {name}{/scopeItems}
{#deliverables}{no} {name} {description} {quantity} {acceptanceCriteria}{/deliverables}
{#schedule}{no} {stage} {duration} {milestone} {responsible}{/schedule}
{#assumptions}{no} {name}{/assumptions}
{#exclusions}{no} {name}{/exclusions}
```

占位符用于模板生成，不允许残留在正式文件中。正式出具前，系统会检查模板未知变量、空字段、空循环段，以及生成文件中残留的 `{变量}`、“待确认/待补充”等未完成内容、连续 `XXX` 和下划线占位符；发现任一问题都会阻止正式出具，并要求先补齐资料或修正模板。

没有上传企业 DOCX 模板时，系统使用内置的职业卫生报价模板。模板更新不会改变已经创建和审批的报价快照。

## 数据与安全

- 数据库迁移的唯一来源是 `db/migrations.ts`。
- API 密钥和初始化令牌只能放在服务器环境变量。
- 初始化完成后应删除 `BOOTSTRAP_TOKEN` 并重启服务。
- SQLite 与上传目录必须放在 release 目录之外，并同时备份。
- 当前单机版只运行一个 Node 进程；不要启用多进程集群或多机共享本地 SQLite。
