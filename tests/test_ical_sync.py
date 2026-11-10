"""
Unit Tests for Nora's Casinha iCal Synchronization Engine
=========================================================
Tests:
  1. Parsing VCALENDAR / VEVENT data from Airbnb / Agoda iCals.
  2. Date grouping (converting discrete dates to [start, end) ranges).
  3. Outgoing RFC 5545 iCal feed generation.
  4. In-memory Parent-Child synchronization rules (Rule A, Rule B, Rule C).
"""

import unittest
from datetime import date, timedelta
from worker.ical_sync import (
    parse_ical_events,
    group_contiguous_dates,
    generate_ical_feed,
    evaluate_parent_child_matrix
)

SAMPLE_AIRBNB_ICS = """BEGIN:VCALENDAR
PRODID:-//Airbnb Inc//Hosting Calendar 0.8.8//EN
VERSION:2.0
CALSCALE:GREGORIAN
BEGIN:VEVENT
DTEND;VALUE=DATE:20261120
DTSTART;VALUE=DATE:20261115
UID:airbnb-reservation-12345@airbnb.com
SUMMARY:Reserved - Airbnb
END:VEVENT
BEGIN:VEVENT
DTEND;VALUE=DATE:20261205
DTSTART;VALUE=DATE:20261201
UID:airbnb-reservation-67890@airbnb.com
SUMMARY:Not available
END:VEVENT
END:VCALENDAR
"""


class TestICalSync(unittest.TestCase):

    def test_parse_ical_events(self):
        """Verify iCal parser extracts UIDs, start/end dates, and summaries accurately."""
        events = parse_ical_events(SAMPLE_AIRBNB_ICS)
        self.assertEqual(len(events), 2)

        # Event 1
        ev1 = events[0]
        self.assertEqual(ev1["uid"], "airbnb-reservation-12345@airbnb.com")
        self.assertEqual(ev1["start_date"], date(2026, 11, 15))
        self.assertEqual(ev1["end_date"], date(2026, 11, 20))
        self.assertIn("Reserved", ev1["summary"])

        # Event 2
        ev2 = events[1]
        self.assertEqual(ev2["uid"], "airbnb-reservation-67890@airbnb.com")
        self.assertEqual(ev2["start_date"], date(2026, 12, 1))
        self.assertEqual(ev2["end_date"], date(2026, 12, 5))

    def test_group_contiguous_dates(self):
        """Verify discrete dates are cleanly collapsed into [check_in, check_out) spans."""
        dates = [
            date(2026, 11, 1),
            date(2026, 11, 2),
            date(2026, 11, 3),  # Range 1: Nov 1 to Nov 4 checkout
            date(2026, 11, 10),
            date(2026, 11, 11)  # Range 2: Nov 10 to Nov 12 checkout
        ]
        spans = group_contiguous_dates(dates)
        self.assertEqual(len(spans), 2)
        self.assertEqual(spans[0], (date(2026, 11, 1), date(2026, 11, 4)))
        self.assertEqual(spans[1], (date(2026, 11, 10), date(2026, 11, 12)))

    def test_generate_ical_feed(self):
        """Verify generated outgoing iCal complies with RFC 5545 headers and VEVENT syntax."""
        spans = [
            (date(2026, 11, 15), date(2026, 11, 20)),
            (date(2026, 12, 1), date(2026, 12, 5))
        ]
        ics_text = generate_ical_feed("full_3bhk", spans)
        self.assertIn("BEGIN:VCALENDAR", ics_text)
        self.assertIn("VERSION:2.0", ics_text)
        self.assertIn("Nora's Casinha", ics_text)
        self.assertIn("BEGIN:VEVENT", ics_text)
        self.assertIn("DTSTART;VALUE=DATE:20261115", ics_text)
        self.assertIn("DTEND;VALUE=DATE:20261120", ics_text)
        self.assertIn("END:VCALENDAR", ics_text)

    def test_parent_child_rule_a(self):
        """Rule A: Parent (Full 3 BHK) booked -> Both 2 BHK and 1 BHK must be blocked."""
        bookings = [
            {
                "unit": "full_3bhk",
                "start_date": date(2026, 11, 15),
                "end_date": date(2026, 11, 18),
                "source": "airbnb"
            }
        ]
        matrix = evaluate_parent_child_matrix(bookings, date(2026, 11, 15), date(2026, 11, 18))
        target_day = date(2026, 11, 16)

        self.assertEqual(matrix["full_3bhk"][target_day]["status"], "booked")
        self.assertEqual(matrix["wing_2bhk"][target_day]["status"], "blocked_by_parent")
        self.assertEqual(matrix["wing_1bhk"][target_day]["status"], "blocked_by_parent")

    def test_parent_child_rule_b(self):
        """Rule B: Child 1 (2 BHK) booked -> Parent blocked, Child 2 (1 BHK) stays AVAILABLE."""
        bookings = [
            {
                "unit": "wing_2bhk",
                "start_date": date(2026, 11, 20),
                "end_date": date(2026, 11, 23),
                "source": "wandrtravel"
            }
        ]
        matrix = evaluate_parent_child_matrix(bookings, date(2026, 11, 20), date(2026, 11, 23))
        target_day = date(2026, 11, 21)

        self.assertEqual(matrix["wing_2bhk"][target_day]["status"], "booked")
        self.assertEqual(matrix["full_3bhk"][target_day]["status"], "blocked_by_child_2bhk")
        self.assertEqual(matrix["wing_1bhk"][target_day]["status"], "available")

    def test_parent_child_rule_c(self):
        """Rule C: Child 2 (1 BHK) booked -> Parent blocked, Child 1 (2 BHK) stays AVAILABLE."""
        bookings = [
            {
                "unit": "wing_1bhk",
                "start_date": date(2026, 12, 1),
                "end_date": date(2026, 12, 4),
                "source": "direct_whatsapp"
            }
        ]
        matrix = evaluate_parent_child_matrix(bookings, date(2026, 12, 1), date(2026, 12, 4))
        target_day = date(2026, 12, 2)

        self.assertEqual(matrix["wing_1bhk"][target_day]["status"], "booked")
        self.assertEqual(matrix["full_3bhk"][target_day]["status"], "blocked_by_child_1bhk")
        self.assertEqual(matrix["wing_2bhk"][target_day]["status"], "available")


if __name__ == "__main__":
    unittest.main()

