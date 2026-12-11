"""Start DeepTutor using the OpenAI key in the local Excel file. Never prints the key."""

from __future__ import annotations

import os
import subprocess
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
XLSX = HERE.parents[1] / "API_KEY (2).xlsx"
HOME = HERE / "runtime"
PYTHON = HERE / ".venv" / "Scripts" / "python.exe"
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def cell_text(shared: list[str], cell: ET.Element) -> str:
    value = cell.find("m:v", NS)
    if value is None or value.text is None:
        return ""
    if cell.attrib.get("t") == "s":
        return shared[int(value.text)]
    return value.text


def openai_key() -> str:
    with zipfile.ZipFile(XLSX) as book:
        shared_root = ET.fromstring(book.read("xl/sharedStrings.xml"))
        shared = [
            "".join(
                node.text or ""
                for node in item.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")
            )
            for item in shared_root.findall("m:si", NS)
        ]
        sheet = ET.fromstring(book.read("xl/worksheets/sheet1.xml"))
    rows: dict[str, dict[str, str]] = {}
    for cell in sheet.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}c"):
        ref = cell.attrib.get("r", "")
        col = "".join(ch for ch in ref if ch.isalpha())
        row = "".join(ch for ch in ref if ch.isdigit())
        rows.setdefault(row, {})[col] = cell_text(shared, cell)
    for row in rows.values():
        provider = row.get("B", "")
        key = row.get("A", "").strip()
        if provider == "Open_AI" and key.startswith("sk-"):
            return key
    raise SystemExit("OpenAI key was not found in the Excel file.")


def run(args: list[str], env: dict[str, str]) -> None:
    completed = subprocess.run(
        [str(PYTHON), "-m", "deeptutor", *args],
        env=env,
        text=True,
        capture_output=True,
    )
    redacted_out = redact(completed.stdout)
    redacted_err = redact(completed.stderr)
    if redacted_out:
        print(redacted_out)
    if redacted_err:
        print(redacted_err, file=sys.stderr)
    if completed.returncode != 0:
        raise SystemExit(completed.returncode)


def redact(text: str) -> str:
    lines = []
    for line in text.splitlines():
        if "sk-" in line:
            lines.append("[redacted]")
        else:
            lines.append(line)
    return "\n".join(lines)


def main() -> None:
    env = os.environ.copy()
    env["OPENAI_API_KEY"] = openai_key()
    env["DEEPTUTOR_HOME"] = str(HOME)
    HOME.mkdir(parents=True, exist_ok=True)
    run(["init", "--non-interactive", "--home", str(HOME)], env)
    run(["config", "apply", str(HERE / "setup.json"), "--home", str(HOME)], env)
    print("DeepTutor configured. Starting on 127.0.0.1:8001")
    os.chdir(HOME)
    raise SystemExit(
        subprocess.call(
            [str(PYTHON), "-m", "deeptutor", "serve", "--host", "127.0.0.1", "--port", "8001"],
            env=env,
        )
    )


if __name__ == "__main__":
    main()
