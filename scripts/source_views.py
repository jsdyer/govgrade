"""Collect small, dated public series and render the source view offline."""
import json
import math
import os
from datetime import date, datetime, timedelta, timezone
from html import escape
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]


class SourceError(ValueError):
    """A safe, public error message."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(url, headers=None, params=None, body=None, xml=False):
    if params:
        url += "?" + urlencode(params)
    headers = {"User-Agent": "CoolCode source collection (+https://coolcode.ca/)", **(headers or {})}
    data = None if body is None else json.dumps(body).encode()
    if data is not None:
        headers["Content-Type"] = "application/json"
    try:
        with build_opener(NoRedirect).open(Request(url, headers=headers, data=data), timeout=75) as response:
            raw = response.read(6_000_001)
    except HTTPError as exc:
        raise SourceError(f"HTTP {exc.code}") from None
    except (OSError, URLError):
        raise SourceError("connection unavailable") from None
    if not raw or len(raw) > 6_000_000:
        raise SourceError("empty or oversized response")
    if xml:
        return raw
    try:
        return json.loads(raw)
    except ValueError:
        raise SourceError("response was not JSON") from None


def number(value):
    try:
        if value is None or isinstance(value, bool):
            raise ValueError
        result = float(value)
        if not math.isfinite(result):
            raise ValueError
        return int(result) if result.is_integer() else result
    except (ValueError, TypeError):
        raise SourceError("unexpected numeric field") from None

SECTION = "performance"


def crux(settings, key, now):
    result = []
    for origin in settings["origins"]:
        try:
            data = request("https://chromeuxreport.googleapis.com/v1/records:queryHistoryRecord",
                           {"X-Goog-Api-Key": key}, body={"origin": origin, "formFactor": "PHONE",
                            "metrics": ["largest_contentful_paint"]})
        except SourceError as exc:
            if str(exc) == "HTTP 404":
                continue
            raise
        rec = data["record"]
        if rec["key"]["origin"].rstrip("/") != origin.rstrip("/") or rec["key"]["formFactor"] != "PHONE":
            raise SourceError("unexpected CrUX origin or device")
        windows = rec["collectionPeriods"]
        values = rec["metrics"]["largest_contentful_paint"]["percentilesTimeseries"]["p75s"]
        rows = []
        for window, value in list(zip(windows, values, strict=True))[-8:]:
            if value in (None, "NaN"):
                continue
            first, last = [date(**window[field]).isoformat() for field in ("firstDate", "lastDate")]
            ms = number(value)
            if ms < 0 or first > last:
                raise SourceError("invalid CrUX observation")
            rows.append([first, last, ms])
        if rows:
            result.append({"title": origin.removeprefix("https://"), "note": "Phone visits, 75th percentile. Each row covers an overlapping 28-day period.",
                           "headers": ["From", "Through", "Largest Contentful Paint (ms)"], "rows": rows})
    return result


def pagespeed(settings, key, now):
    url = settings["lab_url"]
    raw = request("https://www.googleapis.com/pagespeedonline/v5/runPagespeed", {"X-Goog-Api-Key": key},
                  {"url": url, "strategy": "mobile", "category": "performance"})
    run = raw["lighthouseResult"]
    if run.get("runtimeError") or run["requestedUrl"].rstrip("/") != url.rstrip("/"):
        raise SourceError("Lighthouse did not finish the requested test")
    score = number(run["categories"]["performance"]["score"])
    lcp = number(run["audits"]["largest-contentful-paint"]["numericValue"])
    if not 0 <= score <= 1 or lcp < 0:
        raise SourceError("unexpected Lighthouse metric")
    return [{"title": "Mobile lab test · " + url, "note": "One Google Lighthouse run under simulated mobile conditions. Scores can vary between runs.",
             "headers": ["Test time (UTC)", "Performance score / 100", "Largest Contentful Paint (ms)"],
             "rows": [[run["fetchTime"][:19].replace("T", " "), round(score * 100), round(lcp)]]}]


READERS = {"crux": ("GOOGLE_WEB_PERF_API_KEY", crux, 7), "pagespeed": ("GOOGLE_WEB_PERF_API_KEY", pagespeed, 7)}

def main():
    directory = ROOT / "web" / SECTION
    settings = json.loads((directory / "settings.json").read_text())
    destination = directory / "captures"
    destination.mkdir(exist_ok=True)
    now = datetime.now(timezone.utc)
    for source, (binding, reader, interval) in READERS.items():
        target = destination / (source + ".json")
        if target.exists():
            prior = json.loads(target.read_text())
            if now - datetime.fromisoformat(prior["checked"]) < timedelta(days=interval):
                print(f"{source}: retained current public capture")
                continue
        if not os.environ.get(binding):
            print(f"::warning::{source}: missing {binding}")
            continue
        try:
            data = reader(settings, os.environ[binding], now)
            if not data or not all(part.get("headers") and part.get("rows") for part in data):
                raise SourceError("no usable public rows")
        except SourceError as exc:
            print(f"::warning::{source}: {exc}. Last good capture retained.")
            continue
        except (ValueError, TypeError, KeyError, IndexError, AttributeError, OSError) as exc:
            detail = f": {exc.args[0]}" if isinstance(exc, KeyError) and str(exc.args[0]).isidentifier() else ""
            print(f"::warning::{source}: unexpected {type(exc).__name__}{detail}. Last good capture retained.")
            continue
        record = {"checked": now.isoformat(timespec="seconds"), "source": source, "tables": data}
        pending = target.with_suffix(".tmp")
        pending.write_text(json.dumps(record, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
        pending.replace(target)
        print(f"{source}: verified {sum(len(t['rows']) for t in data)} public rows")


def tables(view, source):
    path = view / SECTION / "captures" / (source + ".json")
    if not path.exists():
        return '<p class="datum">Awaiting the first verified capture.</p>'
    record = json.loads(path.read_text())
    text = [f'<p class="datum">Source checked {escape(record["checked"][:10])} UTC</p>']
    for table in record["tables"]:
        text.append(f'<h2>{escape(table["title"])}</h2><p>{escape(table["note"])}</p>')
        text.append('<div class="data-scroll" tabindex="0" role="region" aria-label="Scrollable data table"><table><thead><tr>')
        for header in table["headers"]:
            text.append(f'<th scope="col">{escape(header)}</th>')
        text.append("</tr></thead><tbody>")
        for row in table["rows"]:
            text.append("<tr>")
            for i, value in enumerate(row):
                label = escape(str(value)) if value is not None else "Unavailable"
                text.append(f'<th scope="row">{label}</th>' if i == 0 else f"<td>{label}</td>")
            text.append("</tr>")
        text.append("</tbody></table></div>")
    return "".join(text)


def publish_views(site):
    for page in (site / SECTION).rglob("index.html"):
        html = page.read_text()
        for source in READERS:
            marker = f"<!-- capture:{source} -->"
            if marker in html:
                html = html.replace(marker, tables(site, source))
        page.write_text(html)


if __name__ == "__main__":
    main()
