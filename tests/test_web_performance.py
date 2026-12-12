import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import source_views as views


class WebPerformance(unittest.TestCase):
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
