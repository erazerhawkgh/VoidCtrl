#!/usr/bin/env python3
"""Build the VoidCtrl fixture library from QLC+ .qxf fixture definitions.

Usage:
  python3 scripts/build-fixture-library.py /path/to/qlcplus/resources/fixtures

The fixture definitions come from Q Light Controller Plus (Apache-2.0).
Each mode keeps the exact DMX channel order of the source file.
"""

from __future__ import annotations

import glob
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from collections import Counter

NS = {"q": "http://www.qlcplus.org/FixtureDefinition"}
MAX_CHANNELS = 64
EXCLUDED_TYPES = {"Hazer", "Smoke", "Fan"}

PRESET_ROLES = {
    "IntensityDimmer": "dimmer",
    "IntensityMasterDimmer": "dimmer",
    "IntensityRed": "red",
    "IntensityGreen": "green",
    "IntensityBlue": "blue",
    "IntensityWhite": "white",
    "IntensityAmber": "amber",
    "IntensityUV": "uv",
    "IntensityCyan": "cyan",
    "IntensityMagenta": "magenta",
    "IntensityYellow": "yellow",
    "PositionPan": "pan",
    "PositionPanFine": "panFine",
    "PositionTilt": "tilt",
    "PositionTiltFine": "tiltFine",
    "BeamZoomSmallBig": "zoom",
    "BeamZoomBigSmall": "zoom",
    "ShutterStrobeSlowFast": "shutter",
    "ShutterStrobeFastSlow": "shutter",
}

PRIMARY_ROLES = {
    "dimmer",
    "red",
    "green",
    "blue",
    "white",
    "amber",
    "uv",
    "warmWhite",
    "coldWhite",
    "cyan",
    "magenta",
    "yellow",
}

NON_COLOR_WORDS = re.compile(
    r"\b(wheel|macro|macros|preset|presets|effect|effects|mode|colour|color|temperature|balance|cto|ctb|ctc|"
    r"strobe|shutter|speed|duration|program|programs|auto|time|rate|select|selection|calibration)\b"
)


