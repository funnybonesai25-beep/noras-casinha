"""
Nora's Casinha — 180-Second iCal Synchronization Engine
========================================================
Polls Airbnb, Agoda, and WandrTravel iCal feeds, resolves Parent-Child conflicts,
and generates unified, conflict-free outgoing iCal feeds for each unit.

Parent-Child Rules:
  Rule A: Parent (3 BHK) Booked -> Block Both Children (2 BHK & 1 BHK)
  Rule B: Child 1 (2 BHK) Booked -> Block Parent (3 BHK), Keep Child 2 Open
  Rule C: Child 2 (1 BHK) Booked -> Block Parent (3 BHK), Keep Child 1 Open
"""

import os
import re
import logging
from datetime import date, datetime, timedelta, timezone
from typing import List, Dict, Any, Tuple, Optional
import requests

logger = logging.getLogger("ical_sync")
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")


# ---------------------------------------------------------------------------
# 1. PARSING ICAL FEEDS (ZERO-DEPENDENCY RFC 5545 COMPLIANT PARSER)
# ---------------------------------------------------------------------------
def _parse_date_value(val_str: str) -> Optional[date]:
    """Parse iCal date string (e.g. '20261115' or '20261115T143000Z') to date object."""
    val_str = val_str.strip()
    # Match YYYYMMDD
    m = re.match(r"^(\d{4})(\d{2})(\d{2})", val_str)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    return None


def parse_ical_events(ics_content: str) -> List[Dict[str, Any]]:
    """
    Parses VEVENT blocks from raw iCal text.
    Returns list of dicts: {'uid': str, 'start_date': date, 'end_date': date, 'summary': str}
    """
    events = []
    current_event = None

    for raw_line in ics_content.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        if line == "BEGIN:VEVENT":
            current_event = {}
        elif line == "END:VEVENT":
            if current_event and "start_date" in current_event and "end_date" in current_event:
                if "uid" not in current_event:
                    current_event["uid"] = f"event-{current_event['start_date']}-{len(events)}@noracasinha.com"
                if "summary" not in current_event:
                    current_event["summary"] = "Reserved"
                events.append(current_event)
            current_event = None
        elif current_event is not None:
            if line.startswith("UID:"):
                current_event["uid"] = line[4:].strip()
            elif line.startswith("SUMMARY:"):
                current_event["summary"] = line[8:].strip()
            elif "DTSTART" in line:
                val = line.split(":")[-1]
                d = _parse_date_value(val)
                if d:
                    current_event["start_date"] = d
            elif "DTEND" in line:
                val = line.split(":")[-1]
                d = _parse_date_value(val)
                if d:
                    current_event["end_date"] = d

    return events


# ---------------------------------------------------------------------------
# 2. DATE GROUPING & MATRIX RESOLUTION
# ---------------------------------------------------------------------------
def group_contiguous_dates(dates_list: List[date]) -> List[Tuple[date, date]]:
    """
    Groups a list of sorted distinct dates into continuous [check_in, check_out) spans.
    Example: [Nov 1, Nov 2, Nov 3] -> [(Nov 1, Nov 4)]
    """
    if not dates_list:
        return []

    sorted_dates = sorted(list(set(dates_list)))
    spans = []
    start = sorted_dates[0]
    prev = sorted_dates[0]

    for curr in sorted_dates[1:]:
        if curr == prev + timedelta(days=1):
            prev = curr
        else:
            spans.append((start, prev + timedelta(days=1)))
            start = curr
            prev = curr

    spans.append((start, prev + timedelta(days=1)))
    return spans


