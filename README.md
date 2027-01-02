# StockInsight（股察）— 面向 A 股的多模态预测、混合多智能体群智与回测反馈系统

> 教学与学术研究用途，不构成任何投资建议。

- **GitHub 代码仓库**：https://github.com/jojodd77/StockInsight
- **校园网在线演示**：http://10.122.239.20:21772/ （备用域名：http://bupt.ibyteai.com:21772/ ）

---

## 一、系统架构与 Step 1–5 完整闭环

StockInsight 采用前后端分离架构（React 19 + TypeScript + Vite / FastAPI + SQLite + LightGBM + scikit-learn），完整打通 **「实时数据与情报对齐 → 多模态预测模型训练与 Control Signal 引导 → 40 异构混合多智能体群智与 2 轮真 LLM 辩论 → FinMem 三层时效 RAG 与 CIO 终审 → Walk-Forward 样本外回测与错例加权反馈闭环」**：

1. **多源行情容灾与 1d / 30m 双周期适配（`backend/app/live_market.py`）**
   - 接入 **AkShare（可选）+ 东方财富 + 腾讯财经** 三路实时 A 股行情与估值容灾（30 秒缓存），同时支持 **1d 日线（260 根）** 与 **30m 高频 K 线（最高 640 根）** 一键切换。
   - 实时计算 KiT 5 维相对对数 K 线特征（`r_gap / r_body / r_up / r_dn / v_t`）、MA5/10/20、BOLL、RSI(14)、MACD 与放量/涨跌停标记；前端集成 **TradingView Lightweight Charts** + **Apache ECharts** 双引擎。
2. **多源场外情报清洗与严格时间截断（`backend/adapter.py`、`cleaner.py`、`db.py`）**
   - 聚合东方财富新闻、巨潮资讯公告与 Playwright 新浪动态页；HTML 正文清洗、SHA-256 去重、统一换算北京时间 `+08:00`，入库与 SQL 查询双层拦截未来日期日历提醒（`pub_time <= T_anchor`），午盘锚点（`< 15:00`）强制排除当日未收盘日线。
3. **真正训练的多模态机器学习套件与 Step 4 Control Signal（`backend/app/ml_models.py`、`backend/train_models.py`）**
   - 16 维跨模态特征（12 维场内盘面 + 4 维场外新闻及 `S_ext × vol` 交互项），基于 `lightgbm` 与 `scikit-learn` 真实训练 **LightGBM (GBDT) + L2 Ridge + L2 Logistic + 自适应门控融合 MLP（Gated MLP）**。
   - 在严格时间先后切分的 **Expanding-Window Walk-Forward 三折消融**上对比 `仅场内 / 仅新闻 / 门控跨模态融合`，报告 **RankIC、ROC-AUC、Brier Score、OOS 方向准确率与 LightGBM 特征重要性**。
   - 实现 Step 4 思路二 **Control Signal（5 维 `U_tgt` 控制矩阵 + Dual CFG `w_hist` + Euler ODE 引导）**，在相同随机种子下对比有无新闻控制路径变化 `ΔP / Δμ`，严格保证 `r_up / r_dn ≥ 0` 且 `λ = 0` 回退误差 `< 1e-6`。
4. **40 异构混合多智能体群智 + 语料聚类蒸馏 + 2 轮真 LLM 辩论（`backend/app/swarm_agents.py`、`persona_distiller.py`、`llm_debate.py`）**
   - **角色生成 A（40 混合执行体）**：**15 个高语义 LLM Agent**（独立 Role Card + 局部特征掩码 + `asyncio.gather` 异步并发调用与幂等缓存）+ **10 个在各自特征子集上在线训练的 ML 因子 Agent** + **15 个规则/指标 Agent**，统一微决策 JSON 契约。
   - **角色生成 B（语料聚类蒸馏）**：对锚点前历史语料做 `TF-IDF + TruncatedSVD(Dense Embedding) + K-Means`（轮廓系数自动选簇 `k`），蒸馏出带代表语料与触发条件的参与者角色卡。
   - **Round 1 独立盲投 → Round 2 受控质询 → 2 轮 5 回合完整辩论**：Bull / Bear / Risk Judge 基于共享只读证据库逐轮交锋；Stat Desk 输出净共识 `μ_swarm`、意见熵 `H_norm`、极化度 `Polar`、**Bootstrap 95% 置信区间**与动态风险预算仓位上限 `p_max`。
5. **FinMem 三层时效 RAG + CIO 终审指令单（`backend/app/rag_cio.py`）**
   - 浅层短讯（高衰减）、中层盘面语境（低衰减）、深层 A 股制度规则与历史止损反思记忆；严格 `pub_time <= T_anchor` 过滤后按 `0.45·Sim + 0.30·Recency + 0.25·Importance` 重排。
   - CIO 终审智能体执行 T+1、涨跌停、高极化高波动合规一票否决，输出标准 **Execution Order Ticket**，并**真正闭环融合** `LightGBM+MLP (40%) + 40-Agent 群智 (25%) + 2 轮辩论裁判 (20%) + Control Signal (15%)` 决定最终预测概率、目标价与买卖信号。
