import { useEffect, useState, type FormEvent } from 'react';
import { BellRing, Calculator, Scale, ShieldAlert, Trash2 } from 'lucide-react';
import { money, type Stock } from '../api';

type PriceAlert = {
  id: string;
  code: string;
  name: string;
  direction: 'above' | 'below';
  target: number;
};

function loadAlerts(): PriceAlert[] {
  try {
    return JSON.parse(localStorage.getItem('si-price-alerts') || '[]');
  } catch {
    return [];
  }
}

export function InvestorTools({ stock, onNotify }: { stock: Stock; onNotify: (msg: string) => void }) {
  // Tool 1: Position Averaging / Cost-Down Calculator
  const [holdCost, setHoldCost] = useState(() => Number((stock.price * 1.12).toFixed(2)));
  const [holdShares, setHoldShares] = useState(500);
  const [addPrice, setAddPrice] = useState(stock.price);
  const [addShares, setAddShares] = useState(500);

  // Tool 2: Risk / Reward & Take-Profit / Stop-Loss Planner
  const [entryPrice, setEntryPrice] = useState(stock.price);
  const [planShares, setPlanShares] = useState(500);
  const [tpPct, setTpPct] = useState(15);
  const [slPct, setSlPct] = useState(6);

  // Tool 3: Price Alerts
  const [alerts, setAlerts] = useState<PriceAlert[]>(loadAlerts);
  const [alertDir, setAlertDir] = useState<'above' | 'below'>('above');
  const [alertPrice, setAlertPrice] = useState(() => Number((stock.price * 1.05).toFixed(2)));

  useEffect(() => {
    setHoldCost(Number((stock.price * 1.12).toFixed(2)));
    setAddPrice(stock.price);
    setEntryPrice(stock.price);
    setAlertPrice(Number((stock.price * 1.05).toFixed(2)));
  }, [stock.code, stock.price]);

  useEffect(() => {
    try {
      localStorage.setItem('si-price-alerts', JSON.stringify(alerts));
    } catch {
      // ignore
    }
  }, [alerts]);

  // Tool 1 Calculations
  const totalShares = Math.max(1, holdShares + addShares);
  const totalInvest = holdCost * holdShares + addPrice * addShares;
  const newAvgCost = totalInvest / totalShares;
  const costDrop = holdCost - newAvgCost;
  const breakevenPct = addPrice > 0 ? ((newAvgCost - addPrice) / addPrice) * 100 : 0;

  // Tool 2 Calculations (with A-share 0.025% commission each way + 0.05% sell stamp duty)
  const tpPrice = entryPrice * (1 + tpPct / 100);
  const slPrice = entryPrice * (1 - slPct / 100);
  const buyFee = Math.max(5, entryPrice * planShares * 0.00025);
  const sellTpFee = Math.max(5, tpPrice * planShares * 0.00025) + tpPrice * planShares * 0.0005;
  const sellSlFee = Math.max(5, slPrice * planShares * 0.00025) + slPrice * planShares * 0.0005;
  const netProfit = (tpPrice - entryPrice) * planShares - buyFee - sellTpFee;
  const netLoss = (entryPrice - slPrice) * planShares + buyFee + sellSlFee;
  const rrRatio = slPct > 0 ? tpPct / slPct : 0;

  // Tool 3 Calculations: A-share limit board rule
  const is20Board = stock.code.startsWith('300') || stock.code.startsWith('688');
  const limitRate = is20Board ? 0.2 : 0.1;
  const limitUp = Number((stock.previous_close * (1 + limitRate)).toFixed(2));
  const limitDown = Number((stock.previous_close * (1 - limitRate)).toFixed(2));

  function addAlert(e: FormEvent) {
    e.preventDefault();
    if (!Number.isFinite(alertPrice) || alertPrice <= 0) return;
    const item: PriceAlert = {
      id: `${Date.now()}`,
      code: stock.code,
      name: stock.name,
      direction: alertDir,
      target: alertPrice,
    };
    setAlerts((prev) => [item, ...prev].slice(0, 12));
    onNotify(`已添加 ${stock.name} ${alertDir === 'above' ? '突破' : '跌破'} ¥${money(alertPrice)} 预警`);
  }

  return (
    <section className="bento-bottom-row">
      {/* Tool 1: Position Averaging / Cost-Down */}
      <article className="glass-card card-pad bento-stretch-card">
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div className="card-title-group">
            <h2>
              <Calculator size={17} style={{ color: 'var(--accent)' }} />
              补仓摊薄成本计算器
            </h2>
            <p>精准测算加仓后持仓均价与回本所需涨幅</p>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label>原持仓成本 (元)</label>
            <input type="number" step="0.01" value={holdCost} onChange={(e) => setHoldCost(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>原持股数 (股)</label>
            <input type="number" step="100" value={holdShares} onChange={(e) => setHoldShares(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>计划补仓价 (元)</label>
            <input type="number" step="0.01" value={addPrice} onChange={(e) => setAddPrice(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>计划补仓数 (股)</label>
            <input type="number" step="100" value={addShares} onChange={(e) => setAddShares(Number(e.target.value))} />
          </div>
        </div>

        <div className="tool-result-box mono" style={{ marginTop: 18 }}>
          <div className="tool-res-row">
            <span>补仓后新均价</span>
            <strong style={{ fontSize: 18, color: 'var(--accent)' }}>¥{money(newAvgCost)}</strong>
          </div>
          <div className="tool-res-row">
            <span>每股成本降低</span>
            <strong className={costDrop >= 0 ? 'down-text' : 'up-text'}>
              {costDrop >= 0 ? `-${money(costDrop)}` : `+${money(Math.abs(costDrop))}`} 元
            </strong>
          </div>
          <div className="tool-res-row">
            <span>补仓后总投入</span>
            <strong>¥{money(totalInvest)}</strong>
          </div>
          <div className="tool-res-row">
            <span>距回本还需涨幅</span>
            <strong className={breakevenPct > 0 ? 'up-text' : 'down-text'}>
              {breakevenPct > 0 ? `+${breakevenPct.toFixed(2)}%` : '已浮盈'}
            </strong>
          </div>
        </div>
      </article>

      {/* Tool 2: Risk / Reward & Commission Planner */}
      <article className="glass-card card-pad bento-stretch-card">
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div className="card-title-group">
            <h2>
              <Scale size={17} style={{ color: 'var(--accent)' }} />
              止盈止损与盈亏比规划
            </h2>
            <p>内置 A 股万 2.5 佣金与千 0.5 卖出印花税测算</p>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label>计划买入价 (元)</label>
            <input type="number" step="0.01" value={entryPrice} onChange={(e) => setEntryPrice(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>计划股数 (股)</label>
            <input type="number" step="100" value={planShares} onChange={(e) => setPlanShares(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>止盈目标 (%)</label>
            <input type="number" step="1" min="1" value={tpPct} onChange={(e) => setTpPct(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>止损底线 (%)</label>
            <input type="number" step="1" min="1" value={slPct} onChange={(e) => setSlPct(Number(e.target.value))} />
          </div>
        </div>

        <div className="tool-result-box mono" style={{ marginTop: 18 }}>
          <div className="tool-res-row">
            <span>交易盈亏比</span>
            <strong style={{ fontSize: 18, color: rrRatio >= 2 ? 'var(--up)' : 'var(--accent)' }}>
              {rrRatio.toFixed(2)} : 1
            </strong>
          </div>
          <div className="tool-res-row">
            <span>止盈价 / 预计净赚</span>
            <strong className="up-text">
              ¥{money(tpPrice)} (+¥{money(netProfit)})
            </strong>
          </div>
          <div className="tool-res-row">
            <span>止损价 / 最大亏损</span>
            <strong className="down-text">
              ¥{money(slPrice)} (-¥{money(netLoss)})
            </strong>
          </div>
          <div className="tool-res-row">
            <span>预估双边税费</span>
            <strong style={{ color: 'var(--text-secondary)' }}>¥{money(buyFee + sellTpFee)}</strong>
          </div>
        </div>
      </article>

      {/* Tool 3: Limit-Up / Limit-Down & Local Price Alerts */}
      <article className="glass-card card-pad bento-stretch-card">
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div className="card-title-group">
            <h2>
              <BellRing size={17} style={{ color: 'var(--accent)' }} />
              涨跌停测算与价格预警
            </h2>
            <p>
              {stock.name} ({is20Board ? '创业/科创板 ±20%' : '主板 ±10%'})
            </p>
          </div>
        </div>

        <div className="tech-grid mono" style={{ marginBottom: 14 }}>
          <div className="tech-tile">
            <div className="tech-tile-label">
              <span>今日涨停价</span>
              <span className="up-text">+{Math.round(limitRate * 100)}%</span>
            </div>
            <strong className="up-text">¥{money(limitUp)}</strong>
          </div>
          <div className="tech-tile">
            <div className="tech-tile-label">
              <span>今日跌停价</span>
              <span className="down-text">-{Math.round(limitRate * 100)}%</span>
            </div>
            <strong className="down-text">¥{money(limitDown)}</strong>
          </div>
        </div>

        <form onSubmit={addAlert} style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <select
            aria-label="预警方向"
            value={alertDir}
            onChange={(e) => setAlertDir(e.target.value as 'above' | 'below')}
            style={{
              padding: '8px 10px',
              borderRadius: 10,
              border: '1px solid var(--border-glass)',
              background: 'var(--bg-input)',
              fontSize: 12.5,
            }}
          >
            <option value="above">突破 ≥</option>
            <option value="below">跌破 ≤</option>
          </select>
          <input
            type="number"
            step="0.01"
            value={alertPrice}
            onChange={(e) => setAlertPrice(Number(e.target.value))}
            aria-label="预警目标价"
            style={{
              flex: 1,
              minWidth: 0,
              padding: '8px 10px',
              borderRadius: 10,
              border: '1px solid var(--border-glass)',
              background: 'var(--bg-input)',
              fontSize: 13,
            }}
          />
          <button type="submit" className="glass-btn primary" style={{ padding: '8px 14px' }}>
            添加
          </button>
        </form>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, overflowY: 'auto', maxHeight: 150 }}>
          {alerts.length === 0 ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: 18,
                borderRadius: 12,
                background: 'var(--bg-glass-subtle)',
                fontSize: 12,
                color: 'var(--text-muted)',
              }}
            >
              <ShieldAlert size={14} /> 暂未设定价格预警，添加后将保存在本地浏览器
            </div>
          ) : (
            alerts.map((a) => (
              <div
                key={a.id}
                className="mono"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 11px',
                  borderRadius: 10,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  fontSize: 12,
                }}
              >
                <span>
                  <strong style={{ fontFamily: 'inherit', marginRight: 6 }}>{a.name}</strong>
                  <span className={a.direction === 'above' ? 'up-text' : 'down-text'}>
                    {a.direction === 'above' ? '≥' : '≤'} ¥{money(a.target)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setAlerts((prev) => prev.filter((x) => x.id !== a.id))}
                  style={{ border: 'none', background: 'transparent', color: 'var(--text-muted)', padding: 2 }}
                  aria-label="删除预警"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}
        </div>
      </article>
    </section>
  );
}
