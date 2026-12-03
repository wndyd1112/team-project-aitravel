import asyncio

import httpx

from external_api import (
    NAVER_CLIENT_ID,
    NAVER_CLIENT_SECRET,
    fetch_duration_async,
)
from schemas import Location


async def test_naver_driving() -> int:
    if not NAVER_CLIENT_ID or not NAVER_CLIENT_SECRET:
        raise RuntimeError(
            "Set NAVER_CLIENT_ID and NAVER_CLIENT_SECRET in ai/.env before running this check."
        )

    # Example coordinates: Busan Station to Haeundae Beach.
    origin = Location(
        id=1,
        name="Busan Station",
        latitude=35.115,
        longitude=129.042,
        style="ATTRACTION",
    )
    destination = Location(
        id=2,
        name="Haeundae Beach",
        latitude=35.158,
        longitude=129.160,
        style="ATTRACTION",
    )

    async with httpx.AsyncClient(timeout=httpx.Timeout(8.0, connect=3.0)) as client:
        _, _, duration_sec = await fetch_duration_async(
            client,
            origin,
            destination,
            mode="DRIVING",
        )

    print(f"Estimated driving time: {duration_sec // 60} minutes")
    return duration_sec


if __name__ == "__main__":
    asyncio.run(test_naver_driving())
