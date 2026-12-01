"""Stage 1 fixed demonstration adapter; never used as live market data."""

from dataclasses import dataclass

MOCK_AS_OF = "2026-11-24T15:00:00+08:00"
MOCK_SOURCE = "StockInsight 固定演示数据 v1（非实时行情）"


@dataclass(frozen=True)
class Stock:
    code: str
    name: str
    market: str
    industry: str
    price: float
    previous_close: float
    market_cap: str = "—"
    pe_ttm: float = 0.0
    pb: float = 0.0
    turnover_rate: float = 0.0


# Prices are fictional test fixtures, not historical or current quotations.
STOCKS = {
    stock.code: stock
    for stock in [
        Stock("600519", "贵州茅台", "上海证券交易所", "白酒", 1488.00, 1470.00, "1.87 万亿", 21.8, 7.62, 0.34),
        Stock("000001", "平安银行", "深圳证券交易所", "银行", 11.26, 11.40, "2,185 亿", 4.9, 0.52, 0.78),
        Stock("300750", "宁德时代", "深圳证券交易所", "电池", 258.60, 255.00, "1.14 万亿", 23.4, 5.18, 1.42),
        Stock("600036", "招商银行", "上海证券交易所", "银行", 38.50, 38.50, "9,710 亿", 6.5, 0.94, 0.46),
        Stock("000858", "五粮液", "深圳证券交易所", "白酒", 128.80, 127.00, "4,998 亿", 15.6, 3.85, 0.68),
        Stock("002594", "比亚迪", "深圳证券交易所", "汽车", 268.40, 271.00, "7,808 亿", 22.1, 4.92, 1.15),
        Stock("601318", "中国平安", "上海证券交易所", "保险", 52.60, 52.00, "9,578 亿", 8.4, 1.05, 0.61),
        Stock("688981", "中芯国际", "上海证券交易所", "半导体", 88.20, 86.00, "7,032 亿", 68.5, 4.32, 3.24),
    ]
}


class MockStockProvider:
    def get(self, code: str) -> Stock | None:
        return STOCKS.get(code)


def get_stock_provider() -> MockStockProvider:
    return MockStockProvider()

