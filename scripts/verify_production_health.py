"""
Nora's Casinha — Production Health & Deployment Verification Script
==================================================================
Usage:
  python scripts/verify_production_health.py
  python scripts/verify_production_health.py --site-url https://noracasinha.com --worker-url https://api.noracasinha.com
"""

import sys
import argparse
import requests

GREEN = "\033[92m"
RED = "\033[91m"
YELLOW = "\033[93m"
RESET = "\033[0m"


def check_url(name: str, url: str, expected_status: int = 200, check_text: str = None) -> bool:
    try:
        resp = requests.get(url, timeout=8)
        if resp.status_code == expected_status:
            if check_text and check_text not in resp.text:
                print(f"  {YELLOW}⚠️  {name:<36} [{resp.status_code}] Missing text cue: '{check_text}'{RESET}")
                return False
            print(f"  {GREEN}✅  {name:<36} [{resp.status_code} OK]{RESET}")
            return True
        else:
            print(f"  {RED}❌  {name:<36} [Status: {resp.status_code}, expected {expected_status}]{RESET}")
            return False
    except Exception as e:
        print(f"  {RED}❌  {name:<36} Connection error: {e}{RESET}")
        return False


def main():
    parser = argparse.ArgumentParser(description="Verify Nora's Casinha Production Deployments")
    parser.add_argument("--site-url", default="http://localhost:8080", help="Base URL of Public Lookbook / Admin Portal")
    parser.add_argument("--worker-url", default=None, help="Base URL of Railway Worker API (optional if using Vercel Serverless)")
    parser.add_argument("--mode", default="all", choices=["all", "static", "worker", "serverless"], help="Verification mode")
    args = parser.parse_args()

    site_url = args.site_url.rstrip("/")
    worker_url = args.worker_url.rstrip("/") if args.worker_url else None

    print("\n" + "═" * 60)
    print("  Nora's Casinha — Production Health Verification")
    print("═" * 60)
    print(f"  Public / Admin Site URL: {site_url}")
    if worker_url:
        print(f"  Worker API URL:          {worker_url}")
    print(f"  Verification Mode:       {args.mode}\n")

    results = []

    if args.mode in ["all", "static"]:
        print("CHECK 1 · Front-End Lookbook & Admin Studio")
        results.append(check_url("Public Guest Lookbook", f"{site_url}/index.html", 200, "Nora's Casinha"))
        results.append(check_url("Admin Studio Portal", f"{site_url}/admin.html", 200, "Host Studio & Management Portal"))
        results.append(check_url("Master WhatsApp QR Code", f"{site_url}/assets/qr/whatsapp_qr.png", 200))

    if worker_url and args.mode in ["all", "worker"]:
        print("\nCHECK 2 · Railway Worker API & Outgoing Feeds")
        results.append(check_url("Worker Health Endpoint", f"{worker_url}/health", 200))
        results.append(check_url("Full 3 BHK Outgoing iCal", f"{worker_url}/ical/full_3bhk.ics", 200, "BEGIN:VCALENDAR"))
        results.append(check_url("2 BHK Wing Outgoing iCal", f"{worker_url}/ical/wing_2bhk.ics", 200, "BEGIN:VCALENDAR"))
        results.append(check_url("1 BHK Wing Outgoing iCal", f"{worker_url}/ical/wing_1bhk.ics", 200, "BEGIN:VCALENDAR"))

    print("\n" + "═" * 60)
    passed = sum(1 for r in results if r)
    total = len(results)
    if passed == total:
        print(f"  {GREEN}✅ All {total} production checks passed successfully!{RESET}\n")
        sys.exit(0)
    else:
        print(f"  {YELLOW}⚠️  {passed}/{total} checks passed. Review above errors.{RESET}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()