6. **Walk-Forward 回测、错例加权反馈闭环与 6 股跨行业实证（`backend/app/strategy_backtest.py`）**
   - 严格 `T` 日收盘信号 → `T+1` 开盘整手撮合，建模 **T+1、主板 10% / 创科 20% 一字涨跌停可成交性拦截、双边佣金、过户费（0.1bp）、卖出印花税（5bp）与滑点**，采用趋势过滤、置信度动态仓位与移动止盈。
   - **真正用回测结果提升预测模型**：每满 5 日揭晓真实涨跌后，将历史误判样本以 `sample_weight = 1.8` 反馈至下一轮 LightGBM/Ridge/Logistic 重训，叠加在线残差概率校准、ML/Swarm/CSI 三方信誉权重更新与止损 RAG 反思 3 日冷却。
   - **线上实测效果（120 交易日样本外）**：
     - 贵州茅台同窗反馈前后对照：累计强化 `48` 个错例，校准误差 **Brier Score 由 `0.2793` 降至 `0.2307`**，**OOS 方向准确率由 `47.8%` 提升至 `63.5%`（`+15.7%`）**；
     - **6 股跨行业批量样本外实证**（贵州茅台、宁德时代、比亚迪、招商银行、中国平安、五粮液）：**6 股平均策略收益 `+7.02%` 跑赢买入持有 `+6.08%`**（平均超额 `+0.94%`，平均最大回撤 `-8.17%`，平均夏普 `0.90`）。

---

## 二、一键复现、离线训练与测试验证

### 1. 环境与密钥配置（严禁将真实 API Key 提交至 Git）
- **Python 3.11+**（`backend/requirements.txt` 包含 `fastapi / uvicorn / numpy / scipy / scikit-learn / lightgbm`）
- **Node.js 22 LTS**（`frontend/package.json`）
- 在 `backend/.env` 配置环境变量即可免前端输入直接启用真 LLM 并发与辩论（`.env` 已被 `.gitignore` 忽略，示例见 `.env.example`）：
```env
LLM_API_KEY=your_api_key_here
LLM_BASE_URL=https://open.bigmodel.cn/api/paas/v4
LLM_MODEL=glm-4-flash
```

### 2. 一键离线训练与评估报告导出
```powershell
.\.venv\Scripts\python.exe backend\train_models.py
```
将在 6 只跨行业 A 股上执行严格 Walk-Forward 训练与消融，导出 `backend/models/training_report.json` 与本地模型权重 `backend/models/multimodal_suite.joblib`。

### 3. 运行全部 11 项自动化单元测试
```powershell
$env:PYTHONPATH='backend;.'
.\.venv\Scripts\python.exe -m unittest discover -s backend -p "test_*.py" -v
```
覆盖：未来函数拦截、午盘防泄露、RAG 未来文档过滤、K-Means 语料聚类防泄露、Control Signal `λ=0` 回退误差 `< 1e-6`、40 异构混合 Swarm 统计不变量、2 轮 5 回合辩论契约、T+1 与涨跌停回测不变量、双边费用闭环与确定性复现。

### 4. 本地启动（生产单端口模式）
```powershell
npm --prefix frontend run build
$env:PYTHONPATH='backend;.'
.\.venv\Scripts\python.exe -m uvicorn deploy.campus_app:app --host 127.0.0.1 --port 8000
```
访问：http://127.0.0.1:8000/

---

## 三、核心目录结构

```text
StockInsight/
├── .env.example                       # 环境变量模板（不含真实密钥）
├── README.md                          # 项目文档与复现指南
├── backend/
│   ├── train_models.py                # 独立可复现多股训练与评估脚本
│   ├── models/training_report.json    # 6 股 Walk-Forward 训练评估报告
│   ├── adapter.py / cleaner.py / db.py# 多源情报采集、清洗去重与 SQLite 时间截断
│   ├── test_api.py                    # 11 项端到端与防泄露回归测试
│   ├── requirements.txt               # Python 依赖清单
│   └── app/
│       ├── main.py                    # FastAPI 路由入口（含 6 股批量实证接口）
│       ├── live_market.py             # 三级行情容灾 + 1d / 30m 双周期 K 线
│       ├── ml_models.py               # LightGBM/Ridge/Logistic/Gated MLP + Control Signal ODE
│       ├── swarm_agents.py            # 40 异构混合多智能体（15 LLM + 10 ML + 15 Rule）+ Stat Desk
│       ├── persona_distiller.py       # TF-IDF/SVD + K-Means 语料聚类角色蒸馏
│       ├── llm_debate.py              # 2 轮 5 回合 Bull/Bear/Judge 辩论引擎
│       ├── rag_cio.py                 # FinMem 三层时效 RAG + CIO 交易指令单
│       ├── fusion_engine.py           # 跨模态时空对齐与闭环预测融合
│       └── strategy_backtest.py       # Walk-Forward 样本外回测与错例加权反馈引擎
├── frontend/src/components/
│   ├── MultimodalFusionStudio.tsx     # 智能研判主工作台（1d/30m 切换 + LLM API 配置）
│   ├── AdvancedMultimodalPanels.tsx   # CIO/RAG + 40-Agent + 2 轮辩论 + K-Means + ML/Control 面板
│   ├── BacktestStudio.tsx             # 策略回测主工作台
│   └── PortfolioEvalPanel.tsx         # 回测反馈前后对照 + 6 股跨行业批量实证面板
└── deploy/
    ├── campus_app.py                  # 单端口托管前端 dist 与 FastAPI API
    ├── install-campus.sh              # 校园网无 sudo 依赖安装脚本
    └── run-campus.sh                  # 校园网服务启动脚本
```

---

## 四、硬件约束与边界声明
- 课程参考的官方 PyTorch 284M `KiT-L` 扩散模型需要 6GB+ CUDA 显存与数 GB Hugging Face 权重（本地 4GB 显存、校园网服务器无 GPU），因此本系统采用 NumPy 数学同构的 5 维对数特征 + Dual CFG + Euler ODE Control Signal 方案实现零 GPU 可复现推理。
- 30m 高频模式已完整接入智能研判；策略回测采用 260 日线（1d）以保证 120 交易日样本外窗口与沪深 300 基准严格对齐。全部结果仅供教学与学术研究，不构成投资建议。
