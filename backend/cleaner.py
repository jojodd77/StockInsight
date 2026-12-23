"""CP2: A 股场外文本清洗、规范化、SHA-256 去重键与热度评分。
仅使用 Python 标准库（html.parser / re / hashlib），无需额外安装第三方包。
"""
from __future__ import annotations

import hashlib
import html
import re
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser


NOISE_PATTERNS = [
    r"（文章来源[:：][^）]*）",
    r"\(文章来源[:：][^)]*\)",
    r"文章来源[:：][^\n]+",
    r"免责声明[:：].*$",
    r"风险提示[:：].*$",
    r"点击查看原文.*$",
    r"责任编辑[:：][^\n]+",
]


class _HTMLStripper(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:
        if tag in ("p", "br", "div", "li", "tr"):
            self._parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in ("p", "div", "li", "tr"):
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        self._parts.append(data)

    def get_text(self) -> str:
        return "".join(self._parts)


def strip_html(raw: str) -> str:
    stripper = _HTMLStripper()
    stripper.feed(raw or "")
    stripper.close()
    return html.unescape(stripper.get_text())


def clean_title(raw_title: str) -> str:
    text = strip_html(raw_title)
    text = re.sub(r"[ \t\r\n\u3000]+", " ", text)
    return text.strip()


def clean_text(raw: str) -> str:
    """剥离 HTML 标签、模板噪点、全角空格与多余空行。"""
    text = strip_html(raw)
    for pat in NOISE_PATTERNS:
        text = re.sub(pat, "", text, flags=re.S)
    text = text.replace("\u3000", " ").replace("\xa0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n[ \t]+", "\n", text)
    text = re.sub(r"\n{2,}", "\n", text)
    return text.strip()


def normalize_query(raw_query: str) -> str:
    """将 SH600519 / 600519.SH 等统一清洗为 600519；关键词原样去空白。"""
    q = (raw_query or "").strip()
    m = re.fullmatch(r"(?:SH|SZ|BJ)?(\d{6})(?:\.(?:SH|SZ|BJ))?", q, flags=re.I)
    return m.group(1) if m else q


def normalize_time(raw_time: str) -> str:
    """规范化时间为带北京时间时区偏移的 YYYY-MM-DD HH:MM+08:00：
    - 保留原始时区（如 UTC 'Z'、'+00:00'、'+08:00' 等）并换算为北京时间（UTC+8）；
    - 无时区信息的中文财经时间按北京时间处理；
    - 缺失或无法解析的时间返回空字符串（绝不伪造为当前时间）。
    """
    raw = (raw_time or "").strip()
    if not raw:
        return ""
    bjt = timezone(timedelta(hours=8))

    # 1. 优先用 ISO-8601 解析（完整保留 Z / +HH:MM / -HH:MM 时区偏移）
    iso_s = raw.replace("/", "-")
    if iso_s.endswith(("Z", "z")):
        iso_s = iso_s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(iso_s)
        if len(raw) == 10 and dt.hour == 0 and dt.minute == 0 and dt.second == 0 and dt.tzinfo is None:
            dt = dt.replace(hour=15, minute=0)
        if dt.tzinfo is not None:
            dt = dt.astimezone(bjt)
        else:
            dt = dt.replace(tzinfo=bjt)
        return dt.strftime("%Y-%m-%d %H:%M+08:00")
    except ValueError:
        pass

    # 2. 兼容常见无时区格式（按北京时间处理）
    cleaned = raw.replace("T", " ").replace("/", "-")
    m = re.search(r"(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2})(?::\d{2})?)?", cleaned)
    if m:
        return f"{m.group(1)} {m.group(2) or '15:00'}+08:00"
    return ""


def make_hash(stock_code: str, cleaned_title: str, pub_time: str) -> str:
    """基于 规范化代码 + 清洗后标题 + 发布日期 生成 SHA-256 幂等去重指纹。"""
    key = f"{normalize_query(stock_code)}|{cleaned_title.strip()}|{pub_time[:10]}"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def compute_hot_score(query: str, title: str, source: str, pub_time: str) -> float:
    """计算相关性与时效性综合热度分（供按热度排序使用）。"""
    score = 1.0
    q = normalize_query(query)
    if q and q in title:
        score += 5.0
    if source == "cninfo_ann":
        score += 3.0  # 官方公告权威加权
    elif source == "eastmoney_news":
        score += 1.5
    try:
        tz = timezone(timedelta(hours=8))
        pub_dt = datetime.strptime(pub_time[:16], "%Y-%m-%d %H:%M").replace(tzinfo=tz)
        age_hours = max(0.0, (datetime.now(tz) - pub_dt).total_seconds() / 3600.0)
        if age_hours <= 24:
            score += 4.0
        elif age_hours <= 72:
            score += 2.0
    except Exception:
        pass
    return round(score, 2)
