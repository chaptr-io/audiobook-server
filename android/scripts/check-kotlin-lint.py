#!/usr/bin/env python3
"""Lightweight Kotlin lint check: fails on unused explicit imports in android/app/src/main/java."""

from __future__ import annotations

import glob
import os
import re
import sys

IMPLICIT_OPERATOR_IMPORTS = {
    "getValue",
    "setValue",
    "provideDelegate",
    "plus",
    "minus",
    "times",
    "div",
    "rem",
    "rangeTo",
    "contains",
    "iterator",
    "component1",
    "component2",
    "component3",
    "component4",
    "dp",
    "sp",
    "em",
    "px",
}


def main() -> int:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    pattern = os.path.join(root, "app", "src", "main", "java", "**", "*.kt")
    issues: list[str] = []

    for path in sorted(glob.glob(pattern, recursive=True)):
        with open(path, "r", encoding="utf-8") as f:
            lines = f.readlines()

        import_indices: list[int] = []
        body_lines: list[str] = []
        for idx, line in enumerate(lines):
            stripped = line.strip()
            if stripped.startswith("import ") and not stripped.endswith(".*"):
                import_indices.append(idx)
            else:
                body_lines.append(line)

        if not import_indices:
            continue

        body = "".join(body_lines)
        rel_path = os.path.relpath(path, os.path.dirname(root))
        for idx in import_indices:
            stripped = lines[idx].strip()
            m = re.match(r"^import\s+[\w.`]+(?:\s+as\s+(`?[\w]+`?))?$", stripped)
            if not m:
                continue
            sym = m.group(1).strip("`") if m.group(1) else stripped.split(".")[-1].strip("`")
            if sym in IMPLICIT_OPERATOR_IMPORTS:
                continue
            if not re.search(rf"\b{re.escape(sym)}\b", body):
                issues.append(f"{rel_path}:{idx + 1}: unused import '{stripped}'")

    if issues:
        print(f"Found {len(issues)} unused Kotlin import(s):", file=sys.stderr)
        for item in issues[:50]:
            print(f"  {item}", file=sys.stderr)
        if len(issues) > 50:
            print(f"  ... and {len(issues) - 50} more", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
