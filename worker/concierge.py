"""
Nora's Casinha — Spatial AI Concierge (Gemini Pro)
=================================================
Drafts context-aware, editorial guest replies for direct inquiries and WhatsApp leads.
Grounded exclusively on the verified 5-bay layout and property facts.
"""

import os
import json
import logging
from typing import Dict, Any, Optional
import requests

logger = logging.getLogger("concierge")

# Grounding Knowledge Base (5-Bay Linear Spine Architecture)
GROUNDING_FACTS = """
PROPERTY IDENTITY:
- Name: Nora's Casinha — A Little Home in Goa
- Location: Candolim, North Goa (400 meters scenic walk to Candolim Beach)
- Architecture: 5-Bay Linear Spine Dual-Wing System with Front Facade Balconies and Rear Service Spine.
- Host WhatsApp: +91 9475233731
- Host Email: noracasinha@gmail.com
- Voucher Promo Code: NORACASINHA10 (Flat 10% Off for direct bookings)

CONFIGURATION TIERS:
1. Full 3 BHK Floor (Up to 9 guests):
   - All 5 Bays unlocked with interior interconnecting soundproof door open.
   - 3 AC Master Suites (Forest Green, Terracotta & Mustard Yellow).
   - 3 Private Balconies (Forest Green walk-out, 2 BHK gathering balcony, and 1 BHK hanging rattan swing balcony).
   - 2 Full Modular Granite Kitchens with twin 6-seater glass dining tables.
   - 3 Full Bathrooms with geysers.

2. 2 BHK Main Wing (Up to 6 guests):
   - Bays 1, 2, and 3. Interconnecting door securely locked.
   - Independent warm-ochre entrance foyer with shoe cabinet.
   - Forest Green Master Suite (en-suite bathroom, Smart TV, private balcony).
   - Terracotta Suite (front window bay seating with blue Goan grilles, common bathroom).
   - Grand Living Salon with charcoal sofa, leather beanbags, standing mirror, royal blue futon.
   - 4-seater gathering balcony + full modular kitchen + 6-seater dining table.

3. 1 BHK Attached Wing (Up to 3 guests):
   - Bays 4 and 5. Interconnecting door securely locked.
   - Independent entrance foyer.
   - Mustard Yellow Suite with 2-chair window alcove and verandah door.
   - Cozy living lounge with reddish-orange futon.
   - Hanging Rattan Swing Balcony overlooking tropical palms.
   - Full modular kitchen + 6-seater dining + 3-cushion sofa + full bathroom.

AMENITIES & POLICIES:
- Beach: 400m walk to Candolim Beach (5-8 mins stroll).
- Work from Goa: High-speed Wi-Fi, work desks, power backup (inverter).
- Parking: Dedicated covered parking on premises.
- Kitchens: Fully equipped with refrigerators, microwaves, RO water purifiers, stovetops, cookware, crockery.
- Check-in: 2:00 PM · Check-out: 11:00 AM.
- Tariff: Dynamic seasonal tariff shared on request only. Never quote static off-peak rates.
"""

GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-pro:generateContent"


