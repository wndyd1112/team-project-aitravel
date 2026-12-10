from datetime import datetime, time, timedelta
import math
import re
from typing import Dict, List, Optional, Tuple

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from external_api import build_estimated_route, fetch_travel_routes_async
from optimizer import CSPOptimizer
from schemas import (
    DaySchedule,
    FixedVisit,
    ItineraryPreferences,
    ItineraryRevisionRequest,
    ItineraryRequest,
    ItineraryResponse,
    Location,
    TravelRouteInfo,
    ScheduleItem,
)

router = APIRouter(prefix="/api/v1", tags=["Itinerary"])
SUPPORTED_TRANSPORTS = {"TRANSIT", "DRIVING", "WALK"}
ROUTE_SHORTLIST_SIZE = 8
TRAVEL_TIME_SCORE_WEIGHT = 0.75
MEAL_WINDOWS = ((time(11, 30), time(14, 0)), (time(17, 30), time(20, 0)))
RESTAURANT_STYLES = {"RESTAURANT", "맛집", "식당", "음식점"}
CAFE_STYLES = {"CAFE", "CAFÉ", "카페"}
MAX_CAFES_PER_DAY = 1


def _is_restaurant(location: Location) -> bool:
    return location.style.strip().upper() in RESTAURANT_STYLES


def _is_cafe(location: Location) -> bool:
    return location.style.strip().upper() in CAFE_STYLES


def _same_place(left: Location, right: Location) -> bool:
    """Match stable IDs or identical names whose coordinates are within 50 m."""
    if left.id == right.id:
        return True
    normalize = lambda value: re.sub(r"\s+", "", value or "").casefold()
    if not normalize(left.name) or normalize(left.name) != normalize(right.name):
        return False
    lat1, lon1 = math.radians(left.latitude), math.radians(left.longitude)
    lat2, lon2 = math.radians(right.latitude), math.radians(right.longitude)
    dlat, dlon = lat2 - lat1, lon2 - lon1
    value = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    value = min(1.0, max(0.0, value))
    distance_km = 6371.0 * 2 * math.atan2(math.sqrt(value), math.sqrt(1.0 - value))
    return distance_km <= 0.05