def evaluate_parent_child_matrix(
    bookings: List[Dict[str, Any]],
    start_date: date,
    end_date: date
) -> Dict[str, Dict[date, Dict[str, Any]]]:
    """
    Applies Rules A, B, and C across each day in [start_date, end_date) in memory.
    Useful for local testing and fallback when Supabase is not configured.
    """
    units = ["full_3bhk", "wing_2bhk", "wing_1bhk"]
    matrix = {u: {} for u in units}

    curr = start_date
    while curr < end_date:
        # Check active bookings for this day
        parent_booking = next((b for b in bookings if b["unit"] == "full_3bhk" and b["start_date"] <= curr < b["end_date"]), None)
        child_2bhk_booking = next((b for b in bookings if b["unit"] == "wing_2bhk" and b["start_date"] <= curr < b["end_date"]), None)
        child_1bhk_booking = next((b for b in bookings if b["unit"] == "wing_1bhk" and b["start_date"] <= curr < b["end_date"]), None)

        if parent_booking:
            matrix["full_3bhk"][curr] = {"status": "booked", "source": parent_booking.get("source")}
            matrix["wing_2bhk"][curr] = {"status": "blocked_by_parent", "source": "parent_cascade"}
            matrix["wing_1bhk"][curr] = {"status": "blocked_by_parent", "source": "parent_cascade"}
        elif child_2bhk_booking or child_1bhk_booking:
            matrix["full_3bhk"][curr] = {
                "status": "blocked_by_child_2bhk" if child_2bhk_booking else "blocked_by_child_1bhk",
                "source": "child_cascade"
            }
            matrix["wing_2bhk"][curr] = {
                "status": "booked" if child_2bhk_booking else "available",
                "source": child_2bhk_booking.get("source") if child_2bhk_booking else None
            }
            matrix["wing_1bhk"][curr] = {
                "status": "booked" if child_1bhk_booking else "available",
                "source": child_1bhk_booking.get("source") if child_1bhk_booking else None
            }
        else:
            for u in units:
                matrix[u][curr] = {"status": "available", "source": None}

        curr += timedelta(days=1)

    return matrix


# ---------------------------------------------------------------------------
# 3. OUTGOING RFC 5545 ICAL FEED GENERATION
# ---------------------------------------------------------------------------
def generate_ical_feed(unit_name: str, blocked_spans: List[Tuple[date, date]]) -> str:
    """
    Generates a clean RFC 5545 VCALENDAR feed string for an individual unit.
    This feed can be fed into Airbnb / Agoda / Booking.com to block dates.
    """
    now_stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "PRODID:-//Nora's Casinha Candolim//Availability Calendar 1.0//EN",
        "VERSION:2.0",
        "CALSCALE:GREGORIAN",
        f"X-WR-CALNAME:Nora's Casinha - {unit_name.replace('_', ' ').title()}",
        "X-WR-TIMEZONE:Asia/Kolkata",
    ]

    for idx, (check_in, check_out) in enumerate(blocked_spans):
        start_str = check_in.strftime("%Y%m%d")
        end_str = check_out.strftime("%Y%m%d")
        uid = f"noracasinha-{unit_name}-{start_str}-{end_str}-{idx}@noracasinha.com"

        lines.extend([
            "BEGIN:VEVENT",
            f"UID:{uid}",
            f"DTSTAMP:{now_stamp}",
            f"DTSTART;VALUE=DATE:{start_str}",
            f"DTEND;VALUE=DATE:{end_str}",
            f"SUMMARY:Reserved - Nora's Casinha ({unit_name})",
            "STATUS:CONFIRMED",
            "TRANSP:OPAQUE",
            "END:VEVENT"
        ])

    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