def normalize(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def map_role(name: str, preset: str) -> str:
    if preset:
        return PRESET_ROLES.get(preset, "unused")

    n = normalize(name)
    if "fine" in n:
        if re.search(r"\bpan\b", n):
            return "panFine"
        if re.search(r"\btilt\b", n):
            return "tiltFine"
        return "unused"

    if re.search(r"\b(warm|cold|cool)\s*white\b", n):
        return "warmWhite" if "warm" in n else "coldWhite"

    if re.search(r"\b(red|green|blue|white|amber|uv|ultraviolet|cyan|magenta|yellow)\b", n):
        if NON_COLOR_WORDS.search(n):
            return "unused"
        if re.search(r"\bred\b", n):
            return "red"
        if re.search(r"\bgreen\b", n):
            return "green"
        if re.search(r"\bblue\b", n):
            return "blue"
        if "ultraviolet" in n or re.search(r"\buv\b", n):
            return "uv"
        if re.search(r"\bamber\b", n):
            return "amber"
        if re.search(r"\bcyan\b", n):
            return "cyan"
        if re.search(r"\bmagenta\b", n):
            return "magenta"
        if re.search(r"\byellow\b", n):
            return "yellow"
        if re.search(r"\bwhite\b", n):
            return "white"

    if re.search(r"\b(pan|tilt)\b.*\b(speed|time|macro|macros|mode|effect|effects)\b", n):
        return "unused"
    if re.search(r"\bpan\b", n):
        return "pan"
    if re.search(r"\btilt\b", n):
        return "tilt"

    if "strobe" in n or "shutter" in n:
        if re.search(r"\b(duration|speed|frequency|mode|curve|effect|effects|time|rate)\b", n):
            return "unused"
        return "shutter"

    if re.search(r"\b(speed|mode|curve|curves|time|delay|response|effect|effects)\b", n):
        return "unused"
    if re.match(r"^(dimmer\s+master|master\s+dimmer|dimmer|dim|dimming|intensity)(\s+[a-z0-9]+)?$", n):
        return "dimmer"

    if re.match(r"^(zoom|beam\s+angle)(\s+[a-z0-9]+)?$", n):
        return "zoom"

    if any(part in n for part in ("color wheel", "colour wheel", "colorwheel", "colourwheel")):
        return "colorWheel"
    if re.match(r"^(colou?rs?|colou?r)(\s+[a-z0-9]+)?$", n):
        return "colorWheel"

    return "unused"


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    return slug or "fixture"


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python3 scripts/build-fixture-library.py <qlcplus resources/fixtures dir> [out.json]")
        return 2
    fixtures_dir = os.path.abspath(sys.argv[1])
    out_path = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "..", "src", "dmx", "fixture-library.json"))
    files = sorted(glob.glob(os.path.join(fixtures_dir, "**", "*.qxf"), recursive=True))
    if not files:
        print(f"No .qxf files found in {fixtures_dir}", file=sys.stderr)
        return 1

    used_ids: set[str] = set()
    fixtures = []
    role_counts: Counter[str] = Counter()
    skipped_modes = 0

    for path in files:
        try:
            root = ET.parse(path).getroot()
        except ET.ParseError:
            continue
        manufacturer = (root.findtext("q:Manufacturer", namespaces=NS) or "").strip()
        model = (root.findtext("q:Model", namespaces=NS) or "").strip()
        fixture_type = (root.findtext("q:Type", namespaces=NS) or "").strip()
        if not manufacturer or not model or fixture_type in EXCLUDED_TYPES:
            continue

        channel_roles = {}
        for channel in root.findall("q:Channel", NS):
            channel_roles[channel.get("Name")] = map_role(channel.get("Name") or "", channel.get("Preset") or "")

        modes = []
        seen_mode_names: Counter[str] = Counter()
        for mode in root.findall("q:Mode", NS):
            raw_channels = sorted(mode.findall("q:Channel", NS), key=lambda item: int(item.get("Number") or 0))
            if not raw_channels or raw_channels[0].get("Number") != "0":
                skipped_modes += 1
                continue
            if len(raw_channels) > MAX_CHANNELS:
                skipped_modes += 1
                continue
            roles = [channel_roles.get((item.text or "").strip(), "unused") for item in raw_channels]
            if not any(role in PRIMARY_ROLES for role in roles):
                skipped_modes += 1
                continue
            mode_name = (mode.get("Name") or "Mode").strip() or "Mode"
            seen_mode_names[mode_name] += 1
            if seen_mode_names[mode_name] > 1:
                mode_name = f"{mode_name} {seen_mode_names[mode_name]}"
            modes.append({"name": mode_name, "channels": roles})
            role_counts.update(roles)

        if not modes:
            continue

        rel = os.path.splitext(os.path.relpath(path, fixtures_dir))[0]
        base_id = f"qlc_{slugify(rel)}"
        fixture_id = base_id
        suffix = 2
        while fixture_id in used_ids:
            fixture_id = f"{base_id}_{suffix}"
            suffix += 1
        used_ids.add(fixture_id)

        fixtures.append(
            {
                "id": fixture_id,
                "manufacturer": manufacturer,
                "model": model,
                "type": fixture_type,
                "modes": modes,
            }
        )

    fixtures.sort(key=lambda item: (item["manufacturer"].lower(), item["model"].lower(), item["id"]))
    mode_count = sum(len(item["modes"]) for item in fixtures)
    manufacturers = sorted({item["manufacturer"] for item in fixtures}, key=str.lower)
    payload = {
        "source": "Q Light Controller Plus fixture definitions (https://github.com/mcallegari/qlcplus)",
        "license": "Apache-2.0",
        "version": 1,
        "fixtureCount": len(fixtures),
        "modeCount": mode_count,
        "manufacturers": manufacturers,
        "fixtures": fixtures,
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
        handle.write("\n")

    size_kb = os.path.getsize(out_path) / 1024
    print(f"Wrote {out_path}")
    print(f"Fixtures: {len(fixtures)}  Modes: {mode_count}  Manufacturers: {len(manufacturers)}  Skipped modes: {skipped_modes}")
    print(f"Size: {size_kb:.0f} KB")
    print("Mapped roles:", ", ".join(f"{role}={count}" for role, count in role_counts.most_common()))
    print(f"Files scanned: {len(files)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
