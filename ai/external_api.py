import asyncio
import logging
import math
import os
from pathlib import Path
from typing import Dict, List, Tuple

import httpx

from schemas import Location

logger = logging.getLogger(__name__)

NAVER_DIRECTIONS_URL = "https://naveropenapi.apigw.ntruss.com/map-direction/v1/driving"
ODSAY_TRANSIT_URL = "https://api.odsay.com/v1/api/searchPubTransPathT"
DEFAULT_TIMEOUT = httpx.Timeout(8.0, connect=3.0)
MAX_CONCURRENT_REQUESTS = 8


def _load_local_env() -> None:
    """Load simple KEY=VALUE entries from ai/.env without overriding process env."""
    env_path = Path(__file__).resolve().with_name(".env")
    if not env_path.is_file():
        return

    try:
        lines = env_path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        logger.warning("Could not read local environment file: %s", type(exc).__name__)
        return

    for line in lines:
        value = line.strip()
        if not value or value.startswith("#"):
            continue
        if value.startswith("export "):
            value = value[7:].lstrip()
        key, separator, raw_value = value.partition("=")
        if not separator:
            continue
        key = key.strip()
        raw_value = raw_value.strip()
        if len(raw_value) >= 2 and raw_value[0] == raw_value[-1] and raw_value[0] in "\"'":
            raw_value = raw_value[1:-1]
        if key:
            os.environ.setdefault(key, raw_value)


_load_local_env()
NAVER_CLIENT_ID = os.getenv("NAVER_CLIENT_ID")
NAVER_CLIENT_SECRET = os.getenv("NAVER_CLIENT_SECRET")
ODSAY_API_KEY = os.getenv("ODSAY_API_KEY")


def calculate_haversine_minutes(
    origin: Location,
    dest: Location,
    speed_kmh: float = 4.0,
) -> int:
    """Return straight-line fallback travel time in seconds."""
    if speed_kmh <= 0:
        raise ValueError("speed_kmh must be greater than zero")

    lat1 = math.radians(origin.latitude)
    lon1 = math.radians(origin.longitude)
    lat2 = math.radians(dest.latitude)
    lon2 = math.radians(dest.longitude)
    dlat = lat2 - lat1
    dlon = lon2 - lon1

    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    )
    # Guard against tiny floating-point drift outside [0, 1].
    a = min(1.0, max(0.0, a))
    distance_km = 6371.0 * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return max(300, math.ceil(distance_km / speed_kmh * 3600))


def _fallback_speed(mode: str) -> float:
    return {"DRIVING": 30.0, "TRANSIT": 20.0, "WALK": 4.0}[mode]


async def fetch_duration_async(
    client: httpx.AsyncClient,
    origin: Location,
    dest: Location,
    mode: str = "TRANSIT",
) -> Tuple[str, str, int]:
    """Return (origin id, destination id, estimated duration in seconds)."""
    mode = mode.upper()
    if mode not in {"DRIVING", "WALK", "TRANSIT"}:
        raise ValueError(f"Unsupported transport mode: {mode}")

    origin_id, dest_id = str(origin.id), str(dest.id)
    if origin.id == dest.id:
        return origin_id, dest_id, 0

    if mode == "WALK":
        seconds = calculate_haversine_minutes(origin, dest, speed_kmh=4.0)
        return origin_id, dest_id, seconds

    try:
        if mode == "DRIVING":
            if not NAVER_CLIENT_ID or not NAVER_CLIENT_SECRET:
                raise RuntimeError("Naver Directions credentials are not configured")
            response = await client.get(
                NAVER_DIRECTIONS_URL,
                params={
                    "start": f"{origin.longitude},{origin.latitude}",
                    "goal": f"{dest.longitude},{dest.latitude}",
                    "option": "traoptimal",
                },
                headers={
                    "X-NCP-APIGW-API-KEY-ID": NAVER_CLIENT_ID,
                    "X-NCP-APIGW-API-KEY": NAVER_CLIENT_SECRET,
                },
            )
            response.raise_for_status()
            payload = response.json()
            routes = payload.get("route", {}).get("traoptimal", [])
            duration_ms = routes[0].get("summary", {}).get("duration") if routes else None
            if not isinstance(duration_ms, (int, float)) or duration_ms <= 0:
                raise ValueError("Naver Directions response did not contain a valid duration")
            return origin_id, dest_id, math.ceil(duration_ms / 1000)

        if not ODSAY_API_KEY:
            raise RuntimeError("ODsay API key is not configured")
        response = await client.get(
            ODSAY_TRANSIT_URL,
            params={
                "SX": origin.longitude,
                "SY": origin.latitude,
                "EX": dest.longitude,
                "EY": dest.latitude,
                "apiKey": ODSAY_API_KEY,
            },
        )
        response.raise_for_status()
        payload = response.json()
        routes = payload.get("result", {}).get("path", [])
        total_minutes = routes[0].get("info", {}).get("totalTime") if routes else None
        if not isinstance(total_minutes, (int, float)) or total_minutes <= 0:
            raise ValueError("ODsay response did not contain a valid route duration")
        return origin_id, dest_id, math.ceil(total_minutes * 60)

    except (httpx.HTTPError, ValueError, RuntimeError, KeyError, TypeError) as exc:
        status_code = (
            exc.response.status_code
            if isinstance(exc, httpx.HTTPStatusError)
            else None
        )
        logger.warning(
            "%s route lookup failed (%s%s); using straight-line estimate",
            mode,
            type(exc).__name__,
            f", status={status_code}" if status_code is not None else "",
        )
        seconds = calculate_haversine_minutes(
            origin,
            dest,
            speed_kmh=_fallback_speed(mode),
        )
        return origin_id, dest_id, seconds


async def fetch_travel_times_async(
    origin: Location,
    destinations: List[Location],
    mode: str = "TRANSIT",
) -> Dict[str, int]:
    """Fetch only the current-origin-to-shortlist legs; return minutes by destination ID."""
    mode = mode.upper()
    if mode not in {"DRIVING", "WALK", "TRANSIT"}:
        raise ValueError(f"Unsupported transport mode: {mode}")

    unique_destinations = []
    seen_ids = set()
    for destination in destinations:
        destination_id = str(destination.id)
        if destination_id != str(origin.id) and destination_id not in seen_ids:
            unique_destinations.append(destination)
            seen_ids.add(destination_id)

    semaphore = asyncio.Semaphore(MAX_CONCURRENT_REQUESTS)
    limits = httpx.Limits(
        max_connections=MAX_CONCURRENT_REQUESTS,
        max_keepalive_connections=MAX_CONCURRENT_REQUESTS,
    )
    async with httpx.AsyncClient(timeout=DEFAULT_TIMEOUT, limits=limits) as client:
        async def fetch_limited(destination: Location):
            async with semaphore:
                return await fetch_duration_async(client, origin, destination, mode)

        results = await asyncio.gather(
            *(fetch_limited(destination) for destination in unique_destinations)
        )

    return {
        dest_id: math.ceil(duration_sec / 60)
        for _origin_id, dest_id, duration_sec in results
    }