# ---------------------------------------------------------------------------
# 4. EXTERNAL FETCH & SUPABASE UPSERT
# ---------------------------------------------------------------------------
class CalendarSyncService:
    def __init__(self):
        self.supabase_url = os.getenv("SUPABASE_URL")
        self.supabase_key = os.getenv("SUPABASE_KEY")
        self.in_memory_bookings = []

    def fetch_feed(self, url: str) -> Optional[str]:
        """Fetch remote iCal feed with timeout and user-agent."""
        if not url:
            return None
        try:
            resp = requests.get(url, timeout=12, headers={"User-Agent": "NorasCasinha-Sync/1.0"})
            resp.raise_for_status()
            return resp.text
        except Exception as e:
            logger.warning(f"Failed to fetch iCal feed from {url[:40]}...: {e}")
            return None

    def sync_once(self) -> Dict[str, Any]:
        """
        Polls configured feeds, parses bookings, and upserts into Supabase.
        """
        feeds = [
            {"env": "AIRBNB_3BHK_ICAL_URL", "unit": "full_3bhk", "source": "airbnb"},
            {"env": "AGODA_3BHK_ICAL_URL", "unit": "full_3bhk", "source": "agoda"},
            {"env": "WANDRTRAVEL_2BHK_ICAL_URL", "unit": "wing_2bhk", "source": "wandrtravel"}
        ]

        total_synced = 0
        feed_results = {}

        for f in feeds:
            url = os.getenv(f["env"])
            if not url:
                continue

            content = self.fetch_feed(url)
            if not content:
                feed_results[f["source"]] = {"status": "fetch_failed", "events": 0}
                continue

            events = parse_ical_events(content)
            feed_results[f["source"]] = {"status": "ok", "events": len(events)}

            for ev in events:
                booking_record = {
                    "unit": f["unit"],
                    "check_in": ev["start_date"].isoformat(),
                    "check_out": ev["end_date"].isoformat(),
                    "source": f["source"],
                    "external_uid": ev["uid"],
                    "guest_name": f"{f['source'].title()} Guest",
                    "status": "confirmed"
                }

                if self.supabase_url and self.supabase_key:
                    self._upsert_supabase(booking_record)
                else:
                    self.in_memory_bookings.append({
                        "unit": f["unit"],
                        "start_date": ev["start_date"],
                        "end_date": ev["end_date"],
                        "source": f["source"],
                        "uid": ev["uid"]
                    })
                total_synced += 1

        logger.info(f"iCal Sync completed. Total events processed: {total_synced}")
        return {"total_synced": total_synced, "feeds": feed_results}

    def _upsert_supabase(self, booking_record: Dict[str, Any]):
        """Upsert into Supabase bookings table via PostgREST."""
        headers = {
            "apikey": self.supabase_key,
            "Authorization": f"Bearer {self.supabase_key}",
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates"
        }
        try:
            url = f"{self.supabase_url}/rest/v1/bookings"
            resp = requests.post(url, json=booking_record, headers=headers, timeout=8)
            if resp.status_code not in (200, 201, 204):
                logger.warning(f"Supabase upsert status {resp.status_code}: {resp.text}")
        except Exception as e:
            logger.error(f"Error communicating with Supabase: {e}")

    def get_blocked_spans(self, unit: str) -> List[Tuple[date, date]]:
        """
        Retrieves blocked spans for a unit. Queries Supabase calendar_days if available,
        or computes from in-memory bookings.
        """
        if self.supabase_url and self.supabase_key:
            headers = {
                "apikey": self.supabase_key,
                "Authorization": f"Bearer {self.supabase_key}"
            }
            try:
                today = date.today().isoformat()
                url = f"{self.supabase_url}/rest/v1/calendar_days?unit=eq.{unit}&status=neq.available&day_date=gte.{today}&select=day_date"
                resp = requests.get(url, headers=headers, timeout=8)
                if resp.status_code == 200:
                    rows = resp.json()
                    distinct_dates = [_parse_date_value(r["day_date"]) for r in rows if _parse_date_value(r["day_date"])]
                    return group_contiguous_dates(distinct_dates)
            except Exception as e:
                logger.error(f"Failed to query Supabase calendar_days: {e}")

        # In-memory fallback
        today = date.today()
        end_horizon = today + timedelta(days=180)
        matrix = evaluate_parent_child_matrix(self.in_memory_bookings, today, end_horizon)
        blocked_days = [d for d, info in matrix[unit].items() if info["status"] != "available"]
        return group_contiguous_dates(blocked_days)
