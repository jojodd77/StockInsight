# 股察 StockInsight

可运行的前后端分离股票研究 Demo。React + TypeScript + Vite 前端，FastAPI 后端，SQLite 保存报告与模拟回测。

> 默认使用明确标识的 Mock 报价、日线和情报；用户新增的「实时 A 股」模式可尝试读取公开行情接口，失败时可能回退 Mock，实际来源以接口 meta 为准。规则评分、研究报告与模拟回测不等于预测模型或实盘收益。没有真实新闻采集、未来目标价或实盘下单。

## 启动

Windows 推荐直接双击根目录的 **启动股察.cmd**。

启动器会检测依赖和端口，启动前端及后端，并打开浏览器。第一次启动若缺依赖，需要联网安装；已有本项目服务时直接复用，不会结束其他程序。日志在 frontend/run.log 与 backend/run.log。

- 前端：http://127.0.0.1:5173
- 后端：http://127.0.0.1:8000
- API 文档：http://127.0.0.1:8000/docs
- 健康检查：http://127.0.0.1:8000/api/health

当前本地已安装 Node.js 22、Python 3.11 和项目依赖。若换机器，需要 Node.js 22 LTS 与 Python 3.11+。

手动启动（在项目根目录）

```powershell
# 首次安装
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m ensurepip --upgrade
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm --prefix frontend ci

# 分别在两个终端运行
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
npm --prefix frontend run dev -- --host 127.0.0.1
```

使用手动终端启动时 Ctrl+C 停止服务。启动器后台启动的服务可在系统进程管理中停止；重复双击会复用已启动服务。

## 已实现的页面与操作

- **预测总览**：代码查询、股票报价、规则计算结果、分项摘要、风险说明和研究记录入口。
- **预测依据**：后端融合文本、价格与量能特征，展示分项贡献；生成、保存、导出报告。
- **行情详情**：近 1 月、3 月、1 年和日期区间；价格曲线 / K 线；MA5、MA20、布林带开关；缩放、历史浏览、悬浮读数与导出。均线和布林带由后端计算。
- **市场情报**：股票对应模拟摘要；关键词、类型与情绪筛选；原始 / 清洗文本对照；JSON 导出。不会提供假的真实原文链接。
- **历史验证**：可编辑资金、仓位、止盈止损、双边费率、滑点和日期；后端逐日计算净值、交易、现金、持仓、回撤与基准；保存并重新查看回测。
- **通用操作**：代码 / 名称 / 行业匹配；最近查询；自选添加 / 删除；浅色银灰与深色石墨主题；显示名称；动效偏好；通知、健康检查、本地反馈导出和历史记录。
- **恢复与无障碍**：输入校验、无结果、后端断连、超时及重试；快速切换不会用旧请求覆盖新股票；弹窗 Escape、焦点约束；手机菜单和减少动效。

演示股票：600519 贵州茅台、000001 平安银行、300750 宁德时代、600036 招商银行、000858 五粮液、002594 比亚迪、601318 中国平安、688981 中芯国际。

## 数据与计算口径

- 固定模拟快照截至 **2026-11-24 15:00（UTC+8）**。刷新是重新读取，不会伪装成最新行情。
- 日线使用确定性随机种子生成；工作日序列不等于真实交易所日历；不模拟复权、分红或真实成交。
- MA5 / MA20 使用截至当日收盘的简单均值；布林带周期 20，总体标准差倍数 2；RSI14 使用近 14 日简单涨跌比，**不是 Wilder 平滑 RSI**。不足样本返回空值。
- 规则评分使用 40% 文本、40% 价格、20% 量能。文本情绪来自模拟模板；价格与量能由后端计算，截断至 -1～1。分项数值保留 4 位，界面常显示 2 位。
- 回测独立采用均线策略，不将当前文本分数用于过去：MA5 高于 MA20 且收盘高于 MA20 时尝试开仓；MA5 低于 MA20、止损或止盈时退出。收盘生成信号，下一模拟日开盘执行。
- 做多、无杠杆，100 股为一手。若目标仓位买不起一手，会明确显示原因。贵州茅台默认 10 万元、80% 仓位可能无法买入；可用 100 万元查看有成交的样例，或选择平安银行。
- 双边费用和滑点可配置，不单列印花税、最低手续费或真实撮合限制。期末持仓计入市值，不强制平仓；胜率只统计完整平仓交易，无交易显示“暂无”。
- 基准为同一区间与目标仓位的买入持有，计入买入费用 / 滑点。

