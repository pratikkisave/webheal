"""CLI helper to inject or reset chaos faults against a running target-app instance."""

from __future__ import annotations

import argparse
import json
import sys

import httpx


def main() -> int:
    """Parse arguments and trigger the requested chaos endpoint."""
    parser = argparse.ArgumentParser(description="Inject faults into target-app.")
    parser.add_argument("--target-url", default="http://127.0.0.1:8001", help="Base URL of target-app")
    parser.add_argument(
        "--fault",
        required=True,
        choices=["crash", "memory_leak", "hang", "cpu_spike", "db_disconnect", "error_rate", "reset"],
        help="Fault type to inject",
    )
    parser.add_argument("--rate", type=float, default=0.5, help="Error rate (0.0-1.0) for error_rate")
    parser.add_argument("--mb", type=int, default=64, help="Memory MB to leak for memory_leak")
    parser.add_argument("--delay", type=float, default=4.0, help="Delay seconds for hang")
    parser.add_argument("--duration", type=float, default=20.0, help="Duration seconds for hang/cpu_spike")
    args = parser.parse_args()

    base = args.target_url.rstrip("/")
    endpoints: dict[str, tuple[str, dict]] = {
        "crash": ("/chaos/crash", {"exit_process": True}),
        "memory_leak": ("/chaos/memory-leak", {"mb": args.mb, "step_mb": 16, "interval_seconds": 0.05}),
        "hang": ("/chaos/hang", {"delay_seconds": args.delay, "duration_seconds": args.duration}),
        "cpu_spike": ("/chaos/cpu-spike", {"duration_seconds": args.duration, "workers": 2}),
        "db_disconnect": ("/chaos/db-disconnect", {}),
        "error_rate": ("/chaos/error-rate", {"rate": args.rate, "affect_health": False}),
        "reset": ("/chaos/reset", {}),
    }

    path, body = endpoints[args.fault]
    try:
        resp = httpx.post(f"{base}{path}", json=body, timeout=10.0)
        print(f"POST {base}{path} -> HTTP {resp.status_code}: {json.dumps(resp.json())}")
        return 0 if resp.status_code < 400 else 1
    except httpx.HTTPError as exc:
        print(f"Fault injection request error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
