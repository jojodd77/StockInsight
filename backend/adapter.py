"""CP1: 真实 A 股场外信息源抓取适配器（东方财富个股资讯 + 巨潮资讯公告）
参考 rockbenben/juflow 适配器模式与课堂指导书统一数据结构。

用法：
  python backend/adapter.py 600519
  python backend/adapter.py 宁德时代
"""
from __future__ import annotations

import json
import re
import sys
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List


@dataclass
class RawIntelItem:
    stock_code: str      # 股票代码或关键词，如 "600519"
    source: str          # 来源标识，如 "eastmoney_news" / "cninfo_ann"
    title: str           # 原始标题（保留原始标签/噪点，便于 CP2 清洗对比）
    raw_content: str     # 原始 HTML 或未清洗摘要/正文
    url: str             # 原文直达链接
    published_at: str    # 原始发布时间字符串
    media: str = ""      # 原始媒体/发布机构名称


class BaseStockAdapter:
    source_name: str = "base"
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        ),
        "Referer": "https://so.eastmoney.com/",
        "Accept": "application/json, text/plain, */*",
    }

    def fetch(self, query: str, limit: int = 15, save_raw: Path | None = None) -> List[RawIntelItem]:
        """输入股票代码或关键词，返回原始非结构化记录列表。"""
        raise NotImplementedError


class EastMoneyNewsAdapter(BaseStockAdapter):
    """东方财富网个股/关键词财经资讯适配器（无需登录 Cookie，支持代码与中文关键词）。"""

    source_name = "eastmoney_news"

    def fetch(self, query: str, limit: int = 15, save_raw: Path | None = None) -> List[RawIntelItem]:
        q = query.strip()
        param = {
            "uid": "",
            "keyword": q,
            "type": ["cmsArticleWebOld"],
            "client": "web",
            "clientType": "web",
            "clientVersion": "curr",
            "param": {
                "cmsArticleWebOld": {
                    "searchScope": "default",
                    "sort": "default",
                    "pageIndex": 1,
                    "pageSize": max(limit, 15),
                    "preTag": "<em>",
                    "postTag": "</em>",
                }
            },
        }
        qs = urllib.parse.urlencode(
            {
                "cb": "jQuery",
                "param": json.dumps(param, ensure_ascii=False, separators=(",", ":")),
            }
        )
        url = f"https://search-api-web.eastmoney.com/search/jsonp?{qs}"
        req = urllib.request.Request(url, headers=self.headers)
        with urllib.request.urlopen(req, timeout=12) as resp:
            raw_text = resp.read().decode("utf-8", errors="replace")

        # 剥离 JSONP 包裹 jQuery(...)
        match = re.match(r"^[a-zA-Z0-9_]+\((.*)\)\s*;?$", raw_text.strip(), flags=re.S)
        json_str = match.group(1) if match else raw_text
        payload = json.loads(json_str)

        if save_raw is not None:
            save_raw.parent.mkdir(parents=True, exist_ok=True)
            save_raw.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

        articles = (payload.get("result") or {}).get("cmsArticleWebOld") or []
        items: List[RawIntelItem] = []
        for art in articles[:limit]:
            title = str(art.get("title") or "").strip()
            content = str(art.get("content") or "").strip()
            media = str(art.get("mediaName") or "东方财富").strip()
            link = str(art.get("url") or "").strip()
            pub = str(art.get("date") or "").strip()
            # 保留带来源尾注的原始文本形态，便于展示清洗前后差异
            raw_body = f"<p>{content}</p>（文章来源：{media}）" if content else f"<p>{title}</p>（文章来源：{media}）"
            if title and link:
                items.append(
                    RawIntelItem(
                        stock_code=q,
                        source=self.source_name,
                        title=title,
                        raw_content=raw_body,
                        url=link,
                        published_at=pub,
                        media=media,
                    )
                )
        return items


