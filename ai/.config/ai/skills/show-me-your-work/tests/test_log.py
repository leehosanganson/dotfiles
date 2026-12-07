import re
import subprocess
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "log.sh"
HEADER = "ts\tphase\tdecision\twhy\tevidence\tresult"


class LogTests(unittest.TestCase):
    def log(self, logfile, *cells):
        return subprocess.run(
            ["bash", str(SCRIPT), str(logfile), *cells],
            capture_output=True,
            text=True,
        )

    def rows(self, logfile):
        return [line.split("\t") for line in logfile.read_text().splitlines()]

    def test_first_row_writes_header_and_timestamp(self):
        with tempfile.TemporaryDirectory() as directory:
            logfile = Path(directory) / ".audit" / "task.tsv"
            result = self.log(logfile, "frame", "set predicate", "need a check", "plan.md:3", "open")
            self.assertEqual(result.returncode, 0, result.stderr)
            lines = logfile.read_text().splitlines()
            self.assertEqual(lines[0], HEADER)
            row = lines[1].split("\t")
            self.assertEqual(len(row), 6)
            self.assertRegex(row[0], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
            self.assertEqual(row[1:], ["frame", "set predicate", "need a check", "plan.md:3", "open"])

    def test_appends_without_repeating_header(self):
        with tempfile.TemporaryDirectory() as directory:
            logfile = Path(directory) / "decisions.tsv"
            self.log(logfile, "a", "b", "c", "d", "e")
            self.log(logfile, "f", "g", "h", "i", "j")
            rows = self.rows(logfile)
            self.assertEqual(len(rows), 3)
            self.assertEqual([r[1] for r in rows[1:]], ["a", "f"])

    def test_cells_stay_single_line_and_formula_safe(self):
        with tempfile.TemporaryDirectory() as directory:
            logfile = Path(directory) / "decisions.tsv"
            self.log(logfile, "unit\t1", "line one\nline two", "=SUM(A1)", "-rf", "@x")
            row = self.rows(logfile)[1]
            self.assertEqual(len(row), 6)
            self.assertEqual(row[1], "unit 1")
            self.assertEqual(row[2], "line one line two")
            self.assertEqual(row[3:], ["'=SUM(A1)", "'-rf", "'@x"])
            self.assertFalse(re.search(r"[\r\n]", "".join(row)))

    def test_rejects_wrong_argument_count(self):
        with tempfile.TemporaryDirectory() as directory:
            logfile = Path(directory) / "decisions.tsv"
            result = self.log(logfile, "only", "three", "cells")
            self.assertEqual(result.returncode, 2)
            self.assertFalse(logfile.exists())


if __name__ == "__main__":
    unittest.main()
