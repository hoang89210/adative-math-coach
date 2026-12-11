"""Create the Pythagoras partner if needed and send one sheet question.

Prints status codes and a short redacted result. Never prints secrets.
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8001"
PARTNER = "pythagoras-mentor"
SOUL = (
    "You are a mentor for one attached study sheet. "
    "Use only that document. Do not use web search, research, or long-term memory. "
    "Cite one exact short quote from the sheet in double quotes. "
    "If the sheet does not contain the answer, say so. "
    "Do not solve the practice step for the student."
)
SHEET = """# Equivalent fractions

A fraction stays the same when you multiply the numerator and the denominator by the same number.

Worked example: 1/2 equals 2/4 because both the numerator and the denominator were multiplied by 2.

Common mistake: adding the same number to the top and the bottom does not keep the fraction equal.
"""


def call(method: str, url: str, body: dict | None = None, timeout: int = 30) -> tuple[int, str]:
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", errors="replace")


def main() -> None:
    status, body = call("GET", f"{BASE}/api/partners/{PARTNER}")
    print(f"get_partner={status}")
    if status == 404:
        status, body = call(
            "POST",
            f"{BASE}/api/partners",
            {
                "partner_id": PARTNER,
                "name": "Pythagoras Mentor",
                "description": "Answers only from the attached study sheet.",
                "soul": {"source": "custom", "content": SOUL},
                "enabled_tools": [],
                "builtin_tools": [],
                "mcp_tools": [],
                "start": True,
            },
            timeout=60,
        )
        print(f"create_partner={status} body={body[:240].replace(chr(10), ' ')}")
        if status not in (200, 201):
            raise SystemExit(1)
    elif status != 200:
        print(body[:240].replace("\n", " "))
        raise SystemExit(1)

    import base64

    status, body = call(
        "POST",
        f"{BASE}/api/partners/{PARTNER}/chat",
        {
            "content": "What keeps a fraction the same? Quote the sheet.",
            "attachments": [
                {
                    "type": "file",
                    "filename": "study-sheet.md",
                    "mime_type": "text/markdown",
                    "base64": base64.b64encode(SHEET.encode("utf-8")).decode("ascii"),
                }
            ],
        },
        timeout=180,
    )
    print(f"chat={status}")
    if status != 200:
        print(body[:400].replace("\n", " "))
        raise SystemExit(1)
    answer = str(json.loads(body).get("content") or "")
    quote = "multiply the numerator and the denominator by the same number"
    print(f"answer_len={len(answer)} cited={quote in answer.lower()}")
    print("answer_preview=" + answer[:280].replace("\n", " "))


if __name__ == "__main__":
    main()