@router.post("/optimize-itinerary", response_model=ItineraryResponse)
async def optimize_itinerary(request: ItineraryRequest):
    """Select places from the backend-provided candidates and build a multi-day itinerary."""
    if not request.locations:
        raise HTTPException(
            status_code=400,
            detail="최소 1개 이상의 후보 장소가 필요합니다.",
        )
    if request.startLocation is None:
        raise HTTPException(
            status_code=400,
            detail="여행 시작 지점이 필요합니다.",
        )
    if request.transport.upper() not in SUPPORTED_TRANSPORTS:
        raise HTTPException(
            status_code=400,
            detail="이동 수단은 TRANSIT, DRIVING, WALK 중 하나여야 합니다.",
        )

    try:
        first_date = datetime.strptime(request.startDate, "%Y-%m-%d").date()
        last_date = datetime.strptime(request.endDate, "%Y-%m-%d").date()
        daily_start = datetime.strptime(request.startTime, "%H:%M").time()
        daily_end = datetime.strptime(request.endTime, "%H:%M").time()
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=400,
            detail="날짜는 YYYY-MM-DD, 시간은 HH:MM 형식이어야 합니다.",
        )

    if last_date < first_date:
        raise HTTPException(
            status_code=400,
            detail="여행 종료일은 시작일보다 빠를 수 없습니다.",
        )
    if daily_end <= daily_start:
        raise HTTPException(
            status_code=400,
            detail="하루 종료 시각은 시작 시각보다 늦어야 합니다.",
        )

    optimizer = CSPOptimizer(request)
    terminal_cache = {}
    # IDs are unique in the route pool; the start location itself is not a visit candidate.
    pending_by_id = {}
    for location in request.locations:
        if _same_place(location, request.startLocation) or (
            request.endLocation is not None and _same_place(location, request.endLocation)
        ):
            continue
        if any(_same_place(location, existing) for existing in pending_by_id.values()):
            continue
        pending_by_id[str(location.id)] = location
    pending = list(pending_by_id.values())
    scheduled_ids = set()
    route_cache: Dict[Tuple[str, str, str], TravelRouteInfo] = {}
    schedule_days: List[DaySchedule] = []
    total_travel_time_min = 0

    total_days = (last_date - first_date).days + 1
    for day_offset in range(total_days):
        current_date = first_date + timedelta(days=day_offset)
        current_time = datetime.combine(current_date, daily_start)
        day_end = datetime.combine(current_date, daily_end)
        current_location = request.startLocation
        terminal = request.endLocation if current_date == last_date else None
        schedule_items: List[ScheduleItem] = []

        days_left = total_days - day_offset
        restaurant_count = sum(_is_restaurant(loc) for loc in pending)
        other_target = math.ceil((len(pending) - restaurant_count) / days_left)
        meal_target = min(len(MEAL_WINDOWS), math.ceil(restaurant_count / days_left))
        meal_windows = [
            (datetime.combine(current_date, start), datetime.combine(current_date, end))
            for start, end in MEAL_WINDOWS
            if daily_start < end and daily_end > start
        ]
        meal_slots_used = set()
        other_count = cafe_count = 0

        while pending:
            available_meals = [
                (index, start, end)
                for index, (start, end) in enumerate(meal_windows)
                if index not in meal_slots_used and current_time < end
            ] if len(meal_slots_used) < meal_target else []
            restaurants = [loc for loc in pending if _is_restaurant(loc)] if available_meals else []
            others = [
                loc for loc in pending
                if not _is_restaurant(loc) and (not _is_cafe(loc) or cafe_count < MAX_CAFES_PER_DAY)
            ] if other_count < other_target else []
            next_meal_start = available_meals[0][1] if restaurants else None
            meal_due = next_meal_start is not None and current_time >= next_meal_start
            candidate_groups = [restaurants, others] if meal_due else [others]
            chosen = None

            # Keep meal candidates ahead of other visits once a meal window opens.
            batches = []
            for candidates in candidate_groups:
                ranked = optimizer.filter_and_rank_by_csp(origin=current_location, locations=candidates)
                batches.extend(
                    ranked[offset : offset + ROUTE_SHORTLIST_SIZE]
                    for offset in range(0, len(ranked), ROUTE_SHORTLIST_SIZE)
                )
            for batch in batches:
                cache_prefix = (request.transport.upper(), str(current_location.id))
                missing = [
                    location
                    for location, _score in batch
                    if (*cache_prefix, str(location.id)) not in route_cache
                ]
                if missing:
                    try:
                        travel_routes = await fetch_travel_routes_async(
                            current_location,
                            missing,
                            request.transport,
                        )
                    except Exception:
                        travel_routes = {}
                    for location in missing:
                        route = travel_routes.get(str(location.id))
                        if route is None:
                            route = TravelRouteInfo(
                                transport_mode=request.transport.upper(),
                                duration_minutes=optimizer.get_travel_time(current_location, location),
                                route_source="ESTIMATE",
                            )
                        route_cache[(*cache_prefix, str(location.id))] = route

                feasible = []
                for location, base_score in batch:
                    route = route_cache[(*cache_prefix, str(location.id))]
                    travel_time = route.duration_minutes
                    arrival_time = current_time + timedelta(minutes=travel_time)
                    meal_slot = None
                    if _is_restaurant(location):
                        meal_slot = next(
                            (index for index, start, end in available_meals if start <= arrival_time < end),
                            None,
                        )
                        if meal_slot is None:
                            continue
                    rank = location.rank if location.rank is not None else 999
                    wait_time = optimizer.calculate_wait_time(rank, arrival_time.hour)
                    stay_duration = optimizer.get_stay_duration(location.style)
                    departure_time = arrival_time + timedelta(
                        minutes=wait_time + stay_duration
                    )
                    if (
                        departure_time <= day_end
                        and (next_meal_start is None or meal_due or departure_time <= next_meal_start)
                    ):
                        if terminal is not None:
                            onward = await _terminal_route(location, terminal, request.transport, optimizer, terminal_cache)
                            if departure_time + timedelta(minutes=onward.duration_minutes) > day_end:
                                continue
                        straight_distance = optimizer._haversine_distance(
                            current_location,
                            location,
                        )
                        # Replace the straight-line distance penalty with actual route time.
                        selection_score = (
                            base_score
                            + min(straight_distance * 1.5, 30.0)
                            - travel_time * TRAVEL_TIME_SCORE_WEIGHT
                        )
                        feasible.append((
                            selection_score,
                            -travel_time,
                            location,
                            travel_time,
                            arrival_time,
                            wait_time,
                            stay_duration,
                            departure_time,
                            meal_slot,
                        ))

                if feasible:
                    chosen = max(feasible, key=lambda option: (option[0], option[1]))
                    break

            if chosen is None:
                if next_meal_start is not None and not meal_due:
                    current_time = next_meal_start
                    continue
                if meal_due:
                    meal_end = available_meals[0][2]
                    current_time = meal_end
                    continue
                break

            (
                _selection_score,
                _travel_tiebreak,
                location,
                travel_time,
                arrival_time,
                wait_time,
                stay_duration,
                departure_time,
                meal_slot,
            ) = chosen
            if meal_slot is not None:
                meal_slots_used.add(meal_slot)
            else:
                other_count += 1
                cafe_count += int(_is_cafe(location))
            rank = location.rank if location.rank is not None else 999
            schedule_items.append(
                ScheduleItem(
                    location=location,
                    arrival_time=arrival_time.strftime("%H:%M"),
                    departure_time=departure_time.strftime("%H:%M"),
                    stay_duration_minutes=stay_duration,
                    wait_time_minutes=wait_time,
                    travel_time_from_prev_minutes=travel_time,
                    estimated_rating=optimizer.calculate_rating(rank),
                    route_from_prev=route_cache.get(
                        (*cache_prefix, str(location.id))
                    ),
                )
            )
            scheduled_ids.add(str(location.id))
            pending = [candidate for candidate in pending if not _same_place(candidate, location)]
            current_time = departure_time
            current_location = location
            total_travel_time_min += travel_time

        if terminal is not None:
            last_departure = (
                datetime.combine(current_date, time.fromisoformat(schedule_items[-1].departure_time))
                if schedule_items else datetime.combine(current_date, daily_start)
            )
            final_stop = await _terminal_stop(
                current_location, terminal, last_departure, day_end,
                request.transport, optimizer, terminal_cache,
            )
            schedule_items.append(final_stop)
            scheduled_ids.add(str(terminal.id))
            total_travel_time_min += final_stop.travel_time_from_prev_minutes

        schedule_days.append(
            DaySchedule(
                day=day_offset + 1,
                date=current_date.isoformat(),
                schedule=schedule_items,
            )
        )

    if not scheduled_ids:
        raise HTTPException(
            status_code=400,
            detail="여행 시간 안에 배치할 수 있는 후보 장소가 없습니다.",
        )

    return ItineraryResponse(
        days=schedule_days,
        total_locations=len(scheduled_ids),
        total_travel_time_minutes=total_travel_time_min,
    )


