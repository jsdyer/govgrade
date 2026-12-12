import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import source_views as views


class WebPerformance(unittest.TestCase):
    def test_google_errors_report_only_a_fixed_category(self):
        self.assertEqual(views.google_error_category({"error": {"details": [{"reason": "API_KEY_SERVICE_BLOCKED"}]}}),
                         "API restriction on key")
        self.assertEqual(views.google_error_category({"error": {"message": "Pagespeed has not been used in project EXAMPLE."}}),
                         "API disabled for project")
        self.assertEqual(views.google_error_category({"not_google": "a private value"}), "No Google error details")

    def test_lab_score_and_field_coverage_are_distinct(self):
        url = "https://example.org/"
        run = {"requestedUrl": url, "fetchTime": "2026-01-08T02:00:00Z", "categories": {"performance": {"score": 0.81}},
               "audits": {"largest-contentful-paint": {"numericValue": 1850.6}}}
        with patch.object(views, "request", return_value={"lighthouseResult": run}):
            table, = views.pagespeed({"lab_url": url}, "fixture", datetime.now(timezone.utc))
        self.assertEqual(table["rows"][0][1:], [81, 1851])
        run["runtimeError"] = {"code": "NO_FCP"}
        with patch.object(views, "request", return_value={"lighthouseResult": run}):
            with self.assertRaises(views.SourceError):
                views.pagespeed({"lab_url": url}, "fixture", datetime.now(timezone.utc))

    def test_style_reference_in_nested_performance_page(self):
        import tempfile
        from build import fingerprint_assets
        with tempfile.TemporaryDirectory() as tmp:
            stage = Path(tmp)
            for name in ('model.mjs', 'shared.mjs', 'app.mjs', 'style.css'):
                (stage/name).write_text('')
            sub = stage/'performance/index.html'
            sub.parent.mkdir()
            sub.write_text('<link href="../style.css">')
            fingerprint_assets(stage, './style.css')
            self.assertTrue((sub.parent/sub.read_text().split('"')[1]).is_file())

    def test_federal_discovery_is_site_wide_and_limited_to_public_ca_links(self):
        parser = views.Departments()
        parser.feed('<a href="https://ignore.ca/">Navigation</a><table><tbody>'
                    '<a href="/first">One &amp; <em>Two</em></a><a href="/second">Three</a>'
                    '<a href="https://visitor:password@bad.ca">No</a><a href="https://bad.ca.com/">No</a>'
                    '<a href="https://test.gc.ca/a?q=1">Test</a></tbody></table>')
        self.assertEqual(parser.aliases, {"www.canada.ca": ["One & Two", "Three"], "test.gc.ca": ["Test"]})

    def test_rolling_backfill_keeps_older_records_and_missing_hosts(self):
        prior = {"checked": "old", "tables": [{"title": "a", "rows": [[n, n+27, 123] for n in range(40)]},
                                              {"title": "b", "rows": [[1, 28, 900]]}]}
        incoming = [{"title": "a", "rows": [[n, n+27, 345] for n in range(1, 41)]}]
        a, b = views.merge_tables(prior, incoming, "new", "crux")
        self.assertEqual(len(a["rows"]), 41)
        self.assertEqual(a["rows"][:2], [[0, 27, 123], [1, 28, 345]])
        self.assertEqual(b["checked"], "old")
        self.assertEqual(b["rows"], prior["tables"][1]["rows"])
        prior = {"checked": "old", "tables": [{"title": "lab", "rows": [["day1", 54, 1500]]}]}
        lab, = views.merge_tables(prior, [{"title": "lab", "rows": [["day1", 64, 1300], ["day2", 68, 1200]]}],
                                  "new", "pagespeed")
        self.assertEqual(lab["rows"], [["day1", 64, 1300], ["day2", 68, 1200]])

    def test_request_full_history_and_skip_unavailable_dates(self):
        period = {"firstDate": {"year": 2026, "month": 1, "day": 1}, "lastDate": {"year": 2026, "month": 1, "day": 28}}
        result = {"record": {"key": {"origin": "https://example.ca", "formFactor": "PHONE"},
                             "collectionPeriods": [period] * 10, "metrics": {
                                 "largest_contentful_paint": {"percentilesTimeseries": {"p75s": [123]*9 + [None]}}}}}
        with patch.object(views, "request", return_value=result) as req:
            table, = views.crux({"sites": ["example.ca"]}, "fixture", datetime.now(timezone.utc))
        self.assertEqual(req.call_args.kwargs["body"]["collectionPeriodCount"], 40)
        self.assertEqual(len(table["rows"]), 9)

    def test_valid_origin_without_phone_metric_has_no_reading(self):
        result = {"record": {"key": {"origin": "https://example.ca", "formFactor": "PHONE"}}}
        with patch.object(views, "request", return_value=result):
            self.assertEqual(views.crux({"sites": ["example.ca"]}, "fixture", datetime.now(timezone.utc)), [])

    def test_a_late_last_run_does_not_make_a_weekly_retry_skip_its_slot(self):
        last = datetime.fromisoformat("2026-12-06T08:03:00+00:00")
        sunday = datetime.fromisoformat("2026-12-13T07:43:00+00:00")
        self.assertEqual(views.latest_slot(sunday), sunday)
        self.assertLess(last, views.latest_slot(sunday))
        self.assertGreaterEqual(last, views.latest_slot(sunday-views.timedelta(minutes=1)))
        self.assertEqual(views.latest_slot(sunday+views.timedelta(days=1)), sunday)
