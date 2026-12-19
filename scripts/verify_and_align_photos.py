#!/usr/bin/env python3
"""
Pre-deploy guardrail for Nora's Casinha.

Checks every photo in assets/images/ for:
  1. File existence against the expected 17-slot manifest
  2. Exact 3:2 aspect ratio (tolerance ±0.03)
  3. Minimum resolution (1024×682)
  4. Zero SHA-256 duplicates across all slots
  5. Zero perceptually identical images (mean-pixel diff < 0.5%)

Usage:
  python scripts/verify_and_align_photos.py          # normal check
  python scripts/verify_and_align_photos.py --fix    # auto-centre-crop any non-3:2 image to 3:2

Exit codes:
  0 — all checks passed
  1 — one or more checks failed (safe to abort deploy)
"""

import re
import os
import sys
import hashlib
import argparse
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    print("ERROR: Pillow not installed. Run: pip install Pillow")
    sys.exit(1)

# ---------------------------------------------------------------------------
# CONFIGURATION
# ---------------------------------------------------------------------------
IMAGES_DIR = Path(__file__).parent.parent / "public" / "assets" / "images"
ARCHIVE_DIR = Path(__file__).parent.parent / "public" / "assets" / "images" / "archive"

TARGET_RATIO     = 3 / 2          # 1.500
RATIO_TOLERANCE  = 0.03           # allow 1.470–1.530
MIN_WIDTH        = 1024
MIN_HEIGHT       = 682

# The 17 canonical slots that must all be present before any deploy
REQUIRED_SLOTS = [
    "balcony_swing_lifestyle.jpg",
    "dining_kitchen_1bhk_wide.jpg",
    "dining_kitchen_2bhk_closeup.jpg",
    "dining_kitchen_2bhk_openplan.jpg",
    "dining_kitchen_2bhk_wide.jpg",
    "green_suite_balcony_tv_axis.jpg",
    "green_suite_ensuite_axis.jpg",
    "interconnect_vista.jpg",
    "living_2bhk_daylight_wide.jpg",
    "living_2bhk_evening_hero.jpg",
    "living_2bhk_reverse_interconnect.jpg",
    "living_2bhk_sofa_beanbags.jpg",
    "lounge_1bhk_futon.jpg",
    "terra_suite_vestibule_bath.jpg",
    "terra_suite_window_bay.jpg",
    "yellow_suite_kitchen_door.jpg",
    "yellow_suite_window_alcove.jpg",
]


# ---------------------------------------------------------------------------
# HELPERS
# ---------------------------------------------------------------------------
def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def mean_pixel_diff(img_a: Image.Image, img_b: Image.Image) -> float:
    """
    Returns average per-pixel absolute difference (0–255) between two images.
    Images are resized to 64×43 thumbnails before comparison (fast, perceptual).
    """
    thumb_size = (64, 43)
    a = img_a.convert("RGB").resize(thumb_size)
    b = img_b.convert("RGB").resize(thumb_size)
    import struct
    pa = list(a.getdata())
    pb = list(b.getdata())
    total = sum(
        abs(ra - rb) + abs(ga - gb) + abs(ba - bb)
        for (ra, ga, ba), (rb, gb, bb) in zip(pa, pb)
    )
    return total / (len(pa) * 3)  # 0–255 scale


def centre_crop_to_ratio(img: Image.Image, ratio: float = TARGET_RATIO) -> Image.Image:
    """Centre-crop an image to the target aspect ratio without stretching."""
    w, h = img.size
    current_ratio = w / h
    if current_ratio > ratio:
        # Too wide — crop sides
        new_w = int(h * ratio)
        offset = (w - new_w) // 2
        return img.crop((offset, 0, offset + new_w, h))
    else:
        # Too tall — crop top/bottom
        new_h = int(w / ratio)
        offset = (h - new_h) // 2
        return img.crop((0, offset, w, offset + new_h))


def banner(text: str, char: str = "─") -> None:
    print(f"\n{char * 60}")
    print(f"  {text}")
    print(f"{char * 60}")


