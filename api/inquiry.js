/**
 * Nora's Casinha — Vercel Serverless AI Concierge & Inquiry Handler
 * =================================================================
 * Receives direct booking inquiries from index.html lookbook, logs the lead
 * into Supabase, and uses Gemini 1.5 Pro to draft a grounded quote for the host.
 *
 * Cost: $0.00 / month (Runs within Vercel Free Serverless Tier)
 */

const GROUNDING_FACTS = `
PROPERTY IDENTITY:
- Name: Nora's Casinha — A Little Home in Goa
- Location: Candolim, North Goa (400 meters scenic walk to Candolim Beach)
- Architecture: 5-Bay Linear Spine Dual-Wing System with Front Facade Balconies and Rear Service Spine.
- Host WhatsApp: +91 9475233731
- Host Email: noracasinha@gmail.com
- Voucher Promo Code: NORACASINHA10 (Flat 10% Off for direct bookings)
- Balconies: Exactly 3 private/open balconies across the property (Bay 1 Master balcony, Bay 3 Dining balcony, Bay 4 Rattan swing balcony).

CONFIGURATION TIERS:
1. Full 3 BHK Floor (Up to 9 guests):
   - All 5 Bays unlocked with interior interconnecting soundproof door open.
   - 3 AC Master Suites (Forest Green, Terracotta & Mustard Yellow).
   - 3 Private Balconies, 2 Full Modular Granite Kitchens, 3 Full Bathrooms.

2. 2 BHK Main Wing (Up to 6 guests):
   - Bays 1, 2, and 3. Interconnecting door securely locked.
   - Forest Green Suite (en-suite bath, Smart TV, private balcony).
   - Terracotta Suite (front window bay seating, common bathroom).
   - Grand Living Salon, 4-seater gathering balcony, modular kitchen.

3. 1 BHK Attached Wing (Up to 3 guests):
   - Bays 4 and 5. Interconnecting door securely locked.
   - Mustard Yellow Suite with 2-chair window alcove.
   - Hanging Rattan Swing Balcony, futon lounge, modular kitchen.
`;

export default async function handler(req, res) {
  // Enable CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const {
    guest_name = "Guest",
    guest_phone = "",
    requested_unit = "full_3bhk",
    check_in = "",
    check_out = "",
    num_guests = 2,
    voucher_code = "NORACASINHA10",
    question = ""
  } = req.body || {};

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_KEY || process.env.SUPABASE_ANON_KEY;
  const geminiApiKey = process.env.GEMINI_API_KEY;

  // 1. Log Inquiry into Supabase
  if (supabaseUrl && supabaseKey) {
    try {
      await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/inquiries`, {
        method: "POST",
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${supabaseKey}`,
          "Content-Type": "application/json",
          "Prefer": "return=minimal"
        },
        body: JSON.stringify({
          guest_name,
          guest_phone,
          requested_unit,
          check_in,
          check_out,
          num_guests,
          voucher_code,
          approval_status: "pending_host_tap"
        })
      });
    } catch (e) {
      console.warn("[Inquiry] Supabase lead logging error:", e);
    }
  }

  // 2. Draft Reply via Gemini 1.5 Pro
  let draftReply = null;
  if (geminiApiKey) {
    try {
      const prompt = `
You are the luxury concierge for Nora's Casinha, Candolim, North Goa.
Draft a warm, sophisticated WhatsApp quote for this prospective guest.

VERIFIED FACTS:
${GROUNDING_FACTS}

INQUIRY:
- Guest Name: ${guest_name}
- Requested Unit: ${requested_unit}
- Dates: ${check_in} to ${check_out}
- Guests: ${num_guests}
- Voucher: ${voucher_code} (10% Off applied)
- Question: ${question || "None"}

Keep the message under 150 words. Do not quote fake static nightly prices. Format as JSON:
{
  "guest_whatsapp_draft": "<message>",
  "spatial_highlights": ["<highlight 1>", "<highlight 2>"]
}
`;
      const geminiResp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-pro:generateContent?key=${geminiApiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.3, responseMimeType: "application/json" }
          })
        }
      );

      if (geminiResp.ok) {
        const gData = await geminiResp.json();
        const rawText = gData.candidates?.[0]?.content?.parts?.[0]?.text;
        if (rawText) draftReply = JSON.parse(rawText);
      }
    } catch (e) {
      console.warn("[Inquiry] Gemini generation fallback:", e);
    }
  }

  // Deterministic fallback if Gemini is unconfigured or rate-limited
  if (!draftReply) {
    const unitMap = {
      "full_3bhk": "Full 3 BHK Floor (3 suites, 3 private balconies, twin kitchens)",
      "wing_2bhk": "2 BHK Main Wing (Forest Green & Terracotta suites + gathering balcony)",
      "wing_1bhk": "1 BHK Attached Wing (Mustard Yellow suite & Rattan Swing Balcony)"
    };
    draftReply = {
      guest_whatsapp_draft: `Hello ${guest_name}! Warm greetings from Nora's Casinha, Candolim.\n\nWe would love to host you in our ${unitMap[requested_unit] || "residence"} from ${check_in} to ${check_out}.\n\nYour direct guest code *NORACASINHA10* has been applied for a Flat 10% Privilege Discount.\n\nEnjoy our 400m stroll to Candolim Beach, covered parking, and inverter power backup. May we confirm availability for these dates?`,
      spatial_highlights: ["400m walk to Candolim Beach", "3 Private Balconies", "10% Direct Voucher applied"]
    };
  }

  const cleanPhone = guest_phone.replace(/\D/g, "");
  const oneTapUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(draftReply.guest_whatsapp_draft)}`;

  return res.status(200).json({
    status: "success",
    guest_name,
    draft: draftReply,
    host_action: {
      one_tap_whatsapp_url: oneTapUrl
    }
  });
}

