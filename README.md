# StockInsight（股察）— 面向 A 股的多模态时序研判与因果回测系统

> 教学与学术研究用途，不构成任何投资建议。

- **GitHub 代码仓库**：https://github.com/jojodd77/StockInsight
- **校园网在线演示**：http://bupt.ibyteai.com:21772/

## 一、系统架构与五大核心模块

StockInsight 采用前后端分离架构（React 19 + TypeScript + Vite / FastAPI + SQLite），完整打通“行情与情报采集 → 量化特征计算 → 严格时空对齐与跨模态融合 → 异构群体盲投统计与可溯源决策 → Walk-Forward 样本外因果回测”端到端闭环：

1. **全栈架构底座**：Apple Liquid Glass 深/浅双主题终端，统一字体、等宽数字与 Lucide 图标体系；FastAPI 单端口托管 SPA + REST API，SQLite 持久化情报库与研究档案。
2. **多源场外情报管道（`backend/adapter.py`、`cleaner.py`、`db.py`）**：接入东方财富个股新闻、巨潮资讯公告与 Playwright 新浪财经动态页；HTML 清洗、SHA-256 幂等去重、ISO-8601 原始时区保留并换算至北京时间 `+08:00`；历史查询在 SQL 层先按 `published_at <= T_anchor` 截断再 `LIMIT`。
3. **真实 A 股行情容灾与双引擎看板（`backend/app/live_market.py`）**：构建“AkShare 优先 + 东方财富 + 腾讯财经容灾”三级适配层与 30 秒缓存，实时计算 MA5/10/20、BOLL(20,2)、RSI(14)、MACD(12,26,9)、异常放量（量比 ≥ 1.8）与主板/双创涨跌停标记；前端集成 **TradingView Lightweight Charts** + **Apache ECharts** 双图表引擎。
4. **严格时空对齐、决策级跨模态融合与 36 角色 Swarm 统计（`backend/app/fusion_engine.py`）**：
   - 硬断言排除预测锚点之后的未来新闻与午盘（< 15:00）当日未收盘日线；
   - 中文金融词典量化聚合窗口情绪 `[S_ext, I_ext, D_ext]`（无对齐新闻时置零并标示「仅依据量价」）；
   - 16 条候选走势分布 + 波动率门控融合概率 `P_fusion` / 综合情绪指数 `CSI`；
   - 在线拟合 6 维 **Ridge 岭回归 + L2 逻辑回归**（严格 `i + 5 <= t`），统一全页 5–10 日综合上涨概率；
   - **36 角色异构群体盲投（Market Swarm）**：6 类风格 × 3 档观察周期 × 2 档风险偏好局部特征掩码独立盲投，确定性输出加权净共识 $\mu_{\text{swarm}}$、归一化意见熵 $H_{\text{norm}}$、多空极化度 $\text{Polar}$ 与风控预算仓位上限 $p_{\max}$；
   - 共享只读证据库多头/空头/风控裁判三方辩论（支持外部 OpenAI 兼容 LLM API）与 ECharts Sankey 传导流图。
5. **可溯源操作信号与同源 Walk-Forward 样本外因果回测（`backend/app/strategy_backtest.py`）**：
   - 预测页输出 `BUY / SELL / HOLD`、4 维结构化理由卡片与 `q25/q05` 失效边界；
   - 独立回测页复用同一底层引擎，严格按用户选定起止区间考核样本外收益（此前数据仅作预热），每 10 个交易日滚动重训；
   - 严格 `T` 日收盘出信号 → `T+1` 日开盘整手（100 股）成交、遵守 T+1、扣除双边佣金 + 卖出印花税 + 滑点，支持固定与波动率目标动态仓位、策略/沪深 300/买入持有三曲线对照、模拟盘逐日推演、四级风险提示及确定性 SHA-256 校验指纹。

---

## 二、一键复现与运行说明

### 1. 环境依赖与版本
- **Python**：3.11+（依赖清单见 `backend/requirements.txt`）
- **Node.js**：22 LTS（依赖锁文件见 `frontend/package-lock.json`）
- **环境变量样例**：复制根目录 `.env.example` 按需配置（**严禁将真实 API Key 提交至 Git**；留空即可零依赖运行全部核心功能）

### 2. 本地安装与启动
```powershell
# 1) 安装后端依赖
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# 2) 安装前端依赖
npm --prefix frontend ci

# 3) 分别启动后端与前端
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5173
```
启动后访问：
- 前端页面：http://127.0.0.1:5173
- 后端健康检查：http://127.0.0.1:8000/api/health
- Swagger API 文档：http://127.0.0.1:8000/docs

### 3. 确定性配置与防泄露回归验证
- 所有路径模拟、滚动重训与 36 角色盲投统计均采用确定性种子/解析解，同一历史窗口与参数下可 100% 复现并生成相同的 `repro_hash` 校验指纹。
- 运行全套单元测试（覆盖时间因果、午盘防泄露、时区换算与 SQL 预截断、双边费用闭环、基准缺日断线、未训练模型诚实降级与 36 角色 Swarm 统计不变量）：
```powershell
.\.venv\Scripts\python.exe -m unittest backend.test_api -v
```

---

## 三、核心目录结构

```text
StockInsight/
├── .env.example                 # 环境变量配置样例（不含任何真实密钥）
├── README.md                    # 项目说明与复现指南
├── backend/
│   ├── adapter.py               # 多源场外情报适配器（东方财富/巨潮/新浪）
│   ├── cleaner.py               # HTML 清洗、SHA-256 去重与 +08:00 时区规范化
│   ├── db.py                    # SQLite 持久化与 SQL 层时间预截断查询
│   ├── test_api.py              # 核心接口与防泄露对抗式回归测试集
│   ├── requirements.txt         # Python 依赖版本清单
│   └── app/
│       ├── main.py              # FastAPI 路由入口与统一响应契约
│       ├── live_market.py       # 三级 A 股实时行情容灾、指标实算与诚实降级
│       ├── fusion_engine.py     # 时空对齐、CSI、在线 Ridge/逻辑回归与 36 角色 Swarm
│       └── strategy_backtest.py # 同源 Walk-Forward 样本外因果回测与风控引擎
├── frontend/
│   ├── src/
│   │   ├── api.ts               # 类型契约与请求封装
│   │   ├── styles.css           # Apple Liquid Glass 设计体系与排版图标规范
│   │   └── components/
│   │       ├── MultimodalFusionStudio.tsx  # 智能研判（可溯源信号 + 36 角色 Swarm + 辩论/Sankey）
│   │       └── BacktestStudio.tsx          # 策略回测（三曲线对照 + 逐日推演 + 账本 + 分级风控）
│   └── package.json
└── deploy/
    ├── campus_app.py            # 单端口托管前端 dist 与 FastAPI API
    └── run-campus.sh            # 校园网服务器启动脚本
```

---

## 四、数据说明与边界声明
- 实时模式读取公开 A 股行情与财经新闻接口；若实时报价异常回退至日线收盘，系统自动置空缺失估值并标注实际交易日；若历史日期无入库新闻，系统严格置 `S_ext=0` 并标注「仅依据量价」，绝不伪造代理情绪或替代指数曲线。
- 回测按 `T+1` 开盘价叠加固定滑点与双边税费撮合，尚未模拟一字涨跌停无法成交与大资金盘口冲击；全部结果仅用于课程教学与学术研究，不构成投资建议。