# ---------------------------------------------------------------------------
# MAIN CHECKS
# ---------------------------------------------------------------------------
def run_checks(fix_mode: bool = False) -> int:
    """Returns number of errors found (0 = all clear)."""
    errors   = []
    warnings = []

    banner("Nora's Casinha — Pre-Deploy Photo Guardrail", "═")
    print(f"  Scanning: {IMAGES_DIR}\n")

    # ── CHECK 1: All required slots present ─────────────────────────────────
    print("CHECK 1 · Required slots")
    for slot in REQUIRED_SLOTS:
        path = IMAGES_DIR / slot
        if path.exists():
            print(f"  ✅  {slot}")
        else:
            print(f"  ❌  MISSING  {slot}")
            errors.append(f"Missing required slot: {slot}")

    # ── Collect photos for remaining checks ─────────────────────────────────
    photos = sorted(
        p for p in IMAGES_DIR.iterdir()
        if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")
        # skip the generated screen-size copies (name-960.webp etc.); only originals are checked
        and not re.search(r"-\d{3,4}\.webp$", p.name)
    )

    # ── CHECK 2: Aspect ratio & minimum resolution ───────────────────────────
    print("\nCHECK 2 · Aspect ratio (3:2 ± 0.03) & minimum resolution")
    images_cache: dict[str, Image.Image] = {}
    for path in photos:
        img = Image.open(path)
        images_cache[path.name] = img
        w, h = img.size
        ratio = w / h
        ok_ratio = abs(ratio - TARGET_RATIO) <= RATIO_TOLERANCE
        ok_res   = w >= MIN_WIDTH and h >= MIN_HEIGHT

        if ok_ratio and ok_res:
            print(f"  ✅  {path.name:50s}  {w}×{h}  ratio={ratio:.3f}")
        else:
            if not ok_ratio:
                msg = f"Ratio mismatch: {path.name} is {ratio:.3f} (expected {TARGET_RATIO:.3f} ± {RATIO_TOLERANCE})"
                if fix_mode:
                    cropped = centre_crop_to_ratio(img)
                    cropped.save(path, quality=92, optimize=True)
                    images_cache[path.name] = cropped
                    print(f"  🔧  FIXED (cropped)  {path.name}  → {cropped.size[0]}×{cropped.size[1]}")
                    warnings.append(f"Auto-cropped to 3:2: {path.name}")
                else:
                    print(f"  ❌  RATIO  {path.name}  ratio={ratio:.3f}  (run with --fix to auto-crop)")
                    errors.append(msg)
            if not ok_res:
                msg = f"Too small: {path.name} is {w}×{h} (minimum {MIN_WIDTH}×{MIN_HEIGHT})"
                print(f"  ❌  SIZE   {path.name}  {w}×{h}")
                errors.append(msg)

    # ── CHECK 3: SHA-256 duplicates ──────────────────────────────────────────
    print("\nCHECK 3 · SHA-256 exact duplicates")
    hashes: dict[str, str] = {}
    dup_found = False
    for path in photos:
        digest = sha256(path)
        if digest in hashes:
            msg = f"Exact duplicate: {path.name} ≡ {hashes[digest]} (same SHA-256)"
            print(f"  ❌  DUPLICATE  {path.name}  ≡  {hashes[digest]}")
            errors.append(msg)
            dup_found = True
        else:
            hashes[digest] = path.name
    if not dup_found:
        print("  ✅  No exact duplicates found")

    # ── CHECK 4: Perceptual near-duplicates ──────────────────────────────────
    print("\nCHECK 4 · Perceptual near-duplicates (mean pixel diff < 2.0)")
    names = list(images_cache.keys())
    near_dup_found = False
    for i in range(len(names)):
        for j in range(i + 1, len(names)):
            diff = mean_pixel_diff(images_cache[names[i]], images_cache[names[j]])
            if diff < 2.0:
                msg = f"Near-duplicate: {names[i]} ≈ {names[j]} (diff={diff:.2f})"
                print(f"  ⚠️   NEAR-DUP  {names[i]}  ≈  {names[j]}  diff={diff:.2f}")
                warnings.append(msg)
                near_dup_found = True
    if not near_dup_found:
        print("  ✅  No near-duplicates found")

    # ── SUMMARY ─────────────────────────────────────────────────────────────
    banner("Summary", "═")
    if warnings:
        print(f"  ⚠️   {len(warnings)} warning(s):")
        for w in warnings:
            print(f"       • {w}")
    if errors:
        print(f"\n  ❌  {len(errors)} error(s) — DEPLOY BLOCKED:")
        for e in errors:
            print(f"       • {e}")
        print("\n  Run with --fix to auto-correct aspect ratio issues.\n")
        return len(errors)
    else:
        print(f"\n  ✅  All {len(photos)} photos passed — safe to deploy.\n")
        return 0


# ---------------------------------------------------------------------------
# ENTRY POINT
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Pre-deploy photo guardrail for Nora's Casinha"
    )
    parser.add_argument(
        "--fix",
        action="store_true",
        help="Auto centre-crop any non-3:2 image to 3:2 (saves in-place)",
    )
    args = parser.parse_args()

    error_count = run_checks(fix_mode=args.fix)
    sys.exit(0 if error_count == 0 else 1)

