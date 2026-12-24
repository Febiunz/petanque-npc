import importlib.util
from datetime import date
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("audit", Path(__file__).with_name("audit-official-npc.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


def fixture_html(adjusted="", scores=("9", "22", "93", "116")):
    cells = ["100106", adjusted, "Le Biberon 1", "CdP Les Cailloux 1", *scores,
             '<a href="https://www.nlpetanque.nl/NPC/2026-2027/Uitslagen/100106.xlsx">klik hier</a>']
    return ('<table><tr><td colspan="4"><b>2. ZATERDAG 3 OKTOBER</b></td></tr><tr>'
            + "".join(f"<td>{value}</td>" for value in cells) + "</tr></table>")


def workbook_sheet():
    values = {
        "A7": "wedstrijd", "D7": 100106, "G7": "datum", "J7": date(2026, 10, 3),
        "A11": "Le Biberon 1", "G11": "CdP Les Cailloux 1",
        "A16": "tête", "A38": "doublette", "A62": "triplette",
        "M17": "uitslag", "P17": "punten", "P13": 31, "Q13": 0, "M13": 143, "N13": 0,
    }
    for _, row, _, _ in audit.SLOTS:
        values[f"M{row}"] = 13
        values[f"N{row}"] = 0

    class Sheet:
        title = "3. Digitaal wedstrijdformulier"

        def __getitem__(self, key):
            return SimpleNamespace(value=values.get(key))

        def cell(self, row, col):
            return self[f"{chr(ord('A') + col - 1)}{row}"]

    return Sheet(), values


class OfficialPageTests(unittest.TestCase):
    def parse(self, html):
        return audit.parse_page(html, "1001", audit.PAGES["1001"])

    def test_adjusted_date_does_not_shift_teams_or_exclude_a_published_result(self):
        for adjusted in ("", "21-11-2026"):
            row, = self.parse(fixture_html(adjusted))
            self.assertEqual(row["home"], "Le Biberon 1")
            self.assertEqual(row["away"], "CdP Les Cailloux 1")
            self.assertTrue(row["published"])
            self.assertEqual(row["totals"], [9, 22, 93, 116])
            self.assertEqual(row["roundDate"], "2026-10-03")
            self.assertEqual(row["adjustedDate"], "2026-11-21" if adjusted else None)

    def test_empty_and_zero_scores_are_distinct(self):
        row, = self.parse(fixture_html(scores=("", "", "", "")))
        self.assertFalse(row["published"])
        row, = self.parse(fixture_html(scores=("0", "31", "86", "143")))
        self.assertTrue(row["published"])
        self.assertEqual(row["totals"][0], 0)

    def test_next_year_and_single_digit_adjusted_dates(self):
        row, = self.parse(fixture_html("13-3-2027").replace("2. ZATERDAG 3 OKTOBER", "14. ZATERDAG 3 APRIL"))
        self.assertEqual(row["roundDate"], "2027-04-03")
        self.assertEqual(row["adjustedDate"], "2027-03-13")

    def test_duplicates_partial_totals_bad_dates_and_missing_links_fail_closed(self):
        for html in [
            fixture_html() + fixture_html(),
            fixture_html(scores=("9", "", "93", "116")),
            fixture_html("31-2-2027"),
            fixture_html().replace("100106.xlsx", "100107.xlsx"),
            "<html>temporarily unavailable</html>",
        ]:
            with self.subTest(html=html), self.assertRaises((ValueError, KeyError)):
                self.parse(html)

    def test_untrusted_downloads_and_redirects_are_rejected(self):
        for url in ["http://nlpetanque.nl/a.xlsx", "https://example.com/a.xlsx",
                    "https://nlpetanque.nl:444/a.xlsx", "https://user:pass@nlpetanque.nl/a.xlsx"]:
            with self.assertRaises(ValueError):
                audit.official_url(url)

    def test_published_workbook_404_is_reported_without_reading_workbook(self):
        page = fixture_html("21-11-2026").encode()
        responses = [
            {"status": 200, "body": page},
            {"status": 404, "body": b""},
            {"status": 200, "body": page},
        ]
        with patch.object(audit, "PAGES", {"1001": audit.PAGES["1001"]}), \
                patch.object(audit, "download", side_effect=responses), \
                patch.dict("sys.modules", {"openpyxl": type("Openpyxl", (), {"__version__": "3.1.5"})}):
            row, = audit.audit()["pools"]["1001"]["fixtures"]
        self.assertTrue(row["published"])
        self.assertEqual(row["totals"], [9, 22, 93, 116])
        self.assertEqual(row["workbookStatus"], 404)
        self.assertNotIn("workbook", row)

    def test_page_change_during_download_invalidates_snapshot(self):
        responses = [
            {"status": 200, "body": fixture_html(scores=("", "", "", "")).encode()},
            {"status": 404, "body": b""},
            {"status": 200, "body": fixture_html().encode()},
        ]
        with patch.object(audit, "PAGES", {"1001": audit.PAGES["1001"]}), \
                patch.object(audit, "download", side_effect=responses), \
                patch.dict("sys.modules", {"openpyxl": type("Openpyxl", (), {"__version__": "3.1.5"})}):
            with self.assertRaisesRegex(ValueError, "page changed during audit"):
                audit.audit()

    def test_complete_workbook_without_page_totals_is_verified(self):
        sheet, values = workbook_sheet()
        document = [sheet]
        document = type("Document", (list,), {"close": lambda self: None})(document)
        openpyxl = SimpleNamespace(__version__="3.1.5", load_workbook=lambda *args, **kwargs: document)
        page = fixture_html(scores=("", "", "", "")).encode()
        responses = [
            {"status": 200, "body": page},
            {"status": 200, "body": b"workbook", "url": "https://nlpetanque.nl/100106.xlsx"},
            {"status": 200, "body": page},
        ]
        with patch.object(audit, "PAGES", {"1001": audit.PAGES["1001"]}), \
                patch.object(audit, "download", side_effect=responses), \
                patch.dict("sys.modules", {"openpyxl": openpyxl}):
            row, = audit.audit()["pools"]["1001"]["fixtures"]
        self.assertFalse(row["published"])
        self.assertIsNone(row["totals"])
        self.assertEqual(len(row["workbook"]["games"]), 11)

        fixture, = self.parse(fixture_html(scores=("", "", "", "")))
        values["M18"] = None
        with self.assertRaisesRegex(ValueError, "Invalid/incomplete workbook game"):
            audit.parse_sheet(sheet, fixture)
        values["M18"] = 13
        values["P13"] = 30
        with self.assertRaisesRegex(ValueError, "totals disagree"):
            audit.parse_sheet(sheet, fixture)
        fixture["totals"] = None
        fixture["adjustedDate"] = "2026-12-13"
        values["P13"] = 31
        self.assertEqual(audit.parse_sheet(sheet, fixture)["date"], "2026-10-03")
        fixture["adjustedDate"] = None
        fixture["totals"] = [30, 1, 143, 0]
        with self.assertRaisesRegex(ValueError, "totals disagree"):
            audit.parse_sheet(sheet, fixture)


if __name__ == "__main__":
    unittest.main()
