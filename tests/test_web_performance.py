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
