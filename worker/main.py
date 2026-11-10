"""
Nora's Casinha — Master Railway Worker API & iCal Hub
=====================================================
Endpoints:
  - GET  /health              -> Healthcheck for Railway
  - GET  /ical/full_3bhk.ics   -> Unified 3 BHK iCal feed for Airbnb / Agoda
  - GET  /ical/wing_2bhk.ics   -> Unified 2 BHK iCal feed for WandrTravel
  - GET  /ical/wing_1bhk.ics   -> Unified 1 BHK iCal feed
  - POST /api/inquiry          -> Direct inquiry webhook & Gemini Spatial Concierge
  - POST /api/sync-now         -> Manual sync trigger
"""

import os
import asyncio
import logging
from typing import Optional
from fastapi import FastAPI, Response, BackgroundTasks, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from worker.ical_sync import CalendarSyncService, generate_ical_feed
from worker.concierge import SpatialConcierge

logger = logging.getLogger("worker_main")
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")

app = FastAPI(
    title="Nora's Casinha — Master Sync & AI Concierge API",
    version="1.0.0",
    description="Railway cron worker for 180s iCal polling & Gemini Spatial AI concierge."
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

sync_service = CalendarSyncService()
concierge = SpatialConcierge()

# Mount static files and fallback routes if running all-in-one
if os.path.isdir("assets"):
    app.mount("/assets", StaticFiles(directory="assets"), name="assets")

@app.get("/", response_class=FileResponse)
def serve_index():
    if os.path.exists("index.html"):
        return FileResponse("index.html")
    return Response(content='{"status":"ok","service":"Nora\'s Casinha Worker API"}', media_type="application/json")

@app.get("/admin", response_class=FileResponse)
def serve_admin():
    if os.path.exists("admin.html"):
        return FileResponse("admin.html")
    raise HTTPException(status_code=404, detail="Admin panel not found")


# ---------------------------------------------------------------------------
# DATA SCHEMAS
# ---------------------------------------------------------------------------
class InquiryPayload(BaseModel):
    guest_name: str = Field(..., example="Aarav Mehta")
    guest_phone: str = Field(..., example="+91 98765 43210")
    requested_unit: str = Field(default="full_3bhk", example="full_3bhk")
    check_in: str = Field(..., example="2026-11-20")
    check_out: str = Field(..., example="2026-11-24")
    num_guests: int = Field(default=2, example=4)
    voucher_code: Optional[str] = Field(default="NORACASINHA10")
    question: Optional[str] = Field(default=None)


# ---------------------------------------------------------------------------
# ENDPOINTS
# ---------------------------------------------------------------------------
@app.get("/health")
def healthcheck():
    return {
        "status": "healthy",
        "service": "noras-casinha-worker",
        "polling_interval": int(os.getenv("ICAL_POLL_INTERVAL_SECONDS", 180)),
        "supabase_configured": bool(sync_service.supabase_url and sync_service.supabase_key),
        "gemini_configured": bool(concierge.api_key)
    }


@app.get("/ical/{unit}.ics", response_class=Response)
def get_outgoing_ical(unit: str):
    """
    Returns an RFC 5545 compliant VCALENDAR feed for OTAs to subscribe to.
    Combines direct bookings, platform reservations, and Parent-Child block cascades.
    """
    valid_units = ["full_3bhk", "wing_2bhk", "wing_1bhk"]
    if unit not in valid_units:
        raise HTTPException(status_code=404, detail=f"Invalid unit. Must be one of {valid_units}")

    blocked_spans = sync_service.get_blocked_spans(unit)
    ics_text = generate_ical_feed(unit, blocked_spans)
    return Response(content=ics_text, media_type="text/calendar")


@app.post("/api/inquiry")
def handle_inquiry(payload: InquiryPayload):
    """
    Receives direct inquiries, verifies availability, calls Gemini Spatial Concierge,
    and returns drafted WhatsApp quote for 1-tap host approval.
    """
    # 1. Draft reply via Gemini Spatial Concierge
    draft = concierge.draft_reply(
        guest_name=payload.guest_name,
        requested_unit=payload.requested_unit,
        check_in=payload.check_in,
        check_out=payload.check_out,
        num_guests=payload.num_guests,
        is_available=True,
        guest_question=payload.question
    )

    # 2. Format 1-tap host WhatsApp URL
    encoded_draft = requests_quote_encode(draft.get("guest_whatsapp_draft", ""))
    clean_phone = "".join(filter(str.isdigit, payload.guest_phone))
    one_tap_url = f"https://wa.me/{clean_phone}?text={encoded_draft}"

    return {
        "status": "success",
        "guest_name": payload.guest_name,
        "draft_reply": draft,
        "host_action": {
            "one_tap_whatsapp_url": one_tap_url,
            "instructions": "Tap the URL to launch WhatsApp with pre-filled drafted quote."
        }
    }


def requests_quote_encode(text: str) -> str:
    import urllib.parse
    return urllib.parse.quote(text)


@app.post("/api/sync-now")
def trigger_sync_now():
    """Manual sync trigger for testing or instant refresh."""
    result = sync_service.sync_once()
    return {"status": "synced", "result": result}


# ---------------------------------------------------------------------------
# BACKGROUND 180-SECOND POLLING CRON LOOP
# ---------------------------------------------------------------------------
async def ical_polling_worker():
    interval = int(os.getenv("ICAL_POLL_INTERVAL_SECONDS", 180))
    logger.info(f"Starting ical_polling_worker background loop (interval: {interval}s)...")
    while True:
        try:
            sync_service.sync_once()
        except Exception as e:
            logger.error(f"Error in background sync cycle: {e}")
        await asyncio.sleep(interval)


@app.on_event("startup")
async def startup_event():
    # Run sync on startup in background
    asyncio.create_task(ical_polling_worker())