## API

返回结构为 data、meta（来源 / 更新时间 / Mock 标识）、request_id 和 error。

| 方法 | 路径 | 功能 |
|---|---|---|
| GET | /api/health | 健康检查 |
| GET | /api/stocks/search?q= | 代码、名称、行业匹配 |
| GET | /api/stocks/{code} | 报价与最新模拟 OHLC |
| GET | /api/stocks/{code}/quotes | 日线和指标；period=1m/3m/1y，可传 start/end |
| GET | /api/stocks/{code}/news | 模拟情报与清洗内容 |
| GET | /api/stocks/{code}/analysis | 规则报告预览 |
| POST | /api/stocks/{code}/analysis | 计算并持久化报告 |
| POST | /api/stocks/{code}/refresh | 重读固定快照 |
| POST | /api/backtests | 运行并持久化模拟回测 |
| GET | /api/backtests/{id} | 查询已保存结果 |
| GET | /api/records?code= | 最近 40 条记录，可按股票筛选 |

运行任务使用同步小规模计算，不提供虚假的后台进度。后续扩展真实数据与大型回测时需加入任务队列。

## 配置与部署

开发时前端通过 Vite /api 代理请求后端，因此无需额外配置。

- frontend/.env.example：VITE_API_BASE_URL 指定独立后端域名，API_PROXY_TARGET 用于开发代理。
- backend/.env.example：ALLOWED_ORIGINS 配置允许的前端来源；backend/.env 按文件位置读取，不依赖启动目录。云端配置说明见下节。
- 后端数据默认保存在 backend/data/research.sqlite3；STOCKINSIGHT_DB 可设为其他绝对路径。
- 自选、最近查询、主题和名称保存在当前浏览器 localStorage；不涉及云端账户。

生产构建：`npm --prefix frontend run build`，输出 frontend/dist。本地 `vite preview` 也已配置 /api 代理。独立静态托管使用 VITE_API_BASE_URL 连接实际后端，并设置后端允许来源。校园服务器当前部署情况见下节；Vercel / Render 仍仅为预配置，尚未创建代码仓库。

### 方案一：Vercel 前端 + Render 后端（公开课程展示）

已经准备 frontend/vercel.json 与根目录 render.yaml。登录、仓库创建、推送、服务创建和公网域名填写均待用户明确授权后执行；当前没有真实仓库链接或在线访问链接。

1. 在 GitHub 创建代码仓库并上传源码。忽略 node_modules、虚拟环境、构建产物、日志、截图、数据库与私密环境文件，保留 .env.example。当前目录尚未初始化 Git，也没有远程仓库。
2. Vercel 导入该仓库，Root Directory 选 **frontend**。构建配置由 frontend/vercel.json 指定：Vite、npm ci、npm run build:cloud、dist。选择免费个人方案（账户资格和配额在实际部署时核实），暂不提交构建。
3. Render 新建 Blueprint，选择同一仓库和根目录 **render.yaml**。它只创建一个 **free** Python Web Service，不创建付费磁盘或数据库。`ALLOWED_ORIGINS` 输入实际 Vercel 前端来源，不包含路径或末尾斜杠。也可手动新建 Web Service，Root Directory 选 backend，Build Command 为 `pip install -r requirements.txt`，Start Command 为 `python -m uvicorn app.main:app --host 0.0.0.0 --port $PORT`，Health Check 为 `/api/health`。
4. Render 获得实际 HTTPS 地址后，在 Vercel 配置 `VITE_API_BASE_URL` 为该来源：只填 `https://实际后端域名`，不加 `/api`。然后部署前端。云端构建若没有该值，或误填本地地址 / HTTP / 带路径地址，会明确失败，避免上线后全部接口 404。
5. 前端首次得到正式访问地址后，确认 Render 的 ALLOWED_ORIGINS 与之完全匹配，必要时更新并重启后端。预览域名需要分别加入允许来源，默认不开放所有 vercel.app 域名。
6. 实际上线后从浏览器验收查询、报告、回测和跨域，再交付两个真实链接：**代码仓库 + 前端在线应用**。目前不能将本地 127.0.0.1 地址当成公网链接。