class DayModifyRequest(BaseModel):
    day: int
    start_location: Location
    locations: List[Location]
    preferences: ItineraryPreferences
    duration_matrix: Optional[dict] = None
    date: Optional[str] = None


@router.post("/optimize/day")
async def reoptimize_day_schedule(request: DayModifyRequest):
    """특정 날짜의 후보 장소 순서를 다시 계산합니다."""
    if not request.locations:
        raise HTTPException(
            status_code=400,
            detail="일정에 최소 1개 이상의 장소가 필요합니다.",
        )

    class MockItineraryRequest:
        def __init__(self, day_request: DayModifyRequest):
            self.startLocation = day_request.start_location
            self.styles = day_request.preferences.styles
            self.locations = day_request.locations
            self.transport = day_request.preferences.transport

    try:
        optimizer = CSPOptimizer(
            MockItineraryRequest(request),
            request.duration_matrix or {},
        )
        ranked_locations = optimizer.filter_and_rank_by_csp(
            origin=request.start_location,
        )
        return {
            "status": "success",
            "message": f"{request.day}일 차 후보 장소 순서가 계산되었습니다.",
            "data": {
                "day": request.day,
                "locations": [location.dict() for location, _score in ranked_locations],
            },
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc




async def _route_details(origin: Location, destinations: List[Location], transport: str, optimizer: CSPOptimizer, cache: dict) -> Dict[int, TravelRouteInfo]:
    missing = [loc for loc in destinations if (origin.id, loc.id, transport) not in cache]
    if missing:
        try:
            values = await fetch_travel_routes_async(origin, missing, transport)
        except Exception:
            values = {}
        for loc in missing:
            route = values.get(str(loc.id))
            if route is None:
                route = build_estimated_route(
                    origin,
                    loc,
                    transport.upper(),
                    optimizer.get_travel_time(origin, loc) * 60,
                )
            cache[(origin.id, loc.id, transport)] = route
    return {loc.id: cache[(origin.id, loc.id, transport)] for loc in destinations}


async def _terminal_route(
    origin: Location, terminal: Location, transport: str, optimizer: CSPOptimizer, cache: dict,
) -> TravelRouteInfo:
    if _same_place(origin, terminal):
        return build_estimated_route(origin, terminal, transport.upper(), 0)
    routes = await _route_details(origin, [terminal], transport, optimizer, cache)
    return routes[terminal.id]


async def _terminal_stop(
    origin: Location, terminal: Location, departure: datetime, deadline: datetime,
    transport: str, optimizer: CSPOptimizer, cache: dict,
) -> ScheduleItem:
    route = await _terminal_route(origin, terminal, transport, optimizer, cache)
    arrival = departure + timedelta(minutes=route.duration_minutes)
    if arrival > deadline:
        raise HTTPException(status_code=422, detail=f"종료 시각까지 {terminal.name}에 도착할 수 없습니다.")
    arrival_text = arrival.strftime("%H:%M")
    return ScheduleItem(
        location=terminal, arrival_time=arrival_text, departure_time=arrival_text,
        stay_duration_minutes=0, wait_time_minutes=0,
        travel_time_from_prev_minutes=route.duration_minutes,
        estimated_rating=optimizer.calculate_rating(terminal.rank or 999), route_from_prev=route,
    )


def _meal_slot(arrival: time) -> Optional[int]:
    return next((index for index, (start, end) in enumerate(MEAL_WINDOWS) if start <= arrival < end), None)


async def _fill_revision_window(
    *, optimizer: CSPOptimizer, current_location: Location, current_time: datetime,
    window_end: datetime, pending: List[Location], transport: str, route_cache: dict,
    next_fixed: Optional[Tuple[FixedVisit, datetime, Optional[datetime]]] = None,
    terminal: Optional[Location] = None,
    occupied_meals: set[int],
    previous_visits: tuple[Location, ...] = (),
) -> Tuple[List[ScheduleItem], Location, datetime, List[Location]]:
    """Fill available time greedily, leaving enough time to reach the next pinned stop."""
    result: List[ScheduleItem] = []
    search_time = current_time
    while pending and search_time < window_end:
        meals = [
            (index, datetime.combine(search_time.date(), start), datetime.combine(search_time.date(), end))
            for index, (start, end) in enumerate(MEAL_WINDOWS)
            if index not in occupied_meals
            and search_time.time() < end
            and datetime.combine(search_time.date(), start) < window_end
        ]
        restaurants = [loc for loc in pending if _is_restaurant(loc)] if meals else []
        meal_start = meals[0][1] if restaurants else None
        meal_due = meal_start is not None and search_time >= meal_start
        other = [loc for loc in pending if not _is_restaurant(loc)]
        previously_visited_ids = {
            candidate.id for candidate in pending
            if any(_same_place(candidate, visit) for visit in previous_visits)
        }
        ranked = []
        for group in ([restaurants, other] if meal_due else [other]):
            candidates = optimizer.filter_and_rank_by_csp(current_location, group)
            if previous_visits:
                fresh = [entry for entry in candidates if entry[0].id not in previously_visited_ids]
                reused = [entry for entry in candidates if entry[0].id in previously_visited_ids]
                ranked.extend(fresh[:ROUTE_SHORTLIST_SIZE])
                ranked.extend(reused[:ROUTE_SHORTLIST_SIZE])
            else:
                ranked.extend(candidates[:ROUTE_SHORTLIST_SIZE])
        shortlist = [loc for loc, _ in ranked]
        leg_routes = await _route_details(current_location, shortlist, transport, optimizer, route_cache)
        chosen = None
        for location, base_score in ranked:
            route = leg_routes[location.id]
            travel = route.duration_minutes
            arrival = search_time + timedelta(minutes=travel)
            meal_slot = None
            if _is_restaurant(location):
                meal_slot = _meal_slot(arrival.time())
                if meal_slot is None or meal_slot in occupied_meals:
                    continue
            rank = location.rank or 999
            wait = optimizer.calculate_wait_time(rank, arrival.hour)
            stay = optimizer.get_stay_duration(location.style)
            departure = arrival + timedelta(minutes=wait + stay)
            if departure > window_end or (meal_start is not None and not meal_due and departure > meal_start):
                continue
            if next_fixed is not None:
                fixed, fixed_arrival, _fixed_departure = next_fixed
                onward = (await _route_details(location, [fixed.location], transport, optimizer, route_cache))[fixed.location.id].duration_minutes
                if departure + timedelta(minutes=onward) > fixed_arrival:
                    continue
            if terminal is not None:
                onward = await _terminal_route(location, terminal, transport, optimizer, route_cache)
                if departure + timedelta(minutes=onward.duration_minutes) > window_end:
                    continue
            distance = optimizer._haversine_distance(current_location, location)
            score = base_score + min(distance * 1.5, 30.0) - travel * TRAVEL_TIME_SCORE_WEIGHT
            priority = (meal_slot is not None, location.id not in previously_visited_ids, score, -travel)
            option = (priority, location, travel, arrival, wait, stay, departure, route, meal_slot)
            if chosen is None or priority > chosen[0]:
                chosen = option
        if chosen is None:
            if meal_start is None:
                break
            search_time = meals[0][2] if meal_due else meal_start
            continue
        _, location, travel, arrival, wait, stay, departure, route, meal_slot = chosen
        if meal_slot is not None:
            occupied_meals.add(meal_slot)
        rank = location.rank or 999
        result.append(ScheduleItem(
            location=location, arrival_time=arrival.strftime('%H:%M'),
            departure_time=departure.strftime('%H:%M'), stay_duration_minutes=stay,
            wait_time_minutes=wait, travel_time_from_prev_minutes=travel,
            estimated_rating=optimizer.calculate_rating(rank),
            route_from_prev=route,
        ))
        pending = [loc for loc in pending if loc.id != location.id]
        current_location, current_time = location, departure
        search_time = current_time
    return result, current_location, current_time, pending


@router.post('/revise-itinerary', response_model=ItineraryResponse)
async def revise_itinerary(request: ItineraryRevisionRequest):
    """Preserve the itinerary prefix and pinned visits, rebuilding the remaining route."""
    base, current = request.itinerary_request, request.current_itinerary
    if not current.days or request.regenerate_from_day > len(current.days):
        raise HTTPException(status_code=400, detail='재생성 시작 일자가 현재 일정 범위를 벗어났습니다.')
    if request.regenerate_scope.upper() not in {"DAY", "FROM_TIME", "TRIP"}:
        raise HTTPException(status_code=400, detail='재생성 범위는 DAY, FROM_TIME, TRIP 중 하나여야 합니다.')
    if request.regenerate_scope.upper() == 'TRIP' and request.regenerate_from_day != 1:
        raise HTTPException(status_code=400, detail='전체 재생성은 1일차부터 시작해야 합니다.')
    if base.transport.upper() not in SUPPORTED_TRANSPORTS:
        raise HTTPException(status_code=400, detail='지원하지 않는 이동 수단입니다.')
    try:
        first_date = datetime.strptime(base.startDate, '%Y-%m-%d').date()
        last_date = datetime.strptime(base.endDate, '%Y-%m-%d').date()
        day_start = datetime.strptime(base.startTime, '%H:%M').time()
        day_end = datetime.strptime(base.endTime, '%H:%M').time()
        boundary_time = datetime.strptime(request.regenerate_from_time, '%H:%M').time() if request.regenerate_from_time else day_start
        fixed_by_day = {}
        for fixed in request.fixed_visits:
            arrival_t = datetime.strptime(fixed.arrival_time, '%H:%M').time()
            departure_t = datetime.strptime(fixed.departure_time, '%H:%M').time() if fixed.departure_time else None
            fixed_by_day.setdefault(fixed.day, []).append((fixed, arrival_t, departure_t))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail='날짜 또는 시간 형식이 올바르지 않습니다. YYYY-MM-DD / HH:MM 형식을 사용해 주세요.')
    if last_date < first_date or day_end <= day_start:
        raise HTTPException(status_code=400, detail='여행 날짜와 하루 시작·종료 시간을 확인해 주세요.')
    if boundary_time < day_start or boundary_time >= day_end:
        raise HTTPException(status_code=400, detail='재생성 시작 시간은 하루 시작과 종료 사이여야 합니다.')
    if len(current.days) != (last_date - first_date).days + 1:
        raise HTTPException(status_code=400, detail='현재 일정과 여행 기간이 일치하지 않습니다.')
    if any(day.day != index for index, day in enumerate(current.days, start=1)):
        raise HTTPException(status_code=400, detail='현재 일정의 일차 번호가 순서와 일치하지 않습니다.')
    if any(day < request.regenerate_from_day or day > len(current.days) for day in fixed_by_day):
        raise HTTPException(status_code=400, detail='고정 장소의 날짜가 현재 일정 범위를 벗어났습니다.')

    if request.regenerate_scope.upper() == 'DAY' and any(day != request.regenerate_from_day for day in fixed_by_day):
        raise HTTPException(status_code=400, detail='하루 재생성에서는 수정 대상 날짜의 고정 장소만 전달해야 합니다.')

    fixed_visits = [item for values in fixed_by_day.values() for item, _a, _d in values]
    terminal = base.endLocation
    if terminal is not None and any(_same_place(item.location, terminal) for item in fixed_visits):
        raise HTTPException(status_code=409, detail="여행 종료 장소는 마지막 날의 최종 목적지로 고정됩니다.")
    fixed_groups = []
    for fixed in fixed_visits:
        group = next((items for items in fixed_groups if _same_place(items[0].location, fixed.location)), None)
        if group is None:
            fixed_groups.append([fixed])
        else:
            group.append(fixed)
    if any(len(group) > 1 and not all(item.allow_repeat for item in group) for group in fixed_groups):
        raise HTTPException(status_code=409, detail='Repeated fixed visits require allowRepeat=true for every visit.')
    for day_num, values in fixed_by_day.items():
        values.sort(key=lambda item: item[1])
        previous_departure = None
        for fixed, arrival_t, departure_t in values:
            departure_t = departure_t or (datetime.combine(first_date, arrival_t) + timedelta(minutes=CSPOptimizer(base).get_stay_duration(fixed.location.style))).time()
            if arrival_t < day_start or arrival_t >= day_end or departure_t > day_end:
                raise HTTPException(status_code=400, detail=f'{day_num}일 차 고정 장소 시간이 여행 가능 시간을 벗어났습니다.')
            if departure_t <= arrival_t or (previous_departure and arrival_t < previous_departure):
                raise HTTPException(status_code=400, detail=f'{day_num}일 차 고정 장소 시간이 겹치거나 역전되었습니다.')
            previous_departure = departure_t

    optimizer = CSPOptimizer(base)
    transport = base.transport.upper()
    route_cache = {}
    retained_ids = set()
    result_days: List[DaySchedule] = []
    for day in current.days:
        if request.regenerate_scope.upper() == 'DAY' and day.day != request.regenerate_from_day:
            result_days.append(day)
            retained_ids.update(item.location.id for item in day.schedule)
        elif day.day < request.regenerate_from_day:
            result_days.append(day)
            retained_ids.update(item.location.id for item in day.schedule)
        elif day.day == request.regenerate_from_day:
            prefix = [
                item for item in day.schedule
                if time.fromisoformat(item.departure_time) <= boundary_time
                and not (day.day == len(current.days) and terminal is not None and _same_place(item.location, terminal))
            ]
            result_days.append(DaySchedule(day=day.day, date=day.date, schedule=prefix))
            retained_ids.update(item.location.id for item in prefix)
        elif request.regenerate_scope.upper() == 'DAY':
            result_days.append(day)
            retained_ids.update(item.location.id for item in day.schedule)
        else:
            result_days.append(DaySchedule(day=day.day, date=day.date, schedule=[]))

    target_day_prefix = result_days[request.regenerate_from_day - 1].schedule
    target_day_end = datetime.strptime(target_day_prefix[-1].departure_time, '%H:%M').time() if target_day_prefix else None
    for fixed, arrival_t, _departure_t in fixed_by_day.get(request.regenerate_from_day, []):
        if arrival_t < boundary_time or (target_day_end and arrival_t < target_day_end):
            raise HTTPException(status_code=400, detail='고정 장소 시간이 보존되는 일정과 겹치거나 재생성 시작 시간보다 빠릅니다.')

    retained_locations = [item.location for day in result_days for item in day.schedule]
    for fixed in fixed_visits:
        if any(_same_place(fixed.location, kept) for kept in retained_locations) and not fixed.allow_repeat:
            raise HTTPException(status_code=409, detail='This fixed place already appears in a preserved day. Set allowRepeat=true only for an intentional repeat.')

    scoped_candidates = [candidate for fixed in fixed_visits for candidate in fixed.nearby_candidates]
    pending_map = {}
    for loc in base.locations:
        if terminal is not None and _same_place(loc, terminal):
            continue
        if any(_same_place(loc, candidate) for candidate in scoped_candidates):
            continue
        if loc.id in request.excluded_location_ids or loc.id == base.startLocation.id:
            continue
        if any(_same_place(loc, kept) for kept in retained_locations):
            continue
        if any(_same_place(loc, fixed.location) for fixed in fixed_visits):
            continue
        if any(_same_place(loc, existing) for existing in pending_map.values()):
            continue
        pending_map[loc.id] = loc
    pending = list(pending_map.values())
    unavailable_locations = [base.startLocation, *retained_locations]
    if terminal is not None:
        unavailable_locations.append(terminal)
    unavailable_locations.extend(fixed.location for fixed in fixed_visits)
    excluded_ids = set(request.excluded_location_ids)
    previous_visits = (
        tuple(item.location for item in current.days[request.regenerate_from_day - 1].schedule)
        if request.regenerate_scope.upper() == 'DAY' and boundary_time == day_start
        else ()
    )
    try:
        days_to_rebuild = ([request.regenerate_from_day] if request.regenerate_scope.upper() == 'DAY' else range(request.regenerate_from_day, len(result_days) + 1))
        for day_num in days_to_rebuild:
            date = first_date + timedelta(days=day_num - 1)
            day_schedule = result_days[day_num - 1]
            items = list(day_schedule.schedule)
            pins = fixed_by_day.get(day_num, [])
            nearby_ids = set()
            fixed_at_boundary = (
                day_num == request.regenerate_from_day
                and bool(pins)
                and pins[0][1] == boundary_time
            )
            if day_num == request.regenerate_from_day and items:
                last_item = items[-1]
                current_location = last_item.location
                current_time = datetime.combine(date, datetime.strptime(last_item.departure_time, '%H:%M').time())
                if request.regenerate_from_time and current_time.time() < boundary_time and not fixed_at_boundary:
                    current_time = datetime.combine(date, boundary_time)
            else:
                current_location = base.startLocation
                start_t = (day_start if fixed_at_boundary else boundary_time) if day_num == request.regenerate_from_day else day_start
                current_time = datetime.combine(date, start_t)
            end_dt = datetime.combine(date, day_end)
            occupied_meals = {
                slot
                for location, arrival in [
                    *((item.location, time.fromisoformat(item.arrival_time)) for item in items),
                    *((fixed.location, arrival) for fixed, arrival, _ in pins),
                ]
                if _is_restaurant(location) and (slot := _meal_slot(arrival)) is not None
            }
            for fixed, arrival_t, departure_t in pins:
                fixed_arrival = datetime.combine(date, arrival_t)
                fixed_route = None
                if day_num == request.regenerate_from_day and fixed_arrival.time() <= boundary_time:
                    segment = []
                    fixed_route = (await _route_details(current_location, [fixed.location], transport, optimizer, route_cache))[fixed.location.id]
                    travel = fixed_route.duration_minutes
                    latest_departure = fixed_arrival - timedelta(minutes=travel)
                    if latest_departure > current_time:
                        current_time = latest_departure
                else:
                    segment, current_location, current_time, pending = await _fill_revision_window(
                        optimizer=optimizer, current_location=current_location, current_time=current_time,
                        window_end=fixed_arrival, pending=pending, transport=transport, route_cache=route_cache,
                        next_fixed=(fixed, fixed_arrival, None), occupied_meals=occupied_meals,
                        previous_visits=previous_visits,
                    )
                    fixed_route = (await _route_details(current_location, [fixed.location], transport, optimizer, route_cache))[fixed.location.id]
                    travel = fixed_route.duration_minutes
                items.extend(segment)
                actual_arrival = current_time + timedelta(minutes=travel)
                if actual_arrival > fixed_arrival:
                    raise HTTPException(status_code=422, detail=f'{day_num}일 차 고정 장소 {fixed.location.name}에 요청한 시간까지 도착할 수 없습니다.')
                departure = datetime.combine(date, departure_t) if departure_t else fixed_arrival + timedelta(minutes=optimizer.get_stay_duration(fixed.location.style))
                if departure > end_dt:
                    raise HTTPException(status_code=422, detail=f'{day_num}일 차 고정 장소 {fixed.location.name}의 일정이 하루 종료 시간을 넘습니다.')
                items.append(ScheduleItem(
                    location=fixed.location, arrival_time=arrival_t.strftime('%H:%M'),
                    departure_time=departure.strftime('%H:%M'),
                    stay_duration_minutes=int((departure-fixed_arrival).total_seconds()//60),
                    wait_time_minutes=int((fixed_arrival-actual_arrival).total_seconds()//60),
                    travel_time_from_prev_minutes=travel,
                    estimated_rating=optimizer.calculate_rating(fixed.location.rank or 999),
                    route_from_prev=fixed_route,
                ))
                pending = [loc for loc in pending if loc.id != fixed.location.id]
                current_location, current_time = fixed.location, departure
                unavailable_before_visit = [
                    *unavailable_locations, *(item.location for item in items)
                ]
                for candidate in fixed.nearby_candidates:
                    if candidate.id in excluded_ids:
                        continue
                    if any(
                        _same_place(candidate, other)
                        for other in (*unavailable_before_visit, *pending)
                    ):
                        continue
                    pending.append(candidate)
                    nearby_ids.add(candidate.id)
            day_terminal = terminal if day_num == len(result_days) else None
            segment, current_location, current_time, pending = await _fill_revision_window(
                optimizer=optimizer, current_location=current_location, current_time=current_time,
                window_end=end_dt, pending=pending, transport=transport, route_cache=route_cache,
                terminal=day_terminal, occupied_meals=occupied_meals,
                previous_visits=previous_visits,
            )
            items.extend(segment)
            if day_terminal is not None:
                items.append(await _terminal_stop(
                    current_location, day_terminal, current_time, end_dt, transport, optimizer, route_cache,
                ))
            unavailable_locations.extend(item.location for item in items)
            pending = [loc for loc in pending if loc.id not in nearby_ids]
            items.sort(key=lambda item: item.arrival_time)
            result_days[day_num - 1] = DaySchedule(day=day_num, date=date.isoformat(), schedule=items)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f'일정 재생성 중 경로 계산에 실패했습니다: {type(exc).__name__}') from exc

    total_locations = sum(len(day.schedule) for day in result_days)
    total_travel = sum(item.travel_time_from_prev_minutes for day in result_days for item in day.schedule)
    return ItineraryResponse(days=result_days, total_locations=total_locations, total_travel_time_minutes=total_travel)








