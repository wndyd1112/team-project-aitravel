import math
from typing import Dict, List, Optional, Tuple

from schemas import ItineraryRequest, Location


class CSPOptimizer:
    """Score candidate places using user preferences, supplied rank, and current position."""

    def __init__(
        self,
        request: ItineraryRequest,
        duration_matrix: Optional[Dict[str, Dict[str, int]]] = None,
    ):
        self.request = request
        self.start_location = request.startLocation
        self.styles = request.styles
        self.locations = request.locations
        self.transport = request.transport.upper()
        self.duration_matrix = duration_matrix or {}

    def _haversine_distance(self, loc1: Location, loc2: Location) -> float:
        """Return straight-line distance in kilometers."""
        earth_radius_km = 6371.0
        lat1, lon1 = math.radians(loc1.latitude), math.radians(loc1.longitude)
        lat2, lon2 = math.radians(loc2.latitude), math.radians(loc2.longitude)
        dlat, dlon = lat2 - lat1, lon2 - lon1
        a = (
            math.sin(dlat / 2) ** 2
            + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
        )
        a = min(1.0, max(0.0, a))
        return earth_radius_km * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))

    def calculate_location_score(
        self,
        loc: Location,
        origin: Optional[Location] = None,
    ) -> float:
        """Score a place using preference order, supplied rank, and distance to origin."""
        score = 100.0
        if loc.style in self.styles:
            priority_index = self.styles.index(loc.style)
            score += {0: 30.0, 1: 20.0, 2: 10.0}.get(priority_index, 0.0)

        # Prefer the current anchor's related-place rank; keep old clients compatible.
        selection_rank = (
            loc.related_rank
            if loc.related_rank is not None
            else (loc.rank if loc.rank is not None else 999)
        )
        score -= min(max(selection_rank, 0) * 2.0, 40.0)

        origin = origin or self.start_location
        if origin is not None:
            score -= min(self._haversine_distance(origin, loc) * 1.5, 30.0)

        return max(score, 0.0)

    def filter_and_rank_by_csp(
        self,
        origin: Optional[Location] = None,
        locations: Optional[List[Location]] = None,
    ) -> List[Tuple[Location, float]]:
        """Rank the supplied candidate pool relative to the current location."""
        candidates = self.locations if locations is None else locations
        scored = [(loc, self.calculate_location_score(loc, origin)) for loc in candidates]
        scored.sort(key=lambda item: item[1], reverse=True)
        return scored

    def get_travel_time(self, origin: Location, dest: Location) -> int:
        """Return travel time in minutes, using a supplied matrix or a distance estimate."""
        origin_id, dest_id = str(origin.id), str(dest.id)
        duration_sec = self.duration_matrix.get(origin_id, {}).get(dest_id)
        if duration_sec is not None:
            return max(0, math.ceil(duration_sec / 60))

        distance_km = self._haversine_distance(origin, dest)
        speed_kmh = {"DRIVING": 30.0, "WALK": 4.0}.get(self.transport, 20.0)
        if distance_km == 0:
            return 0
        return max(5, math.ceil(distance_km / speed_kmh * 60))

    def calculate_wait_time(self, rank: int, arrival_hour: int) -> int:
        wait_time = 0
        if rank is not None and 0 < rank <= 50:
            wait_time += 15
        if arrival_hour in [11, 12, 13, 17, 18, 19]:
            wait_time += 15
        return wait_time

    def get_stay_duration(self, style: str) -> int:
        category_map = {
            "ATTRACTION": 120,
            "ACTIVITY": 90,
            "CULTURE": 90,
            "RESTAURANT": 60,
            "CAFE": 45,
        }
        aliases = {
            "관광": "ATTRACTION",
            "액티비티": "ACTIVITY",
            "문화": "CULTURE",
            "맛집": "RESTAURANT",
            "식당": "RESTAURANT",
            "음식점": "RESTAURANT",
            "카페": "CAFE",
            "CAFÉ": "CAFE",
        }
        category = style.strip().upper()
        return category_map.get(aliases.get(category, category), 60)

    def calculate_rating(self, rank: int) -> float:
        if rank <= 1:
            return 4.9
        if rank <= 3:
            return 4.8
        if rank <= 10:
            return 4.5
        return 4.0

    def optimize_itinerary(self) -> Dict:
        """Build a single-day draft from the current candidate pool."""
        current_location = self.start_location
        current_minute = 540
        schedule = []
        total_travel_time = 0
        total_wait_time = 0
        remaining = list(self.locations)

        while remaining and current_location is not None:
            ranked = self.filter_and_rank_by_csp(current_location, remaining)
            next_location, score = ranked[0]
            travel_time = self.get_travel_time(current_location, next_location)
            current_minute += travel_time
            arrival_minute = current_minute
            rank = next_location.rank if next_location.rank is not None else 999
            wait_time = self.calculate_wait_time(rank, arrival_minute // 60)
            current_minute += wait_time
            stay_duration = self.get_stay_duration(next_location.style)
            departure_minute = current_minute + stay_duration

            schedule.append({
                "location": next_location,
                "score": score,
                "travel_time_from_prev": travel_time,
                "wait_time": wait_time,
                "stay_duration": stay_duration,
                "arrival_minute": arrival_minute,
                "departure_minute": departure_minute,
            })
            current_minute = departure_minute
            total_travel_time += travel_time
            total_wait_time += wait_time
            current_location = next_location
            remaining = [loc for loc in remaining if loc.id != next_location.id]
            if current_minute >= 21 * 60:
                break

        return {
            "schedule": schedule,
            "total_travel_time": total_travel_time,
            "total_wait_time": total_wait_time,
        }