Render Blueprint 已关闭服务的自动部署触发（autoDeployTrigger: off）；Blueprint Auto Sync 与 Vercel 自动部署应在实际连接账号时分别确认，避免后续推送触发意外发布。

免费档限制：Render 无流量 15 分钟后休眠，重新唤醒通常约一分钟；前端远程请求默认等待 90 秒，并提供显式重试，不自动重发有副作用的 POST。Render 免费实例文件系统是临时的，SQLite 报告 / 回测可能在休眠、重启、部署后清空。重要结果请导出；本方案不声称云端永久保存。公开 Demo 无登录和用户隔离，所有访客可能看到相同后端研究记录，请勿录入私密信息。正式使用需另行接入持久数据库和账号隔离。

参考：[Vercel Vite 部署](https://vercel.com/docs/frameworks/frontend/vite)、[Vercel 配置](https://vercel.com/docs/project-configuration/vercel-json)、[Render Blueprint](https://render.com/docs/blueprint-spec)、[Render 免费档](https://render.com/docs/free)。

### 方案二：老师提供的校园服务器（已上线）

2026-12-01 已上传并部署用户最新修改的代码。当前实测访问地址：**http://10.122.244.107:21772/**。旧 IP 的 21772 网页请求及备用主机名的网页请求在本次检查中超时，请优先使用新 IP。该地址属于校园内网，本次仅确认当前电脑网络可访问，不保证校外可达。

- 运行目录为登录账号主目录下的 `StockInsight`；源码和生产前端均已上传，未上传本地数据库、密钥、私密环境文件或日志。
- Docker 无账号权限，采用 Python 用户目录依赖（`runtime/deps`）与用户级 systemd；没有使用 sudo、安装全局包或修改防火墙。
- `deploy/campus_app.py` 将前端生产资源与 FastAPI API 挂在同一端口；源码仍保持前后端分离，前端通过同来源 `/api` 通信。
- 正式服务 `stockinsight.service` 监听分配的 21772，设置失败自动重启，允许来源限定为三个课程服务器地址，数据库存放在 `runtime/data/research.sqlite3`。
- 已在服务器验证首页及 health、search、stock、quotes、screener、portfolio 返回 200；已从在线浏览器输入 000001，观察到平安银行报价和图表更新，相关接口成功，控制台无警告或错误。
- **账号 `Linger=no`**：用户服务已 enabled，但不能保证退出最后一个 SSH 会话或服务器重启后无人登录时继续运行。请暂保留 WinSCP 连接，并向老师申请对该账号开启 linger 或使用学校统一进程托管；没有擅自修改此权限。
- 无登录和用户隔离，研究记录与模拟持仓可能为访客共享。不要输入真实资产或个人信息。
- 代码仓库尚未创建，因此目前只有在线应用链接，课程要求的仓库链接仍待补齐。

账号内运维命令（无需 sudo）：

```bash
systemctl --user status stockinsight.service
systemctl --user restart stockinsight.service
journalctl --user -u stockinsight.service -n 50 --no-pager
```

复现配置保留在 `deploy/stockinsight.service`、`deploy/run-campus.sh` 与 `deploy/install-campus.sh`。安装脚本只把依赖写入项目自己的 runtime 目录；启动脚本必须设置老师分配的 WEB_PORT，默认只监听 loopback。容器模板仍保留，但未实测容器构建和启动。

## 测试

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
.\.venv\Scripts\python.exe -m unittest discover -s backend -p "test_*.py" -v
# 先运行后端；前端测试配置可复用已启动的前端或自动启动 Vite
npm --prefix frontend run test:e2e
npm --prefix frontend run build
```

若 Playwright 浏览器不存在，在 frontend 目录运行 `npx playwright install chromium`。

当前验证覆盖：9 组浏览器端到端测试，5 组后端测试；云构建缺少后端地址时拒绝构建、填写 HTTPS 来源后可构建；生产精确来源 CORS 与临时存储提示；代码与名称查询、未知输入、错误恢复、迟到请求、图表、文本、保存导出、参数回测、自选主题、键盘、320 / 375 / 768 / 1440 宽度；独立核算 MA / 布林、现金账本、最大回撤、前缀历史一致性、持久化和 CORS。

原始 dev_requi.html 仍保留，它是五阶段规划，不代表全部真实数据接入阶段已完成。
