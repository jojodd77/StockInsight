"""Run with: python -m unittest discover -s backend -p 'test_*.py' -v."""
import importlib
import os
import statistics
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fastapi.testclient import TestClient
from app.main import app
from app.research import bars_for, run_backtest

PARAMS = dict(start='2026-01-05', end='2026-11-24', capital=1000000, position=.8,
              stop_loss=.08, take_profit=.2, fee_bps=3, slippage_bps=5)


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.env = patch.dict(os.environ, {'STOCKINSIGHT_DB': str(Path(self.temp.name) / 'test.sqlite3')})
        self.env.start()
        self.client = TestClient(app)

    def tearDown(self):
        self.env.stop()
        self.temp.cleanup()

    def test_health_search_quote_and_validation(self):
        self.assertEqual(self.client.get('/api/health').status_code, 200)
        for q in ('600519', '贵州茅台', '银行'):
            response = self.client.get('/api/stocks/search', params={'q': q})
            self.assertEqual(response.status_code, 200)
            self.assertGreater(len(response.json()['data']), 0)
        self.assertEqual(self.client.get('/api/stocks/search?q=notfound').json()['data'], [])
        for code, expected in [('123', 400), ('abcdef', 400), ('999999', 404)]:
            response = self.client.get('/api/stocks/' + code)
            self.assertEqual(response.status_code, expected)
            self.assertIsNone(response.json()['data'])
            self.assertTrue(response.json()['error']['message'])
        quote = self.client.get('/api/stocks/000001').json()
        self.assertEqual(quote['data']['price'], 11.26)
        self.assertEqual(quote['data']['change_percent'], -1.23)
        self.assertTrue(quote['meta']['is_mock'])
        self.assertEqual(quote['data']['open'], bars_for('000001')[-1]['open'])
        self.assertEqual(self.client.get('/api/stocks/600519/quotes?start=2026-12-01&end=2026-01-01').status_code, 400)
        self.assertEqual(self.client.get('/api/stocks/600519/quotes?start=2030-01-01&end=2030-01-05').json()['data']['bars'], [])

    def test_indicator_math_and_report_contributions(self):
        response = self.client.get('/api/stocks/600519/quotes?period=1y').json()['data']
        bars = response['bars']
        values = [b['close'] for b in bars]
        self.assertAlmostEqual(bars[-1]['ma5'], statistics.mean(values[-5:]), places=3)
        self.assertAlmostEqual(bars[-1]['ma20'], statistics.mean(values[-20:]), places=3)
        self.assertAlmostEqual(bars[-1]['boll_upper'], statistics.mean(values[-20:]) + 2 * statistics.pstdev(values[-20:]), places=3)
        report = self.client.get('/api/stocks/600519/analysis').json()['data']
        self.assertAlmostEqual(sum(f['contribution'] for f in report['factors']), report['score'], places=3)
        self.assertEqual(len(self.client.get('/api/stocks/300750/news').json()['data']), 3)
        self.assertTrue(all(n['original_url'] is None and n['is_mock'] for n in self.client.get('/api/stocks/300750/news').json()['data']))

    def test_persistence_and_cors(self):
        report = self.client.post('/api/stocks/600519/analysis').json()['data']
        fresh = TestClient(app)
        self.assertEqual(fresh.get('/api/records?code=600519').json()['data'][0]['id'], report['id'])
        response = self.client.options('/api/stocks/600519/analysis', headers={'Origin':'http://127.0.0.1:5173','Access-Control-Request-Method':'POST'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['access-control-allow-origin'], 'http://127.0.0.1:5173')
        error = self.client.get('/api/stocks/999999', headers={'Origin':'http://127.0.0.1:5173'})
        self.assertEqual(error.headers['access-control-allow-origin'], 'http://127.0.0.1:5173')

    def test_cloud_runtime_disclosure_and_exact_origin(self):
        with patch.dict(os.environ, {'STORAGE_MODE': 'ephemeral'}):
            info = self.client.get('/api/health').json()['data']
            self.assertEqual(info['storage_mode'], 'ephemeral')
            self.assertIn('清空', info['storage_note'])
        rejected = self.client.options('/api/backtests', headers={'Origin':'https://unapproved.example','Access-Control-Request-Method':'POST'})
        self.assertEqual(rejected.status_code, 400)
        self.assertNotIn('access-control-allow-origin', rejected.headers)

    def test_backtest_ledger_reproducibility_and_no_future(self):
        result = run_backtest('600519', PARAMS)
        self.assertGreater(len(result['trades']), 0)
        self.assertEqual(result, run_backtest('600519', PARAMS))
        cash, shares = PARAMS['capital'], 0
        for trade in result['trades']:
            self.assertLess(trade['signal_date'], trade['date'])
            self.assertEqual(trade['quantity'] % 100, 0)
            if trade['action'] == '买入':
                cash -= trade['price'] * trade['quantity'] + trade['cost']
                shares += trade['quantity']
            else:
                cash += trade['price'] * trade['quantity'] - trade['cost']
                shares -= trade['quantity']
            self.assertGreaterEqual(cash, -.1)
            self.assertGreaterEqual(shares, 0)
        expected = cash + shares * bars_for('600519')[-1]['close']
        self.assertAlmostEqual(result['metrics']['final_assets'], expected, delta=1)
        peak, max_dd = 1, 0
        for point in result['equity']:
            peak = max(peak, point['strategy'])
            max_dd = max(max_dd, (peak - point['strategy']) / peak)
        self.assertAlmostEqual(result['metrics']['max_drawdown'], max_dd * 100, places=3)
        short = run_backtest('600519', {**PARAMS, 'end':'2026-06-01'})
        self.assertEqual(short['equity'], [e for e in result['equity'] if e['date'] <= '2026-06-01'])
        small = run_backtest('600519', {**PARAMS, 'capital':100000})
        self.assertEqual(small['metrics']['shares'], 0)
        self.assertEqual(small['metrics']['win_rate'], None)
        self.assertIn('不足', small['no_trade_reason'])
        response = self.client.post('/api/backtests', json={'code':'600519', **PARAMS})
        self.assertEqual(response.status_code, 200)
        record = response.json()['data']
        self.assertEqual(self.client.get('/api/backtests/' + record['id']).json()['data']['id'], record['id'])
        for data in [dict(PARAMS, start='2026-11-24', end='2026-11-24'), dict(PARAMS, capital=-1), dict(PARAMS, start='2030-01-01')]:
            self.assertEqual(self.client.post('/api/backtests', json={'code':'600519', **data}).status_code, 400)

    def test_market_swarm_invariants_and_zero_leakage(self):
        r = self.client.get('/api/stocks/000001/fusion?mode=mock')
        self.assertEqual(r.status_code, 200)
        swarm = r.json()['data'].get('market_swarm')
        self.assertIsNotNone(swarm)
        self.assertEqual(swarm['agent_count'], 36)
        self.assertEqual(len(swarm['archetypes']), 6)
        self.assertEqual(swarm['buy_count'] + swarm['hold_count'] + swarm['sell_count'], 36)
        self.assertGreaterEqual(swarm['mu_swarm'], -1.0)
        self.assertLessEqual(swarm['mu_swarm'], 1.0)
        self.assertGreaterEqual(swarm['h_norm'], 0.0)
        self.assertLessEqual(swarm['h_norm'], 1.0)
        self.assertGreaterEqual(swarm['polar'], 0.0)
        self.assertLessEqual(swarm['polar'], 1.0)
        self.assertAlmostEqual(swarm['p_buy_pct'] + swarm['p_hold_pct'] + swarm['p_sell_pct'], 100.0, delta=0.3)
        # Determinism check
        r2 = self.client.get('/api/stocks/000001/fusion?mode=mock')
        self.assertEqual(swarm, r2.json()['data']['market_swarm'])

    def test_step3_4_5_ml_control_hybrid_swarm_and_rag_cio(self):
        r = self.client.get('/api/stocks/600519/fusion?mode=mock')
        self.assertEqual(r.status_code, 200)
        d = r.json()['data']
        # 1. Real ML suite trained with OOS metrics
        ml = d['ml_suite']
        self.assertTrue(ml['model_trained'])
        self.assertGreaterEqual(len(ml['models_used']), 2)
        self.assertIn('multimodal_fusion', ml['ablation'])
        # 2. Control Signal zero-fallback < 1e-6 & valid non-negative shadows
        ctrl = d['control_signal']
        self.assertLess(ctrl['zero_fallback_max_err'], 1e-6)
        self.assertGreaterEqual(ctrl['u_tgt_first_step']['r_up'], 0.0)
        self.assertGreaterEqual(ctrl['u_tgt_first_step']['r_dn'], 0.0)
        # 3. 40-Agent Hybrid Swarm (15 LLM + 10 ML + 15 Rule)
        hs = d['hybrid_swarm']
        r2s = hs['round2_stat']
        self.assertEqual(r2s['total_agents'], 40)
        self.assertEqual(r2s['by_executor_type']['llm']['count'], 15)
        self.assertEqual(r2s['by_executor_type']['ml']['count'], 10)
        self.assertEqual(r2s['by_executor_type']['rule']['count'], 15)
        # 4. Layered RAG strict timestamp filter + CIO Execution Order Ticket
        rag = d['layered_rag']
        self.assertEqual(rag['filtered_future_docs'], 0)
        self.assertGreaterEqual(rag['layer_counts']['deep'], 4)
        cio = d['cio_ticket']
        self.assertIn(cio['signal'], ('BUY', 'SELL', 'HOLD'))
        self.assertGreaterEqual(cio['target_weight'], 0.0)
        self.assertLessEqual(cio['target_weight'], 1.0)

    def test_layered_rag_blocks_future_documents(self):
        from app.rag_cio import build_and_retrieve_layered_rag
        from app.research import bars_for
        bars = bars_for('600519')
        future_news = [
            {'evidence_id': 'FUT1', 'title': '未来年报剧透', 'pub_time': '2099-01-01 15:00', 'sentiment_score': 0.9, 'impact_intensity': 0.9},
            {'evidence_id': 'PAST1', 'title': '历史公告', 'pub_time': '2026-01-10 10:00', 'sentiment_score': 0.5, 'impact_intensity': 0.7},
        ]
        res = build_and_retrieve_layered_rag('600519', '贵州茅台', '2026-06-01 11:30', future_news, bars[:50], {'polarization': 0.2})
        self.assertEqual(res['filtered_future_docs'], 1)
        ids = [d['doc_id'] for d in res['retrieved']]
        self.assertNotIn('FUT1', ids)

    def test_step5_multimodal_backtest_t1_and_price_limit(self):
        from app.strategy_backtest import run_multimodal_backtest
        from app.research import bars_for
        bars = bars_for('600519')
        res = run_multimodal_backtest('600519', '贵州茅台', bars, [], None, {'capital': 500000, 'position': 0.8}, is_mock=True)
        self.assertTrue(res['causal_verified'])
        self.assertIn('feedback_loop', res)
        self.assertIn('calmar_ratio', res['metrics'])
        self.assertIn('limit_blocked_orders', res['metrics'])
        for tr in res['trades']:
            self.assertGreater(tr['date'], tr['signal_date'])
            self.assertEqual(tr['quantity'] % 100, 0)

    def test_kmeans_persona_distillation_blocks_future_corpus(self):
        from app.persona_distiller import distill_personas_from_corpus
        docs = [
            {'evidence_id': 'D1', 'title': '业绩大增50%超预期，机构上调目标价', 'pub_time': '2026-05-01 10:00', 'sentiment_score': 0.8},
            {'evidence_id': 'D2', 'title': '海外长单签约，产能扩张景气回暖', 'pub_time': '2026-05-02 10:00', 'sentiment_score': 0.7},
            {'evidence_id': 'D3', 'title': '大股东拟减持股份引发市场分歧波动', 'pub_time': '2026-05-03 10:00', 'sentiment_score': -0.6},
            {'evidence_id': 'D4', 'title': '监管函提示风险，毛利率短期承压', 'pub_time': '2026-05-04 10:00', 'sentiment_score': -0.7},
            {'evidence_id': 'D5', 'title': '估值处于近五年低位，分红率稳定', 'pub_time': '2026-05-05 10:00', 'sentiment_score': 0.3},
            {'evidence_id': 'D6', 'title': '成交量温和放大，均线多头排列', 'pub_time': '2026-05-06 10:00', 'sentiment_score': 0.4},
            {'evidence_id': 'FUTURE_DOC', 'title': '明年年报剧透', 'pub_time': '2099-01-01 15:00', 'sentiment_score': 0.9},
        ]
        res = distill_personas_from_corpus(docs, '2026-05-10 15:00')
        self.assertTrue(res['distilled'])
        self.assertEqual(res['excluded_future_docs'], 1)
        self.assertGreaterEqual(res['chosen_k'], 2)
        all_rep_ids = [did for p in res['personas'] for did in p['representative_doc_ids']]
        self.assertNotIn('FUTURE_DOC', all_rep_ids)

    def test_two_round_multiagent_debate_transcript(self):
        r = self.client.get('/api/stocks/600519/fusion?mode=mock')
        self.assertEqual(r.status_code, 200)
        d = r.json()['data']
        dt = d['debate_transcript']
        self.assertEqual(dt['rounds'], 2)
        self.assertEqual(len(dt['turns']), 5)
        self.assertEqual([t['role'] for t in dt['turns']], ['bull', 'bear', 'bear', 'bull', 'judge'])

    def test_torch_gated_temporal_net_inference(self):
        r = self.client.get('/api/stocks/600519/fusion?mode=mock')
        self.assertEqual(r.status_code, 200)
        tm = r.json()['data'].get('torch_model')
        self.assertIsInstance(tm, dict)
        self.assertTrue(tm.get('available'))
        self.assertGreater(tm.get('param_count', 0), 10000)
        self.assertGreaterEqual(tm.get('pred_up_prob_pct', -1), 0.0)
        self.assertLessEqual(tm.get('pred_up_prob_pct', 101), 100.0)


if __name__ == '__main__':
    unittest.main()