class CninfoAnnouncementAdapter(BaseStockAdapter):
    """巨潮资讯网（CNINFO）上市公司官方公告适配器（支持 6 位 A 股代码）。"""

    source_name = "cninfo_ann"

    def _resolve_org_id(self, code: str) -> str | None:
        url = f"https://www.cninfo.com.cn/new/information/topSearch/query?keyWord={urllib.parse.quote(code)}&maxNum=5"
        req = urllib.request.Request(
            url,
            headers={**self.headers, "Referer": "https://www.cninfo.com.cn/new/index"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            rows = json.loads(resp.read().decode("utf-8", errors="replace"))
        if isinstance(rows, list):
            for r in rows:
                if str(r.get("code")) == code:
                    return str(r.get("orgId") or "")
        return None

    def fetch(self, query: str, limit: int = 15, save_raw: Path | None = None) -> List[RawIntelItem]:
        q = query.strip()
        if not re.fullmatch(r"\d{6}", q):
            return []
        org_id = self._resolve_org_id(q)
        if not org_id:
            return []
        column = "sse" if q.startswith("6") else "szse"
        form = urllib.parse.urlencode(
            {
                "stock": f"{q},{org_id}",
                "tabName": "fulltext",
                "pageSize": str(max(limit, 15)),
                "pageNum": "1",
                "column": column,
                "category": "",
                "plate": "",
                "seDate": "",
                "searchkey": "",
                "secid": "",
                "sortName": "",
                "sortType": "",
                "isHLtitle": "true",
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            "https://www.cninfo.com.cn/new/hisAnnouncement/query",
            data=form,
            headers={
                **self.headers,
                "Referer": "https://www.cninfo.com.cn/new/commonUrl/pageOfSearch?url=disclosure/list/search",
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))

        if save_raw is not None:
            save_raw.parent.mkdir(parents=True, exist_ok=True)
            save_raw.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

        anns = payload.get("announcements") or []
        tz = timezone(timedelta(hours=8))
        items: List[RawIntelItem] = []
        for ann in anns[:limit]:
            title = str(ann.get("announcementTitle") or "").strip()
            sec_name = str(ann.get("secName") or q).strip()
            adj = str(ann.get("adjunctUrl") or "").lstrip("/")
            link = f"https://static.cninfo.com.cn/{adj}" if adj else ""
            ts = ann.get("announcementTime")
            pub = (
                datetime.fromtimestamp(ts / 1000.0, tz=tz).strftime("%Y-%m-%d %H:%M")
                if isinstance(ts, (int, float))
                else ""
            )
            raw_body = f"<p>【巨潮官方公告】{sec_name}（{q}）：{title}</p>（文章来源：巨潮资讯网）"
            if title and link:
                items.append(
                    RawIntelItem(
                        stock_code=q,
                        source=self.source_name,
                        title=title,
                        raw_content=raw_body,
                        url=link,
                        published_at=pub,
                        media="巨潮资讯网",
                    )
                )
        return items


class PlaywrightSinaAdapter(BaseStockAdapter):
    """基于 Playwright 无头浏览器的新浪财经动态渲染个股情报适配器（无验证码拦截）。"""

    source_name = "sina_playwright"

    @staticmethod
    def _launch_browser(p):
        """优先使用 Playwright 自带 Chromium；若本机未下载则自动回退系统 Edge/Chrome。"""
        launch_args = ["--no-sandbox"]
        for kwargs in (
            {"headless": True, "args": launch_args},
            {"headless": True, "channel": "msedge", "args": launch_args},
            {"headless": True, "channel": "chrome", "args": launch_args},
        ):
            try:
                return p.chromium.launch(**kwargs)
            except Exception:
                continue
        raise RuntimeError("未找到可用的 Chromium / Edge / Chrome 浏览器，请先执行 playwright install chromium")

    def fetch(self, query: str, limit: int = 12, save_raw: Path | None = None) -> List[RawIntelItem]:
        q = query.strip()
        if not re.fullmatch(r"\d{6}", q):
            return []

        from playwright.sync_api import sync_playwright

        prefix = "sh" if q.startswith(("6", "5", "9")) else "sz"
        target_url = f"https://finance.sina.com.cn/realstock/company/{prefix}{q}/nc.shtml"
        raw_rows: list[dict] = []

        with sync_playwright() as p:
            browser = self._launch_browser(p)
            try:
                context = browser.new_context(
                    user_agent=self.headers["User-Agent"],
                    viewport={"width": 1280, "height": 800},
                    locale="zh-CN",
                )
                page = context.new_page()
                page.goto(target_url, wait_until="domcontentloaded", timeout=20000)
                page.wait_for_timeout(2000)

                raw_rows = page.evaluate(
                    """(maxCount) => {
                        const out = [];
                        const seen = new Set();
                        for (const a of document.querySelectorAll('a')) {
                            const href = a.getAttribute('href') || '';
                            const text = (a.textContent || '').replace(/\\s+/g, ' ').trim();
                            if (text.length < 10 || seen.has(href)) continue;
                            const isValid =
                                href.includes('vip.stock.finance.sina.com.cn/corp/view/') ||
                                href.includes('finance.sina.com.cn/stock/') ||
                                href.includes('cj.sina.com.cn/articles/');
                            if (!isValid || href.includes('stockradar')) continue;
                            seen.add(href);
                            out.push({ text, href, html: a.outerHTML });
                            if (out.length >= maxCount) break;
                        }
                        return out;
                    }""",
                    limit,
                )
            finally:
                browser.close()

        if save_raw is not None:
            save_raw.parent.mkdir(parents=True, exist_ok=True)
            save_raw.write_text(json.dumps(raw_rows, ensure_ascii=False, indent=2), encoding="utf-8")

        items: List[RawIntelItem] = []
        now_fallback = datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M")
        for r in raw_rows[:limit]:
            raw_text = str(r.get("text") or "").strip()
            m = re.match(r"^(\d{4}-\d{2}-\d{2})\s+(.*)$", raw_text)
            if m:
                pub = f"{m.group(1)} 09:00"
                title = m.group(2).strip()
            else:
                pub = now_fallback
                title = raw_text
            href = str(r.get("href") or target_url)
            if href.startswith("//"):
                href = "https:" + href
            raw_body = (
                f"<div class='sina-js-item'><p>【Playwright 动态抓取】{raw_text}</p>"
                f"<p>原始节点：{r.get('html', '')}</p></div>（文章来源：新浪财经动态页）"
            )
            items.append(
                RawIntelItem(
                    stock_code=q,
                    source=self.source_name,
                    title=title,
                    raw_content=raw_body,
                    url=href,
                    published_at=pub,
                    media="新浪财经 (Playwright)",
                )
            )
        return items


def main() -> int:
    # 兼容 Windows 终端 UTF-8 输出
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    query = sys.argv[1] if len(sys.argv) > 1 else "600519"
    sample_path = Path(__file__).resolve().parent / "sample_raw.json"

    adapter = EastMoneyNewsAdapter()
    print(f"[CP1] 正在从东方财富抓取真实场外资讯：query={query} ...")
    items = adapter.fetch(query, limit=15, save_raw=sample_path)

    if len(items) < 10 and re.fullmatch(r"\d{6}", query):
        print(f"[CP1] 东方财富返回 {len(items)} 条，补充抓取巨潮资讯官方公告...")
        cninfo = CninfoAnnouncementAdapter()
        items.extend(cninfo.fetch(query, limit=15 - len(items)))

    print(f"[CP1] 抓取成功！共获得 {len(items)} 条真实场外原文，原始响应已落盘：{sample_path}\n")
    for idx, item in enumerate(items, 1):
        preview = item.raw_content.replace("\n", " ")[:90]
        print(f"{idx:02d}. [{item.source}] {item.published_at} | {item.title}")
        print(f"    原文链接: {item.url}")
        print(f"    原始文本: {preview}...")

    # 同时保存解析后的原始结构化样本，便于排查
    parsed_path = Path(__file__).resolve().parent / "sample_parsed.json"
    parsed_path.write_text(
        json.dumps([asdict(x) for x in items], ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return 0 if len(items) >= 10 else 1


if __name__ == "__main__":
    raise SystemExit(main())