class SpatialConcierge:
    def __init__(self, api_key: Optional[str] = None):
        self.api_key = api_key or os.getenv("GEMINI_API_KEY")

    def draft_reply(
        self,
        guest_name: str,
        requested_unit: str,
        check_in: str,
        check_out: str,
        num_guests: int = 2,
        is_available: bool = True,
        suggested_nightly_rate: Optional[float] = None,
        guest_question: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Drafts an editorial response for the guest and prepares a 1-tap approval card for the host.
        """
        if not self.api_key:
            logger.warning("No GEMINI_API_KEY configured. Falling back to deterministic template.")
            return self._fallback_template_reply(
                guest_name=guest_name,
                requested_unit=requested_unit,
                check_in=check_in,
                check_out=check_out,
                is_available=is_available,
                suggested_nightly_rate=suggested_nightly_rate
            )

        prompt = f"""
You are the luxury concierge for Nora's Casinha, a curated heritage-modern retreat in Candolim, North Goa.
Using ONLY the verified property facts below, draft a warm, sophisticated WhatsApp message to a prospective guest.

VERIFIED PROPERTY FACTS:
{GROUNDING_FACTS}

INQUIRY DETAILS:
- Guest Name: {guest_name}
- Requested Configuration: {requested_unit}
- Check-In: {check_in}
- Check-Out: {check_out}
- Number of Guests: {num_guests}
- Dates Available: {"YES" if is_available else "NO"}
- Suggested Base Rate: {f"₹{suggested_nightly_rate:,.0f} per night" if suggested_nightly_rate else "To be quoted by host"}
- Specific Guest Question: {guest_question or "None"}

INSTRUCTIONS:
1. Warm, gracious tone matching Goa luxury hospitality (warm dusk / sunlit linen aesthetic).
2. Explicitly mention the specific spatial features of the requested configuration (e.g. if 2 BHK, mention the Forest Green and Terracotta suites + 4-seat balcony; if 1 BHK, mention the rattan swing balcony and mustard suite).
3. If voucher NORACASINHA10 applies, highlight the Flat 10% Direct Guest Privilege.
4. Keep the message concise (under 160 words) suitable for WhatsApp reading.
5. Do not invent amenities not listed above.

Format your response as valid JSON:
{{
  "guest_whatsapp_draft": "<the full drafted message for the guest>",
  "spatial_highlights_used": ["<highlight 1>", "<highlight 2>"],
  "host_recommendation": "<brief advice to host on pricing or dates>"
}}
"""

        try:
            resp = requests.post(
                f"{GEMINI_API_URL}?key={self.api_key}",
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"temperature": 0.3, "responseMimeType": "application/json"}
                },
                timeout=15
            )
            resp.raise_for_status()
            data = resp.json()
            raw_text = data["candidates"][0]["content"]["parts"][0]["text"]
            result = json.loads(raw_text)
            return result
        except Exception as e:
            logger.error(f"Gemini API call failed: {e}. Using deterministic fallback.")
            return self._fallback_template_reply(
                guest_name=guest_name,
                requested_unit=requested_unit,
                check_in=check_in,
                check_out=check_out,
                is_available=is_available,
                suggested_nightly_rate=suggested_nightly_rate
            )

    def _fallback_template_reply(
        self,
        guest_name: str,
        requested_unit: str,
        check_in: str,
        check_out: str,
        is_available: bool,
        suggested_nightly_rate: Optional[float]
    ) -> Dict[str, Any]:
        unit_names = {
            "full_3bhk": "Full 3 BHK Residence (all 5 bays unlocked, 3 private balconies, twin kitchens)",
            "wing_2bhk": "2 BHK Main Wing (Forest Green & Terracotta suites + gathering balcony)",
            "wing_1bhk": "1 BHK Attached Wing (Mustard Yellow suite & Hanging Rattan Swing Balcony)"
        }
        unit_desc = unit_names.get(requested_unit, "our residence")

        if is_available:
            rate_text = f"We are pleased to offer a direct privilege rate of ₹{suggested_nightly_rate:,.0f}/night." if suggested_nightly_rate else "We will confirm the tailored seasonal rate shortly."
            msg = (
                f"Hello {guest_name}! Warm greetings from Nora's Casinha, Candolim.\n\n"
                f"We are delighted to confirm availability for our {unit_desc} for your stay from {check_in} to {check_out}.\n\n"
                f"{rate_text}\n"
                f"Your direct voucher code *NORACASINHA10* has been applied for a Flat 10% privilege discount.\n\n"
                f"Enjoy our 400m walk to Candolim Beach, dedicated parking, and full power backup. Would you like us to hold these dates for you?"
            )
        else:
            msg = (
                f"Hello {guest_name}! Thank you for your interest in Nora's Casinha, Candolim.\n\n"
                f"Your requested dates ({check_in} to {check_out}) for the {unit_desc} are currently committed. "
                f"May we suggest alternate dates or check if our adjacent private wing is suitable for your party?"
            )

        return {
            "guest_whatsapp_draft": msg,
            "spatial_highlights_used": ["400m to Candolim Beach", "Dedicated parking", "10% Direct Voucher"],
            "host_recommendation": "Review availability in Supabase calendar before sending."
        }
