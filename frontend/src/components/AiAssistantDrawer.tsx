import { useState, type FormEvent } from 'react';
import { Bot, Send, Sparkles, X } from 'lucide-react';
import { api, type AiDiagnosis, type Stock } from '../api';

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text?: string;
  diagnosis?: AiDiagnosis;
};

const QUICK_PROMPTS = [
  '当前处于支撑位还是压力位？',
  '帮我做一次综合技术面诊股',
  '现在估值贵不贵？适合定投吗？',
  '给出止盈止损与仓位风控参考',
];

export function AiAssistantDrawer({
  stock,
  mode,
}: {
  stock: Stock | null;
  mode: 'mock' | 'live';
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || !stock || busy) return;
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: q }]);
    setInput('');
    setBusy(true);
    try {
      const res = await api<AiDiagnosis>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ code: stock.code, question: q, mode }),
      });
      setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', diagnosis: res.data }]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'AI 诊股请求失败，请稍后重试。',
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(input);
  }

  return (
    <>
      {/* Floating Glowing Trigger Button */}
      <button
        type="button"
        className="ai-fab"
        aria-label="打开 AI 诊股助手"
        onClick={() => setOpen((v) => !v)}
      >
        <Sparkles size={19} />
        <span>AI 诊股</span>
      </button>

      {/* Frosted Glass Slide-Over Drawer */}
      {open && (
        <aside className="ai-drawer" aria-label="AI 诊股对话助手">
          <div className="ai-drawer-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="brand-logo" style={{ width: 32, height: 32, borderRadius: 10 }}>
                <Bot size={17} />
              </span>
              <div>
                <strong style={{ display: 'block', fontSize: 14.5 }}>AI 量化诊股助手</strong>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {stock ? `当前上下文：${stock.name} (${stock.code})` : '请先选择一只股票'}
                </span>
              </div>
            </div>
            <button type="button" className="icon-btn" aria-label="关闭助手" onClick={() => setOpen(false)}>
              <X size={16} />
            </button>
          </div>

          <div className="ai-drawer-body">
            {messages.length === 0 && (
              <div className="ai-welcome">
                <Sparkles size={22} style={{ color: 'var(--accent)', marginBottom: 8 }} />
                <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  我会实时读取当前股票的 <strong>K 线、MA5/MA20、布林带、RSI、MACD 与 PE/PB 估值</strong>，为你生成结构化诊股参考。点下方快捷问题立即体验：
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="ai-quick-chip"
                      disabled={!stock || busy}
                      onClick={() => void ask(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`ai-msg ${m.role}`}>
                {m.role === 'user' ? (
                  <div>{m.text}</div>
                ) : m.diagnosis ? (
                  <div>
                    <strong style={{ display: 'block', marginBottom: 8, color: 'var(--accent)', fontSize: 13 }}>
                      {m.diagnosis.headline}
                    </strong>
                    <ul style={{ margin: '0 0 8px', paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, lineHeight: 1.55 }}>
                      {m.diagnosis.bullets.map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', paddingTop: 6, borderTop: '1px solid var(--border-glass)' }}>
                      {m.diagnosis.disclaimer}
                    </div>
                  </div>
                ) : (
                  <div>{m.text}</div>
                )}
              </div>
            ))}

            {busy && (
              <div className="ai-msg assistant" style={{ color: 'var(--text-muted)' }}>
                正在结合技术指标与估值数据生成诊断…
              </div>
            )}
          </div>

          <form className="ai-drawer-input" onSubmit={handleSubmit}>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={stock ? `向 AI 提问关于 ${stock.name} 的走势或估值…` : '请先选择一只股票'}
              disabled={!stock || busy}
            />
            <button type="submit" className="spotlight-submit" disabled={!stock || busy || !input.trim()} style={{ padding: '8px 12px' }}>
              <Send size={14} />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
