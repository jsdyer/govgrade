"""Collect small, dated public series and render the source view offline."""
import json
import math
import os
import re
import time
from html.parser import HTMLParser
from datetime import date, datetime, timedelta, timezone
from html import escape
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]


class SourceError(ValueError):
    """A safe, public error message."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def google_error_category(body):
    """Only return fixed labels; provider messages can contain the request or project."""
    failure = body.get("error") if isinstance(body, dict) else None
    if not isinstance(failure, dict):
        return "No Google error details"
    reasons = {r.get("reason") for k in ("errors", "details")
               for r in (failure.get(k) or []) if isinstance(r, dict)}
    known = {
        "API_KEY_SERVICE_BLOCKED": "API restriction on key", "SERVICE_DISABLED": "API disabled for project",
        "accessNotConfigured": "API disabled for project", "API_KEY_HTTP_REFERRER_BLOCKED": "Referrer restriction",
        "API_KEY_IP_ADDRESS_BLOCKED": "IP restriction", "API_KEY_INVALID": "Invalid key",
        "dailyLimitExceeded": "Daily quota", "quotaExceeded": "Quota exceeded", "rateLimitExceeded": "Rate limit"}
    for reason, label in known.items():
        if reason in reasons:
            return label
    message = str(failure.get("message", "")).lower()
    for phrase, label in (("has not been used", "API disabled for project"), ("not enabled", "API disabled for project"),
                          ("is disabled", "API disabled for project"), ("are blocked", "API restriction on key"),
                          ("referer", "Referrer restriction"), ("quota", "Quota exceeded")):
        if phrase in message:
            return label
    if failure.get("status") == "PERMISSION_DENIED" or "forbidden" in reasons:
        return "Google denied permission"
    return "Google did not provide a specific cause"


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
        try:
            body = json.loads(exc.read(16000))
        except (ValueError, UnicodeError):
            body = {}
        detail = google_error_category(body)
        raise SourceError(f"HTTP {exc.code}" + (" · " + detail if detail else "")) from None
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


DIRECTORY = "https://www.canada.ca/en/government/dept.html"


class Departments(HTMLParser):
    """Read only the federal directory table. Never request the listed URLs."""
    def __init__(self):
        super().__init__()
        self.aliases = {}
        self.in_table = False
        self.host = None

    def handle_starttag(self, tag, attrs):
        if tag == "tbody":
            self.in_table = True
        if tag == "a" and self.in_table:
            link = dict(attrs).get("href") or ""
            if not link or link.startswith("#"):
                return
            parts = urlsplit(urljoin(DIRECTORY, link))
            if (parts.scheme == "https" and parts.hostname == parts.netloc.lower()
                    and re.fullmatch(r"(?:[a-z0-9][a-z0-9-]{0,62}\.)+ca", parts.hostname or "")):
                self.host = parts.hostname
                self.text = []

    def handle_data(self, text):
        if self.host:
            self.text.append(text)

    def handle_endtag(self, tag):
        if tag == "tbody":
            self.in_table = False
        if tag == "a" and self.host:
            name = " ".join("".join(self.text).split())
            if name and len(name) < 250:
                self.aliases.setdefault(self.host, []).append(name)
            self.host = None


def discover(prior, now):
    try:
        parser = Departments()
        parser.feed(request(DIRECTORY, xml=True).decode("utf-8"))
        if 60 <= len(parser.aliases) <= 300:
            return parser.aliases, now.isoformat(timespec="seconds")
    except (ValueError, OSError):
        pass
    print("::warning::Federal directory unavailable or incomplete. Retained previous names.")
    return prior.get("aliases", {}), prior.get("directory_checked")


def merge_tables(prior, incoming, checked, source):
    """Keep last-known series through outages. Replace a period only with a verified observation."""
    tables = {t["title"]: {**t, "checked": t.get("checked", prior["checked"])}
              for t in prior.get("tables", [])}
    keys = 2 if source == "crux" else 1
    for table in incoming:
        title = table["title"]
        old = tables.get(title, {}).get("rows", [])
        rows = {tuple(row[:keys]): row for row in old + table["rows"]}
        tables[title] = {**table, "rows": sorted(rows.values()), "checked": checked}
    return list(tables.values())


def crux(settings, key, now):
    result = []
    earliest = 0
    for host in settings["sites"]:
        # Leave headroom below the CrUX quota, including quick 404 responses.
        time.sleep(max(0, earliest - time.monotonic()))
        earliest = time.monotonic() + 0.5
        origin = "https://" + host
        try:
            data = request("https://chromeuxreport.googleapis.com/v1/records:queryHistoryRecord",
                           {"X-Goog-Api-Key": key}, body={"origin": origin, "formFactor": "PHONE",
                            "collectionPeriodCount": 40, "metrics": ["largest_contentful_paint"]})
        except SourceError as exc:
            if str(exc).startswith(("HTTP 404", "HTTP 400")):
                continue
            if str(exc).startswith(("HTTP 401", "HTTP 403", "HTTP 429")):
                raise
            print(f"::warning::CrUX temporary failure for {host}")
            continue
        try:
            rec = data["record"]
            if rec["key"]["origin"].rstrip("/") != origin.rstrip("/") or rec["key"]["formFactor"] != "PHONE":
                raise SourceError("unexpected CrUX origin or device")
            if "largest_contentful_paint" not in (rec.get("metrics") or {}):
                continue
            windows = rec["collectionPeriods"]
            values = rec["metrics"]["largest_contentful_paint"]["percentilesTimeseries"]["p75s"]
            rows = []
            for window, value in zip(windows, values, strict=True):
                if value in (None, "NaN"):
                    continue
                first, last = [date(**window[field]).isoformat() for field in ("firstDate", "lastDate")]
                ms = number(value)
                if ms < 0 or (date.fromisoformat(last) - date.fromisoformat(first)).days != 27:
                    raise SourceError("invalid CrUX observation")
                rows.append([first, last, ms])
            if rows:
                result.append({"title": origin.removeprefix("https://"), "note": "Phone visits, 75th percentile. Each row covers an overlapping 28-day period.",
                               "headers": ["From", "Through", "Largest Contentful Paint (ms)"], "rows": rows})
        except (ValueError, KeyError, TypeError, IndexError, AttributeError):
            print(f"::warning::Skipped an incomplete CrUX series for {host}. Prior dates retained.")
    return result


def pagespeed(settings, key, now):
    url = settings["lab_url"]
    raw = request("https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed",
                  params={"key": key, "url": url, "strategy": "mobile", "category": "performance",
                          "fields": "lighthouseResult(requestedUrl,fetchTime,runtimeError,categories(performance(score)),audits)"})
    run = raw["lighthouseResult"]
    if run.get("runtimeError") or run["requestedUrl"].rstrip("/") != url.rstrip("/"):
        raise SourceError("Lighthouse did not finish the requested test")
    score = number(run["categories"]["performance"]["score"])
    lcp = number(run["audits"]["largest-contentful-paint"]["numericValue"])
    if not 0 <= score <= 1 or lcp < 0:
        raise SourceError("unexpected Lighthouse metric")
    return [{"title": "Mobile lab test · " + url, "note": "Each row is a separate simulated mobile visit. Scores can vary between runs.",
             "headers": ["Test time (UTC)", "Performance score / 100", "Largest Contentful Paint (ms)"],
             "rows": [[run["fetchTime"][:19].replace("T", " "), round(score * 100), round(lcp)]]}]


READERS = {"crux": ("GOOGLE_WEB_PERF_API_KEY", crux), "pagespeed": ("GOOGLE_WEB_PERF_API_KEY", pagespeed)}

def latest_slot(now):
    """The most recent Sunday 07:43 UTC slot, including manual recovery runs."""
    slot = now.replace(hour=7, minute=43, second=0, microsecond=0)
    slot -= timedelta(days=(now.weekday() + 1) % 7)
    return slot if slot <= now else slot - timedelta(days=7)


def main():
    directory = ROOT / "web" / SECTION
    settings = json.loads((directory / "settings.json").read_text())
    destination = directory / "captures"
    destination.mkdir(exist_ok=True)
    now = datetime.now(timezone.utc)
    for source, (binding, reader) in READERS.items():
        target = destination / (source + ".json")
        prior = {}
        if target.exists():
            prior = json.loads(target.read_text())
            last = datetime.fromisoformat(prior["checked"])
            unchanged = source != "crux" or prior.get("configured") == sorted(settings["sites"])
            if unchanged and last >= latest_slot(now):
                print(f"{source}: retained current public capture")
                continue
        status_path = destination / (source + "-status.json")
        status = json.loads(status_path.read_text()) if status_path.exists() else {}
        if (status.get("error") and os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
                and now - datetime.fromisoformat(status["attempted"]) < timedelta(hours=12)):
            continue
        if not os.environ.get(binding):
            print(f"::warning::{source}: missing {binding}")
            continue
        try:
            sites = dict(settings["sites"])
            if source == "crux":
                aliases, directory_checked = discover(prior, now)
                for host, names in aliases.items():
                    sites.setdefault(host, [names[0] if len(names) == 1 else host, "Federal"])
            data = reader({**settings, "sites": sites}, os.environ[binding], now)
            if not data or not all(part.get("headers") and part.get("rows") for part in data):
                raise SourceError("no usable public rows")
        except SourceError as exc:
            error = str(exc)
        except (ValueError, TypeError, KeyError, IndexError, AttributeError, OSError) as exc:
            detail = f": {exc.args[0]}" if isinstance(exc, KeyError) and str(exc.args[0]).isidentifier() else ""
            error = f"unexpected {type(exc).__name__}{detail}"
        else:
            error = ""
        if error or status.get("error"):
            status_path.write_text(json.dumps({"attempted": now.isoformat(timespec="seconds"), "error": error}) + "\n")
        if error:
            print(f"::warning::{source}: {error}. Last good capture retained.")
            continue
        checked = now.isoformat(timespec="seconds")
        record = {"checked": checked, "source": source, "tables": merge_tables(prior, data, checked, source)}
        if source == "crux":
            record["configured"] = sorted(settings["sites"])
            record["origins"] = sorted(sites)
            record["sites"] = {**prior.get("sites", {}), **sites}
            record["aliases"] = aliases
            record["directory_checked"] = directory_checked
        pending = target.with_suffix(".tmp")
        pending.write_text(json.dumps(record, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
        pending.replace(target)
        print(f"{source}: verified {sum(len(t['rows']) for t in data)} public rows")


def tables(view, source):
    path = view / SECTION / "captures" / (source + ".json")
    state = path.with_name(source + "-status.json")
    attempt = json.loads(state.read_text()) if state.exists() else {}
    note = ""
    if attempt.get("error"):
        note = (f'<p class="datum">The source did not return a verified table on {escape(attempt["attempted"][:10])} UTC. '
                'The collector will retry.</p>')
    if not path.exists():
        return note or '<p class="datum">Awaiting the first verified capture.</p>' 
    record = json.loads(path.read_text())
    text = [note, f'<p class="datum">Source checked {escape(record["checked"][:10])} UTC</p>']
    for table in record["tables"]:
        text.append(f'<h2>{escape(table["title"])}</h2><p>{escape(table["note"])}</p>')
        text.append('<div class="data-scroll" tabindex="0" role="region" aria-label="Scrollable data table"><table><thead><tr>')
        for header in table["headers"]:
            text.append(f'<th scope="col">{escape(header)}</th>')
        text.append("</tr></thead><tbody>")
        for row in reversed(table["rows"]):
            text.append("<tr>")
            for i, value in enumerate(row):
                label = escape(str(value)) if value is not None else "Unavailable"
                text.append(f'<th scope="row">{label}</th>' if i == 0 else f"<td>{label}</td>")
            text.append("</tr>")
        text.append("</tbody></table></div>")
    return "".join(text)


def publish_views(site):
    directory = site / SECTION / "captures"
    if directory.exists():
        dates = {}
        for source in READERS:
            saved = directory / (source + ".json")
            if saved.exists():
                dates[source] = json.loads(saved.read_text())["checked"]
        (directory / "freshness.json").write_text(json.dumps(dates) + "\n")
    for page in (site / SECTION).rglob("index.html"):
        html = page.read_text()
        for source in READERS:
            marker = f"<!-- capture:{source} -->"
            if marker in html:
                html = html.replace(marker, tables(site, source))
        page.write_text(html)


if __name__ == "__main__":
    main()
