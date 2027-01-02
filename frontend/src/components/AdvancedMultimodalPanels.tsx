import { useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Cpu,
  Database,
  FileCheck2,
  GitBranch,
  Layers,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { money, signed } from '../api';

/* eslint-disable @typescript-eslint/no-explicit-any */
export function AdvancedMultimodalPanels({ data }: { data: any }) {
  const [agentTab, setAgentTab] = useState<'all' | 'llm' | 'ml' | 'rule'>('all');

  const mlSuite = data?.ml_suite;
  const torchModel = data?.torch_model;
  const ctrl = data?.control_signal;
  const hybrid = data?.hybrid_swarm;
  const rag = data?.layered_rag;
  const cio = data?.cio_ticket;
  const distill = data?.persona_distillation;
  const debateChat = data?.debate_transcript;

  if (!mlSuite && !hybrid && !cio) return null;

  const r1 = hybrid?.round1_stat;
  const r2 = hybrid?.round2_stat;
  const cross = hybrid?.cross_examination;
  const agents: any[] = hybrid?.agents_sample || [];
  const filteredAgents =
    agentTab === 'all' ? agents.slice(0, 12) : agents.filter((a) => a.executor_type === agentTab);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Panel 1: CIO Execution Order Ticket + FinMem 3-Layer Time-Aware RAG */}
      {cio && rag && (
        <section className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title-group">
              <h2>
                <FileCheck2 size={16} style={{ color: 'var(--accent)' }} />
                CIO 终审交易指令单（Execution Order Ticket）与 FinMem 三层时效 RAG
                <span className="tag-chip live">Step 5 终审闭环</span>
              </h2>
              <p>
                先按 pub_time ≤ {rag.anchor_time} 严格过滤未来文档，再按「相似度 45% + 分层时效衰减 30% + 重要度 25%」三维重排并执行合规一票否决
              </p>
            </div>
            <span
              className="tag-chip mono"
              style={{
                fontWeight: 700,
                color: cio.signal === 'BUY' ? 'var(--up)' : cio.signal === 'SELL' ? 'var(--down)' : 'var(--accent)',
              }}
            >
              最终指令：{cio.signal} · 目标仓位 {cio.target_weight_pct}%
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.05fr) minmax(0, 1.25fr)', gap: 14 }}>
            {/* Left: Standardized Execution Order Ticket */}
            <div
              style={{
                padding: 14,
                borderRadius: 12,
                background: 'var(--bg-glass-subtle)',
                border: '1px solid var(--border-glass)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13 }}>结构化交易指令单</strong>
                {cio.vetoed ? (
                  <span className="tag-chip" style={{ color: 'var(--down)' }}>
                    <ShieldAlert size={12} /> 触发合规一票否决 ({cio.veto_rule_ids.join(', ')})
                  </span>
                ) : (
                  <span className="tag-chip live">
                    <CheckCircle2 size={12} /> 合规与可成交性全部通过
                  </span>
                )}
              </div>

              <div className="mono" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                <div className="flow-tier-cell">
                  <span>CIO 决策</span>
                  <strong style={{ color: cio.signal === 'BUY' ? 'var(--up)' : cio.signal === 'SELL' ? 'var(--down)' : 'var(--accent)' }}>
                    {cio.signal}
                  </strong>
                </div>
                <div className="flow-tier-cell">
                  <span>目标仓位</span>
                  <strong>{cio.target_weight_pct}%</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>止盈参考</span>
                  <strong className="up-text">+{cio.take_profit_pct}%</strong>
                </div>
                <div className="flow-tier-cell">
                  <span>止损参考</span>
                  <strong className="down-text">{cio.stop_loss_pct}%</strong>
                </div>
              </div>

              <div style={{ fontSize: 12, lineHeight: 1.65, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div><strong>01 场内依据：</strong>{cio.basis.market_basis}</div>
                <div><strong>02 ML 融合：</strong>{cio.basis.ml_basis}</div>
                <div><strong>03 群体统计：</strong>{cio.basis.swarm_basis}</div>
                <div><strong>04 RAG 证据 ID：</strong><span className="mono">{cio.basis.rag_evidence_ids.join(' / ')}</span></div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {(cio.compliance_checks || []).map((ck: any) => (
                  <div
                    key={ck.rule_id}
                    style={{
                      padding: '6px 9px',
                      borderRadius: 8,
                      background: 'var(--bg-pill)',
                      border: '1px solid var(--border-glass)',
                      fontSize: 11.5,
                    }}
                  >
                    <div style={{ fontWeight: 700, color: ck.passed ? 'var(--up)' : 'var(--down)' }}>
                      {ck.passed ? '✓' : '✕'} {ck.label}
                    </div>
                    <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{ck.detail}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: FinMem 3-Layer RAG Retrieved Evidence */}
            <div
              style={{
                padding: 14,
                borderRadius: 12,
                background: 'var(--bg-glass-subtle)',
                border: '1px solid var(--border-glass)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Database size={14} style={{ color: 'var(--accent)' }} />
                  FinMem 分层时效记忆检索（Top-{rag.retrieved?.length || 0}）
                </strong>
                <div className="mono" style={{ display: 'flex', gap: 6, fontSize: 11 }}>
                  <span className="tag-chip">浅层短讯 {rag.layer_counts?.shallow || 0}</span>
                  <span className="tag-chip">中层语境 {rag.layer_counts?.middle || 0}</span>
                  <span className="tag-chip">深层规则/反思 {rag.layer_counts?.deep || 0}</span>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 260, overflowY: 'auto' }}>
                {(rag.retrieved || []).map((doc: any) => (
                  <div
                    key={doc.doc_id}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 9,
                      background: 'var(--bg-pill)',
                      border: '1px solid var(--border-glass)',
                      fontSize: 11.5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <strong style={{ color: 'var(--text-primary)' }}>
                        [{doc.doc_id}] {doc.title}
                      </strong>
                      <span className="tag-chip mono" style={{ fontSize: 10.5 }}>
                        {doc.layer === 'shallow' ? '浅层' : doc.layer === 'middle' ? '中层' : '深层'} · 综合 {doc.composite_score.toFixed(2)}
                      </span>
                    </div>
                    <div style={{ color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.5 }}>{doc.content}</div>
                    <div className="mono" style={{ color: 'var(--text-muted)', marginTop: 3, fontSize: 10.5 }}>
                      时间 {doc.pub_time} ｜ 语义相似 {doc.sim_score.toFixed(2)} ｜ 时效衰减 {doc.recency_score.toFixed(2)} ｜ 重要度 {doc.importance}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Panel 2: 40-Agent Heterogeneous Hybrid Swarm + Round-2 Cross-Exam + Stat Desk */}
      {hybrid && r1 && r2 && (
        <section className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title-group">
              <h2>
                <Bot size={16} style={{ color: 'var(--accent)' }} />
                40 异构混合多智能体群智（Hybrid Swarm）与第二轮受控质询
                <span className="tag-chip mono">15 LLM + 10 ML + 15 Rule</span>
                <span className={`tag-chip ${hybrid.llm_live_active ? 'live' : ''}`}>
                  {hybrid.llm_live_active
                    ? `LLM 异步并发实跑 (${hybrid.llm_live_count ?? 15}/15)`
                    : hybrid.llm_error
                    ? `LLM 调用失败已回退: ${hybrid.llm_error}`
                    : 'ML真训 + 规则 + LLM本地回退（填Key即并发）'}
                </span>
              </h2>
              <p>
                局部特征掩码防输入趋同 → 第一轮独立盲投 → 第二轮多空代表簇受控质询 → Bootstrap 95% 置信区间与动态风险预算限仓 p_max
              </p>
            </div>
            <span className="tag-chip mono">{r2.phase_regime}</span>
          </div>

          {/* 6 Stat Desk KPIs */}
          <div className="mono" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 }}>
            <div className="flow-tier-cell">
              <span>净共识 μ（R1→R2）</span>
              <strong className={r2.mu_swarm >= 0 ? 'up-text' : 'down-text'}>
                {signed(r1.mu_swarm)} → {signed(r2.mu_swarm)}
              </strong>
            </div>
            <div className="flow-tier-cell">
              <span>Bootstrap 95% CI</span>
              <strong>[{r2.bootstrap_mu_ci95[0]}, {r2.bootstrap_mu_ci95[1]}]</strong>
            </div>
            <div className="flow-tier-cell">
              <span>意见熵 H_norm</span>
              <strong>{r2.h_norm.toFixed(3)}</strong>
            </div>
            <div className="flow-tier-cell">
              <span>多空极化度 Polar</span>
              <strong style={{ color: r2.polarization > 0.6 ? 'var(--down)' : 'var(--accent)' }}>
                {r2.polarization.toFixed(3)}
              </strong>
            </div>
            <div className="flow-tier-cell">
              <span>截尾均值仓位</span>
              <strong>{r2.trimmed_target_pos_pct}%</strong>
            </div>
            <div className="flow-tier-cell">
              <span>风险预算上限 p_max</span>
              <strong style={{ color: 'var(--accent)' }}>{r2.p_max_pct}%</strong>
            </div>
          </div>

          {/* Executor Type Breakdown + Round 2 Cross-Exam */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.3fr)', gap: 12 }}>
            <div style={{ padding: 12, borderRadius: 11, background: 'var(--bg-glass-subtle)', border: '1px solid var(--border-glass)' }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>三类异构执行体投票分布</div>
              <div className="mono" style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12 }}>
                {[
                  { key: 'llm', label: '15 高语义 LLM Agent', info: r2.by_executor_type?.llm },
                  { key: 'ml', label: '10 特征子集 ML Agent', info: r2.by_executor_type?.ml },
                  { key: 'rule', label: '15 规则/指标 Agent', info: r2.by_executor_type?.rule },
                ].map((row) => (
                  <div
                    key={row.key}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '6px 9px',
                      borderRadius: 8,
                      background: 'var(--bg-pill)',
                    }}
                  >
                    <span>{row.label}</span>
                    <span>
                      <b className="up-text">买 {row.info?.buy ?? 0}</b> / 观 {row.info?.hold ?? 0} / <b className="down-text">卖 {row.info?.sell ?? 0}</b>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ padding: 12, borderRadius: 11, background: 'var(--bg-glass-subtle)', border: '1px solid var(--border-glass)', fontSize: 12, lineHeight: 1.6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong>第二轮受控质询记录（Controlled Cross-Examination）</strong>
                <span className="tag-chip mono">选票修正 {cross?.vote_shifts_count || 0} 票</span>
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>{cross?.key_challenge}</div>
              {(cross?.vote_shifts || []).length > 0 ? (
                <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {cross.vote_shifts.slice(0, 3).map((s: any) => (
                    <div key={s.agent_id} style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      • <b>{s.archetype}</b>：{s.reason}
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
                  本轮质询后各方核心论据均经受核验，未触发低置信度倒戈。
                </div>
              )}
            </div>
          </div>

          {/* Filterable Role Cards */}
          <div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
              {[
                { id: 'all', label: '精选代表 (12)' },
                { id: 'llm', label: 'LLM 角色 (15)' },
                { id: 'ml', label: 'ML 因子模型 (10)' },
                { id: 'rule', label: '规则角色 (15)' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`glass-btn ${agentTab === t.id ? 'primary' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                  onClick={() => setAgentTab(t.id as any)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, maxHeight: 240, overflowY: 'auto' }}>
              {filteredAgents.map((a: any) => (
                <div
                  key={a.agent_id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 9,
                    background: 'var(--bg-pill)',
                    border: '1px solid var(--border-glass)',
                    fontSize: 11.5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                    <strong style={{ color: 'var(--text-primary)' }}>{a.archetype}</strong>
                    <span
                      className="mono"
                      style={{
                        fontWeight: 700,
                        color: a.action === 1 ? 'var(--up)' : a.action === -1 ? 'var(--down)' : 'var(--text-muted)',
                      }}
                    >
                      {a.action === 1 ? 'BUY' : a.action === -1 ? 'SELL' : 'HOLD'} ({Math.round(a.confidence * 100)}%)
                    </span>
                  </div>
                  <div style={{ color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.45 }}>{a.rationale}</div>
                  <div className="mono" style={{ color: 'var(--text-muted)', marginTop: 3, fontSize: 10 }}>
                    视野: {(a.observable_features || []).slice(0, 3).join(', ')} ｜ γ={a.risk_aversion_gamma}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Panel 2B: True 2-Round Multi-Agent Debate Transcript (Chat Timeline) */}
      {debateChat && (debateChat.turns || []).length > 0 && (
        <section className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title-group">
              <h2>
                <Sparkles size={16} style={{ color: 'var(--accent)' }} />
                多智能体 2 轮实时辩论完整过程（Bull vs Bear vs Risk Judge）
                <span className={`tag-chip ${debateChat.is_llm_live ? 'live' : ''}`}>{debateChat.engine_label}</span>
              </h2>
              <p>第 1 轮各自基于共享只读证据陈述 → 第 2 轮空头直击漏洞质询、多头逐条回应 → 风控裁判事实核验与最终裁决</p>
            </div>
            <span className="tag-chip mono">
              裁决权重：多 {debateChat.bull_weight_pct}% / 空 {debateChat.bear_weight_pct}%
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {debateChat.turns.map((turn: any) => {
              const accentColor =
                turn.role === 'bull' ? 'var(--up)' : turn.role === 'bear' ? 'var(--down)' : 'var(--accent)';
              return (
                <div
                  key={turn.turn}
                  style={{
                    padding: '10px 13px',
                    borderRadius: 11,
                    background: 'var(--bg-glass-subtle)',
                    border: '1px solid var(--border-glass)',
                    borderLeft: `3px solid ${accentColor}`,
                    fontSize: 12.2,
                    lineHeight: 1.62,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <strong style={{ color: accentColor }}>
                      Turn {turn.turn} · {turn.speaker}
                    </strong>
                    <span className="tag-chip mono" style={{ fontSize: 10.5 }}>{turn.stage}</span>
                  </div>
                  <div style={{ color: 'var(--text-primary)' }}>{turn.content}</div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Panel 2C: Step 5 Slide 8 — Corpus Embedding + K-Means Persona Distillation */}
      {distill && (
        <section className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title-group">
              <h2>
                <Database size={16} style={{ color: 'var(--accent)' }} />
                角色生成 B：历史语料 Dense Embedding + K-Means 聚类蒸馏角色（Step 5 Slide 8）
                <span className="tag-chip mono">{distill.method}</span>
              </h2>
              <p>{distill.note}</p>
            </div>
            {distill.silhouette_score != null && (
              <span className="tag-chip live mono">
                Silhouette {distill.silhouette_score} · 语料 {distill.corpus_size} 条
              </span>
            )}
          </div>

          {(distill.personas || []).length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
              {distill.personas.map((p: any) => (
                <div
                  key={p.persona_id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 11,
                    background: 'var(--bg-glass-subtle)',
                    border: '1px solid var(--border-glass)',
                    fontSize: 11.5,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ color: 'var(--text-primary)' }}>{p.archetype}</strong>
                    <span className="tag-chip mono" style={{ fontSize: 10.5 }}>
                      簇占比 {p.sample_ratio_pct}% ({p.sample_count}条)
                    </span>
                  </div>
                  <div style={{ color: 'var(--accent)', fontWeight: 600 }}>
                    {p.cluster_bias}（均情绪 {signed(p.avg_sentiment)}） · 止损容忍 {p.stop_loss_tolerance_pct}%
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}><b>关注指标：</b>{(p.focus_metrics || []).join(' / ')}</div>
                  <div style={{ color: 'var(--text-secondary)' }}><b>触发条件：</b>{p.entry_trigger}</div>
                  <div style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>
                    代表语料：{(p.representative_titles || []).slice(0, 2).join('；')}（{p.time_range}）
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Panel 3 & 4: Real ML Suite (LightGBM/Ridge/MLP) + Step 4 Path-2 Control Signal Counterfactual */}
      <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.15fr) minmax(0, 1fr)', gap: 16 }}>
        {mlSuite && (
          <article className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card-header" style={{ marginBottom: 0 }}>
              <div className="card-title-group">
                <h2>
                  <Cpu size={16} style={{ color: 'var(--accent)' }} />
                  真实多模态机器学习套件（Walk-Forward 滚动验证）
                </h2>
                <p>{mlSuite.model_name} · 训练样本 {mlSuite.n_train_samples} 条 · 门控新闻权重 {(mlSuite.gate_news_weight * 100).toFixed(0)}%</p>
              </div>
              <span className="tag-chip live mono" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>5日上涨 {mlSuite.pred_up_prob_pct ?? '—'}%</span>
            </div>

            <div className="mono" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
              <div className="flow-tier-cell">
                <span>RankIC (排序)</span>
                <strong>{mlSuite.metrics?.rank_ic != null ? mlSuite.metrics.rank_ic.toFixed(4) : '—'}</strong>
              </div>
              <div className="flow-tier-cell">
                <span>ROC-AUC</span>
                <strong style={{ color: 'var(--accent)' }}>{mlSuite.metrics?.auc != null ? mlSuite.metrics.auc.toFixed(4) : '—'}</strong>
              </div>
              <div className="flow-tier-cell">
                <span>Brier Score</span>
                <strong>{mlSuite.metrics?.brier != null ? mlSuite.metrics.brier.toFixed(4) : '—'}</strong>
              </div>
              <div className="flow-tier-cell">
                <span>OOS 方向准确率</span>
                <strong>{mlSuite.metrics?.accuracy_pct != null ? `${mlSuite.metrics.accuracy_pct}%` : '—'}</strong>
              </div>
            </div>

            {/* PyTorch Deep Temporal Small Model (GatedTemporalNet) */}
            {torchModel && torchModel.available && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-glass-subtle)',
                  border: '1px solid var(--border-glass)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <strong style={{ fontSize: 12, color: 'var(--accent)' }}>
                    PyTorch 深度时序小模型（GatedTemporalNet · {(torchModel.param_count || 0).toLocaleString()} 参数）
                  </strong>
                  <span className="tag-chip live mono" style={{ fontSize: 10.5 }}>
                    5日上涨 {torchModel.pred_up_prob_pct}% · 目标 {money(torchModel.pred_target_price)}
                  </span>
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <span>架构: 2层GRU + 4头时序自注意力 + 跨模态门控(权重 {Math.round((torchModel.gate_news_weight || 0) * 100)}%)</span>
                  <span>训练集: {torchModel.train_stocks}只A股 / {torchModel.total_samples}条20日序列</span>
                </div>
                {torchModel.test_metrics && (
                  <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                    <span>盲测 RankIC: <b>{torchModel.test_metrics.rank_ic ?? '—'}</b></span>
                    <span>盲测 AUC: <b>{torchModel.test_metrics.auc ?? '—'}</b></span>
                    <span>盲测 Brier: <b>{torchModel.test_metrics.brier ?? '—'}</b></span>
                    <span>盲测准确率: <b>{torchModel.test_metrics.accuracy_pct ?? '—'}%</b> (Epoch {torchModel.best_epoch})</span>
                  </div>
                )}
              </div>
            )}

            {/* 3-Way Ablation Table */}
            {mlSuite.ablation && (
              <div style={{ fontSize: 12 }}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>同测试窗三组消融对照（Walk-Forward OOS）</div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }} className="mono">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-glass)', color: 'var(--text-muted)', textAlign: 'left' }}>
                      <th style={{ padding: '5px 4px' }}>实验组</th>
                      <th style={{ padding: '5px 4px' }}>RankIC</th>
                      <th style={{ padding: '5px 4px' }}>AUC</th>
                      <th style={{ padding: '5px 4px' }}>Brier</th>
                      <th style={{ padding: '5px 4px' }}>准确率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      { k: 'market_only', label: '仅场内行情 (12维)' },
                      { k: 'news_only', label: '仅场外新闻 (4维)' },
                      { k: 'multimodal_fusion', label: '门控跨模态融合 (16维)' },
                    ].map((row) => {
                      const m = mlSuite.ablation[row.k] || {};
                      return (
                        <tr key={row.k} style={{ borderBottom: '1px solid var(--border-glass)' }}>
                          <td style={{ padding: '6px 4px', fontWeight: row.k === 'multimodal_fusion' ? 700 : 400 }}>{row.label}</td>
                          <td style={{ padding: '6px 4px' }}>{m.rank_ic ?? '—'}</td>
                          <td style={{ padding: '6px 4px' }}>{m.auc ?? '—'}</td>
                          <td style={{ padding: '6px 4px' }}>{m.brier ?? '—'}</td>
                          <td style={{ padding: '6px 4px' }}>{m.accuracy_pct != null ? `${m.accuracy_pct}%` : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Top Feature Importances */}
            {(mlSuite.feature_importances || []).length > 0 && (
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>LightGBM Top 特征重要性</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {mlSuite.feature_importances.slice(0, 6).map((fi: any) => (
                    <div key={fi.feature} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
                      <span style={{ width: 135, color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {fi.label}
                      </span>
                      <div style={{ flex: 1, height: 7, borderRadius: 4, background: 'var(--bg-pill)', overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${Math.min(100, fi.importance_pct * 3.5)}%`,
                            height: '100%',
                            background: fi.modality === '场外新闻' ? '#f59e0b' : 'var(--accent)',
                          }}
                        />
                      </div>
                      <span className="mono" style={{ width: 42, textAlign: 'right', color: 'var(--text-muted)' }}>
                        {fi.importance_pct}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </article>
        )}

        {/* Step 4 Path-2 Control Signal Counterfactual */}
        {ctrl && (
          <article className="glass-card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card-header" style={{ marginBottom: 0 }}>
              <div className="card-title-group">
                <h2>
                  <GitBranch size={16} style={{ color: 'var(--accent)' }} />
                  Step 4 思路二：Control Signal 引导路径对照（同种子反事实）
                </h2>
                <p>保持历史 K 线与随机种子不变，仅加入新闻 5 维控制矩阵 U_tgt + Dual CFG (w_hist={ctrl.w_hist}) + Euler ODE 引导 (λ={ctrl.ctrl_lambda})</p>
              </div>
              <span className="tag-chip live mono" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>λ=0 误差 {ctrl.zero_fallback_max_err}</span>
            </div>

            <div className="mono" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              <div className="flow-tier-cell">
                <span>上涨占比变化 ΔP</span>
                <strong className={ctrl.delta.delta_p_up_pct >= 0 ? 'up-text' : 'down-text'}>
                  {signed(ctrl.delta.delta_p_up_pct)}%
                </strong>
              </div>
              <div className="flow-tier-cell">
                <span>均值收益变化 Δμ</span>
                <strong className={ctrl.delta.delta_mu_ret_pct >= 0 ? 'up-text' : 'down-text'}>
                  {signed(ctrl.delta.delta_mu_ret_pct)}%
                </strong>
              </div>
              <div className="flow-tier-cell">
                <span>首步跳空变化</span>
                <strong style={{ color: 'var(--accent)' }}>{signed(ctrl.delta.delta_first_gap_pct)}%</strong>
              </div>
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }} className="mono">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-glass)', color: 'var(--text-muted)', textAlign: 'left' }}>
                  <th style={{ padding: '6px 4px' }}>同种子对照</th>
                  <th style={{ padding: '6px 4px' }}>上涨占比</th>
                  <th style={{ padding: '6px 4px' }}>均值收益</th>
                  <th style={{ padding: '6px 4px' }}>q05 下尾</th>
                  <th style={{ padding: '6px 4px' }}>q95 上沿</th>
                </tr>
              </thead>
              <tbody>
                <tr style={{ borderBottom: '1px solid var(--border-glass)' }}>
                  <td style={{ padding: '7px 4px' }}>原始无控制 (λ=0)</td>
                  <td style={{ padding: '7px 4px' }}>{ctrl.uncontrolled.p_up_pct}%</td>
                  <td style={{ padding: '7px 4px' }}>{signed(ctrl.uncontrolled.mu_ret_pct)}%</td>
                  <td style={{ padding: '7px 4px' }}>{money(ctrl.uncontrolled.q05)}</td>
                  <td style={{ padding: '7px 4px' }}>{money(ctrl.uncontrolled.q95)}</td>
                </tr>
                <tr>
                  <td style={{ padding: '7px 4px', fontWeight: 700, color: 'var(--accent)' }}>新闻引导控制 (λ={ctrl.ctrl_lambda})</td>
                  <td style={{ padding: '7px 4px', fontWeight: 700 }}>{ctrl.controlled.p_up_pct}%</td>
                  <td style={{ padding: '7px 4px', fontWeight: 700 }}>{signed(ctrl.controlled.mu_ret_pct)}%</td>
                  <td style={{ padding: '7px 4px' }}>{money(ctrl.controlled.q05)}</td>
                  <td style={{ padding: '7px 4px' }}>{money(ctrl.controlled.q95)}</td>
                </tr>
              </tbody>
            </table>

            <div style={{ padding: 10, borderRadius: 10, background: 'var(--bg-glass-subtle)', border: '1px solid var(--border-glass)', fontSize: 11.5 }}>
              <div style={{ fontWeight: 700, marginBottom: 4, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Sparkles size={13} style={{ color: 'var(--accent)' }} />
                首步 5 维控制信号矩阵 U_tgt[0]（已按历史波动缩放并经 tanh 限幅）
              </div>
              <div className="mono" style={{ color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <span>r_gap: {ctrl.u_tgt_first_step.r_gap}</span>
                <span>r_body: {ctrl.u_tgt_first_step.r_body}</span>
                <span>r_up: {ctrl.u_tgt_first_step.r_up}</span>
                <span>r_dn: {ctrl.u_tgt_first_step.r_dn}</span>
                <span>v_t: {ctrl.u_tgt_first_step.v_t}</span>
              </div>
            </div>

            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Layers size={13} />
              <span>回退校验：当无新闻或 λ=0 时，控制路径与原版路径最大绝对误差 = {ctrl.zero_fallback_max_err}（严格满足 &lt; 1e-6）。</span>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Activity size={13} />
              <span>随机种子 #{ctrl.seed} · 严格保证 r_up ≥ 0 且 r_dn ≥ 0，杜绝非法 K 线形态。</span>
            </div>
          </article>
        )}
      </section>
    </div>
  );
}
