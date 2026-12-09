import asyncio
import logging
import math
import os
from pathlib import Path
from typing import Dict, List, Tuple

import httpx

from schemas import Location, RouteSegment, TravelRouteInfo

logger = logging.getLogger(__name__)

NAVER_DIRECTIONS_URL = "https://maps.apigw.ntruss.com/map-direction/v1/driving"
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


def _haversine_distance_meters(origin: Location, dest: Location) -> float:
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
    a = min(1.0, max(0.0, a))
    return 6371.0 * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)) * 1000


async def fetch_duration_async(
    client: httpx.AsyncClient,
    origin: Location,
    dest: Location,
    mode: str = "TRANSIT",
) -> Tuple[str, str, int]:
    """Return (origin id, destination id, estimated duration in seconds)."""
    origin_id, dest_id, route = await fetch_route_async(client, origin, dest, mode)
    return origin_id, dest_id, route.duration_minutes * 60


def build_estimated_route(
    origin: Location,
    dest: Location,
    mode: str,
    duration_seconds: int,
) -> TravelRouteInfo:
    distance_meters = round(_haversine_distance_meters(origin, dest))
    duration_minutes = math.ceil(duration_seconds / 60)
    return TravelRouteInfo(
        transport_mode=mode,
        duration_minutes=duration_minutes,
        distance_meters=distance_meters,
        route_source="ESTIMATE",
        segments=[
            RouteSegment(
                transport_mode=mode,
                duration_minutes=duration_minutes,
                distance_meters=distance_meters,
            )
        ],
    )


def _lane_name(lane_data) -> str | None:
    if isinstance(lane_data, dict):
        lanes = [lane_data]
    elif isinstance(lane_data, list):
        lanes = lane_data
    else:
        lanes = []
    names = []
    for lane in lanes:
        if not isinstance(lane, dict):
            continue
        name = lane.get("nameKor") or lane.get("name") or lane.get("busNo")
        if name and str(name) not in names:
            names.append(str(name))
    return " · ".join(names) or None


async def fetch_route_async(
    client: httpx.AsyncClient,
    origin: Location,
    dest: Location,
    mode: str = "TRANSIT",
) -> Tuple[str, str, TravelRouteInfo]:
    """Return route details used for the selected origin-to-destination leg."""
    mode = mode.upper()
    if mode not in {"DRIVING", "WALK", "TRANSIT"}:
        raise ValueError(f"Unsupported transport mode: {mode}")

    origin_id, dest_id = str(origin.id), str(dest.id)
    if origin.id == dest.id:
        return origin_id, dest_id, TravelRouteInfo(
            transport_mode=mode,
            duration_minutes=0,
            distance_meters=0,
            route_source="ESTIMATE",
        )

    if mode == "WALK":
        seconds = calculate_haversine_minutes(origin, dest, speed_kmh=4.0)
        return origin_id, dest_id, build_estimated_route(origin, dest, mode, seconds)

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
            selected_route = routes[0] if routes else {}
            summary = selected_route.get("summary", {})
            duration_ms = summary.get("duration")
            if not isinstance(duration_ms, (int, float)) or duration_ms <= 0:
                raise ValueError("Naver Directions response did not contain a valid duration")
            duration_minutes = math.ceil(duration_ms / 60000)
            guide_segments = []
            for guide in selected_route.get("guide", []):
                if not isinstance(guide, dict):
                    continue
                guide_segments.append(
                    RouteSegment(
                        transport_mode="DRIVING",
                        instruction=guide.get("instructions"),
                        duration_minutes=math.ceil(guide.get("duration", 0) / 60000),
                        distance_meters=guide.get("distance"),
                    )
                )
            return origin_id, dest_id, TravelRouteInfo(
                transport_mode=mode,
                duration_minutes=duration_minutes,
                distance_meters=summary.get("distance"),
                route_source="NAVER",
                segments=guide_segments,
            )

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
        selected_route = routes[0] if routes else {}
        info = selected_route.get("info", {})
        total_minutes = info.get("totalTime")
        if not isinstance(total_minutes, (int, float)) or total_minutes <= 0:
            raise ValueError("ODsay response did not contain a valid route duration")
        sub_paths = selected_route.get("subPath", [])
        mode_names = {1: "SUBWAY", 2: "BUS", 3: "WALK", 4: "RAIL", 5: "EXPRESS_BUS", 6: "INTERCITY_BUS", 7: "AIR"}
        segments = []
        for sub_path in sub_paths:
            if not isinstance(sub_path, dict):
                continue
            try:
                traffic_type = int(sub_path.get("trafficType"))
            except (TypeError, ValueError):
                traffic_type = 0
            section_minutes = sub_path.get("sectionTime", 0)
            start_x, start_y = sub_path.get("startX"), sub_path.get("startY")
            end_x, end_y = sub_path.get("endX"), sub_path.get("endY")
            segments.append(
                RouteSegment(
                    transport_mode=mode_names.get(traffic_type, "OTHER"),
                    line_name=_lane_name(sub_path.get("lane")),
                    start_name=sub_path.get("startName"),
                    end_name=sub_path.get("endName"),
                    duration_minutes=int(section_minutes or 0),
                    distance_meters=sub_path.get("distance"),
                    station_count=sub_path.get("stationCount"),
                    direction=sub_path.get("way"),
                    start_latitude=start_y,
                    start_longitude=start_x,
                    end_latitude=end_y,
                    end_longitude=end_x,
                )
            )
        ride_segments = sum(segment.transport_mode in {"BUS", "SUBWAY", "RAIL", "EXPRESS_BUS", "INTERCITY_BUS", "AIR"} for segment in segments)
        return origin_id, dest_id, TravelRouteInfo(
            transport_mode=mode,
            duration_minutes=math.ceil(total_minutes),
            distance_meters=info.get("totalDistance"),
            transfer_count=max(0, ride_segments - 1),
            route_source="ODSAY",
            segments=segments,
        )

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
        return origin_id, dest_id, build_estimated_route(origin, dest, mode, seconds)


async def fetch_travel_routes_async(
    origin: Location,
    destinations: List[Location],
    mode: str = "TRANSIT",
) -> Dict[str, TravelRouteInfo]:
    """Fetch route data once for a candidate batch; callers return only selected legs."""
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
                return await fetch_route_async(client, origin, destination, mode)

        results = await asyncio.gather(
            *(fetch_limited(destination) for destination in unique_destinations)
        )
    return {dest_id: route for _origin_id, dest_id, route in results}


async def fetch_travel_times_async(
    origin: Location,
    destinations: List[Location],
    mode: str = "TRANSIT",
) -> Dict[str, int]:
    """Fetch only the current-origin-to-shortlist legs; return minutes by destination ID."""
    routes = await fetch_travel_routes_async(origin, destinations, mode)
    return {dest_id: route.duration_minutes for dest_id, route in routes.items()}

