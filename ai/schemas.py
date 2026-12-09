from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class Location(BaseModel):
    id: int
    name: str
    latitude: float
    longitude: float
    style: str
    address: Optional[str] = None
    # General place popularity rank; used for wait-time and rating estimates.
    rank: Optional[int] = 999
    # Rank relative to the current anchor in the related-tourism API result.
    related_rank: Optional[int] = Field(
        default=None,
        ge=1,
        le=50,
        description="연관 관광지 API에서 현재 기준 장소를 바탕으로 받은 순위",
    )


class ItineraryPreferences(BaseModel):
    styles: List[str] = Field(default_factory=list)
    transport: str = "TRANSIT"


class ItineraryRequest(BaseModel):
    destination: str
    startDate: str
    endDate: str
    startTime: str = "09:00"
    endTime: str = "21:00"

    # Frontend preferences passed through the backend.
    styles: List[str] = Field(default_factory=list)
    disliked: Optional[str] = ""
    transport: str = "TRANSIT"
    people: int = 1
    budget: int = 0
    startPlace: Optional[str] = ""
    endPlace: Optional[str] = ""
    endLocation: Optional[Location] = Field(
        default=None,
        description="마지막 날 종료 시각까지 도착해야 하는 장소의 좌표 정보",
    )

    # Candidate pool and starting point supplied by the backend.
    startLocation: Location = Field(
        description="필수 출발 위치의 좌표 정보",
    )
    locations: List[Location] = Field(
        default_factory=list,
        description="백엔드가 수집해 전달한 일정 후보 장소 목록",
    )


class RouteSegment(BaseModel):
    """One user-displayable segment in a selected route between two visits."""
    transport_mode: str = Field(description="WALK, BUS, SUBWAY, DRIVING 등 구간 이동수단")
    line_name: Optional[str] = None
    start_name: Optional[str] = None
    end_name: Optional[str] = None
    duration_minutes: int = 0
    distance_meters: Optional[float] = None
    station_count: Optional[int] = None
    direction: Optional[str] = None
    instruction: Optional[str] = None
    start_latitude: Optional[float] = None
    start_longitude: Optional[float] = None
    end_latitude: Optional[float] = None
    end_longitude: Optional[float] = None


class TravelRouteInfo(BaseModel):
    """Route details for the leg from the previous scheduled place."""
    transport_mode: str = Field(description="요청된 이동수단: TRANSIT, DRIVING, WALK")
    duration_minutes: int
    distance_meters: Optional[float] = None
    transfer_count: Optional[int] = None
    route_source: str = Field(description="ODSAY, NAVER 또는 ESTIMATE")
    segments: List[RouteSegment] = Field(default_factory=list)


class ScheduleItem(BaseModel):
    location: Location
    arrival_time: str
    departure_time: str
    stay_duration_minutes: int
    wait_time_minutes: int
    travel_time_from_prev_minutes: int
    estimated_rating: float
    route_from_prev: Optional[TravelRouteInfo] = Field(
        default=None,
        description="이전 장소에서 현재 장소까지의 선택된 경로 상세. 하루 첫 장소는 출발지 기준",
    )


class DaySchedule(BaseModel):
    day: int
    date: str
    schedule: List[ScheduleItem]


class ItineraryResponse(BaseModel):
    days: List[DaySchedule]
    total_locations: int
    total_travel_time_minutes: int



class FixedVisit(BaseModel):
    """A user-selected visit that must remain in the revised itinerary."""
    day: int = Field(ge=1)
    location: Location
    arrival_time: str = Field(description="HH:MM")
    departure_time: Optional[str] = Field(default=None, description="HH:MM; omitted to use the estimated visit duration")
    allow_repeat: bool = Field(default=False, alias="allowRepeat", description="사용자가 같은 장소의 반복 방문을 명시적으로 원하는 경우 true")
    nearby_candidates: List[Location] = Field(
        default_factory=list,
        alias="nearbyCandidates",
        description="이 고정 방문이 끝난 뒤 같은 날에만 사용할 주변 후보",
    )


class ItineraryRevisionRequest(BaseModel):
    """Rebuild an itinerary while preserving user-pinned visits."""
    itinerary_request: ItineraryRequest = Field(alias="itineraryRequest")
    current_itinerary: ItineraryResponse = Field(alias="currentItinerary")
    regenerate_from_day: int = Field(ge=1, alias="regenerateFromDay")
    regenerate_scope: str = Field(default="DAY", alias="regenerateScope", description="DAY: 지정한 하루만, FROM_TIME: 지정 시간 이후 전 일정, TRIP: 전체 일정")
    regenerate_from_time: Optional[str] = Field(default=None, alias="regenerateFromTime", description="HH:MM; preserve earlier visits on this day")
    fixed_visits: List[FixedVisit] = Field(default_factory=list, alias="fixedVisits")
    excluded_location_ids: List[int] = Field(default_factory=list, alias="excludedLocationIds")

    model_config = ConfigDict(populate_by_name=True)