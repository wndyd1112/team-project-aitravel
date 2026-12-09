import { Fragment, useEffect, useState } from "react"
import NaverMap from "../components/NaverMap"
import PlaceIcon from "../components/PlaceIcon"
import { geocodeAddress, reviseTravelPlan, searchPlaces } from "../api/travel"
import {
  DndContext,
  closestCenter,
  useDroppable,
} from "@dnd-kit/core"

import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable"

import { CSS } from "@dnd-kit/utilities"

import {
  Clock3,
  MapPin,
  Coffee,
  Landmark,
  Utensils,
  Trees,
  Trash2,
  Plus,
  X,
  Search,
  Sparkles,
  CheckCircle2,
  Circle,
  ArrowRight,
} from "lucide-react"

const dayColors = [
  { main: "#0284c7", soft: "#e0f2fe", text: "#0369a1" },
  { main: "#8b5cf6", soft: "#ede9fe", text: "#6d28d9" },
  { main: "#e11d48", soft: "#ffe4e6", text: "#be123c" },
  { main: "#d97706", soft: "#fef3c7", text: "#b45309" },
  { main: "#4f46e5", soft: "#e0e7ff", text: "#4338ca" },
]

const getArrayFrom = (value, keys) => {
  if (!value || typeof value !== "object") return null
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key]
  }
  return null
}

const getDayPlaces = (day) => getArrayFrom(day, ["places", "locations", "activities", "stops", "schedule", "items"])

const getDayNumber = (value, fallback) => {
  if (Number.isFinite(Number(value)) && Number(value) > 0) return Number(value)
  if (typeof value === "string") {
    const dayMatch = value.match(/\bday\s*(\d+)\b/i) || value.match(/(\d+)\s*일차/)
    if (dayMatch) return Number(dayMatch[1])
  }
  return fallback
}

const getRouteLegs = (place) => {
  const isRouteLeg = (item) => item && typeof item === "object" && (
    item.transport_mode || item.transportMode || item.duration_minutes != null ||
    item.durationMinutes != null || item.instruction
  )
  const seen = new Set()
  const findLegs = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 5 || seen.has(value)) return []
    seen.add(value)
    if (Array.isArray(value)) {
      if (value.length && value.some(isRouteLeg)) return value.filter(isRouteLeg)
      for (const item of value) {
        const nestedLegs = findLegs(item, depth + 1)
        if (nestedLegs.length) return nestedLegs
      }
      return []
    }
    if (isRouteLeg(value)) return [value]
    for (const [key, item] of Object.entries(value)) {
      if (/route|move|direction|leg|segment|step|transit/i.test(key)) {
        const nestedLegs = findLegs(item, depth + 1)
        if (nestedLegs.length) return nestedLegs
      }
    }
    return []
  }
  return findLegs(place)
}

const formatDuration = (minutes) => {
  const value = Number(minutes)
  if (!Number.isFinite(value) || value < 0) return ""
  if (value < 1) return "1분 미만"
  const roundedMinutes = Math.round(value)
  const hours = Math.floor(roundedMinutes / 60)
  const remainder = roundedMinutes % 60
  return hours ? `${hours}시간${remainder ? ` ${remainder}분` : ""}` : `${remainder}분`
}

const getStayMinutes = (place) => {
  const supplied = Number(place.visitDurationMinutes ?? place.visit_duration_minutes ?? place.visitDuration ?? place.visit_duration ?? place.stayMinutes ?? place.stay_minutes)
  if (Number.isFinite(supplied) && supplied > 0) return supplied
  if (!place.time || !place.endTime) return null
  const toMinutes = (value) => {
    const [hours, minutes] = value.split(":").map(Number)
    return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : null
  }
  const start = toMinutes(place.time)
  const end = toMinutes(place.endTime)
  return start !== null && end !== null && end > start ? end - start : null
}

const summarizeRouteLegs = (legs) => {
  const totalMinutes = legs.reduce((sum, leg) => sum + (Number(leg.duration_minutes ?? leg.durationMinutes) || 0), 0)
  const totalMeters = legs.reduce((sum, leg) => sum + (Number(leg.distance_meters ?? leg.distanceMeters) || 0), 0)
  const mode = legs.find((leg) => leg.transport_mode || leg.transportMode)?.transport_mode || legs.find((leg) => leg.transportMode)?.transportMode
  const modeLabel = ({ DRIVING: "자동차", WALKING: "도보", TRANSIT: "대중교통", BICYCLING: "자전거" })[String(mode || "").toUpperCase()] || mode || ""
  return {
    modeLabel,
    durationLabel: totalMinutes > 0 ? `약 ${formatDuration(totalMinutes)}` : "",
    distanceLabel: totalMeters > 0 ? (totalMeters >= 1000 ? `${(totalMeters / 1000).toFixed(1)}km` : `${Math.round(totalMeters)}m`) : "",
  }
}

const normalizeCategory = (category = "") => {
  const value = String(category).toLowerCase()
  if (/카페|coffee|cafe|dessert/.test(value)) return "카페"
  if (/맛집|음식|식당|food|restaurant/.test(value)) return "맛집"
  if (/역사|history|historic/.test(value)) return "역사"
  if (/문화|culture/.test(value)) return "문화"
  if (/액티비티|activity|activities/.test(value)) return "액티비티"
  if (/자연|공원|nature|park|beach/.test(value)) return "자연"
  if (/관광|attraction|landmark|museum|tourism/.test(value)) return "관광"
  return category || "기타"
}

const normalizeAIPlan = (response) => {
  let value = response
  if (typeof value === "string") {
    try { value = JSON.parse(value) } catch { return [] }
  }
  if (!value) return []

  const wrappers = ["itinerary", "itineraries", "days", "dayPlans", "day_plans", "dailyPlans", "daily_plans", "plan", "tripPlan", "trip_plan", "schedule", "recommendedSchedule", "recommended_schedule", "recommendations", "data", "result", "trip"]
  let entries = Array.isArray(value) ? value : getArrayFrom(value, wrappers)
  if (!entries && value && typeof value === "object") {
    for (const key of wrappers) {
      if (value[key] && typeof value[key] === "object") {
        entries = getArrayFrom(value[key], wrappers) || (Array.isArray(value[key]) ? value[key] : null)
        if (entries) break
      }
    }
  }
  if (!Array.isArray(entries)) return []

  const dayEntries = entries.filter((entry) => getDayPlaces(entry))
  if (dayEntries.length > 0) {
    return dayEntries.map((day, dayIndex) => ({
      id: getDayNumber(day.day ?? day.dayNumber ?? day.day_number ?? day.dayIndex ?? day.day_index, dayIndex + 1),
      date: day.date || day.dayDate || day.day_date || "",
      places: getDayPlaces(day).map((item, placeIndex) => {
        const itemObject = typeof item === "string" ? { name: item } : item
        const nestedPlace = itemObject?.place && typeof itemObject.place === "object"
          ? itemObject.place
          : {}
        const rawPlace = { ...nestedPlace, ...itemObject }
        const nestedLocation = rawPlace.location && typeof rawPlace.location === "object"
          ? rawPlace.location
          : {}
        const place = { ...nestedLocation, ...rawPlace }
        const name = [
          place.name,
          place.placeName,
          place.place_name,
          place.locationName,
          place.location_name,
          place.title,
          place.label,
          nestedLocation.name,
          nestedLocation.placeName,
          nestedLocation.place_name,
          nestedLocation.title,
          nestedLocation.label,
          typeof rawPlace.location === "string" ? rawPlace.location : "",
        ].find((value) => typeof value === "string" && value.trim()) || "장소명 없음"
        const start = place.time || place.visitTime || place.visit_time || place.startTime || place.start_time || place.scheduledTime || place.scheduled_time || place.arrivalTime || place.arrival_time || ""
        const end = place.endTime || place.end_time || place.finishTime || place.finish_time || place.departureTime || place.departure_time || ""
        const visitMinutes = Number(place.visitDurationMinutes ?? place.visit_duration_minutes ?? place.stay_duration_minutes ?? place.visitDuration ?? place.visit_duration ?? place.stayMinutes ?? place.stay_minutes)
        const coordinates = place.coordinates || place.position || nestedLocation.coordinates || nestedLocation.position
        return {
          ...place,
          id: place.id || `day-${dayIndex + 1}-place-${placeIndex + 1}`,
          name: name.trim(),
          time: String(start).slice(0, 5),
          endTime: String(end).slice(0, 5),
          visitDurationMinutes: Number.isFinite(visitMinutes) && visitMinutes > 0 ? visitMinutes : null,
          description: place.description || place.reason || place.desc || "",
          category: normalizeCategory(place.style || place.category || place.type || place.kind || place.categoryName || place.category_name || nestedLocation.style || ""),
          latitude: place.latitude ?? place.lat ?? coordinates?.lat ?? coordinates?.latitude,
          longitude: place.longitude ?? place.lng ?? coordinates?.lng ?? coordinates?.longitude,
          move: place.route_from_prev || place.routeFromPrev || place.move || place.route || place.routeInfo || place.route_info || place.routeDetails || place.route_details || place.directions || place.movement || place.moveInfo || place.move_info || place.legs || place.segments || place.steps,
          address: place.address || place.roadAddress || place.road_address || place.locationAddress || place.location_address || nestedLocation.address || nestedLocation.roadAddress || nestedLocation.road_address || (typeof rawPlace.location === "string" ? rawPlace.location : ""),
        }
      }),
    }))
  }

  const hasPlaceName = (entry) => {
    if (!entry || typeof entry !== "object") return false
    const location = entry.location && typeof entry.location === "object" ? entry.location : {}
    return [
      entry.name, entry.placeName, entry.place_name, entry.locationName,
      entry.location_name, entry.title, entry.label, location.name,
      location.placeName, location.place_name, location.title,
      location.label, typeof entry.location === "string" ? entry.location : "",
    ].some((value) => typeof value === "string" && value.trim())
  }
  const namedPlaces = entries.filter(hasPlaceName)
  if (namedPlaces.length === 0) return []
  const grouped = new Map()
  namedPlaces.forEach((place) => {
    const dayNumber = getDayNumber(place.day ?? place.dayNumber ?? place.day_number ?? place.dayIndex ?? place.day_index, 1)
    if (!grouped.has(dayNumber)) grouped.set(dayNumber, [])
    grouped.get(dayNumber).push(place)
  })
  return [...grouped.entries()].sort(([a], [b]) => a - b).map(([dayNumber, places]) => {
    const normalizedPlaces = normalizeAIPlan([{ places }])[0]?.places || []
    return {
      id: dayNumber,
      date: "",
      places: normalizedPlaces.map((place, placeIndex) => ({
        ...place,
        id: places[placeIndex]?.id || `day-${dayNumber}-place-${placeIndex + 1}`,
      })),
    }
  })
}


// ------------------------------------
// 시간 표시
// ------------------------------------

const formatTime = (time) => {
  if (!time) return ""

  const [hourString, minute] = time.split(":")
  const hour = Number(hourString)

  if (hour < 12) {
    return `오전 ${hour === 0 ? 12 : hour}:${minute}`
  }

  return `오후 ${hour === 12 ? 12 : hour - 12}:${minute}`
}


// ------------------------------------
// 시간 선택용 함수
// ------------------------------------

const getPeriod = (time) => {
  if (!time) return ""

  const hour = Number(time.split(":")[0])

  return hour < 12 ? "오전" : "오후"
}


const getDisplayHour = (time) => {
  if (!time) return ""

  const hour = Number(time.split(":")[0])

  return String(hour % 12 || 12)
}


// ------------------------------------
// 장소 상세정보
// ------------------------------------

const getPlaceDetail = (place) => {
  const stayMinutes = Number(place.visit_duration ?? place.visitDuration ?? place.stayMinutes)
  return {
    address: place.address || place.roadAddress || place.locationAddress || "주소 정보가 없습니다.",
    rating: place.rating ?? place.score ?? null,
    stay: place.stay || place.duration || (Number.isFinite(stayMinutes) && stayMinutes > 0 ? `${stayMinutes}분` : "체류시간 정보가 없습니다."),
    hours: place.hours || place.openingHours || place.opening_hours || "운영시간 정보가 없습니다.",
    description: place.description || place.reason || place.desc || "설명 정보가 없습니다.",
  }
}


// ------------------------------------
// 날짜 드롭존
// ------------------------------------

function DayDropZone({ dayId, children }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `day-${dayId}`,
  })

  return (
    <div
      ref={setNodeRef}
      className={`rounded-3xl transition ${
        isOver ? "bg-sky-50" : ""
      }`}
    >
      {children}
    </div>
  )
}


// ------------------------------------
// 장소 카드
// ------------------------------------

function SortablePlace({
  place,
  isEditing,
  handleChange,
  handleDelete,
  setSelectedPlace,
  onSelectPlace,
  isSelected,
  onToggleVisited,
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: place.id,
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }


  // -------------------------------
  // 시간 변경
  // -------------------------------

  const handleTimeChange = (type, value) => {
    const currentTime = place.time || "09:00"

    let hour = Number(currentTime.split(":")[0])
    let minute = currentTime.split(":")[1]

    if (type === "period") {
      if (value === "오전") {
        if (hour >= 12) {
          hour -= 12
        }
      } else {
        if (hour < 12) {
          hour += 12
        }
      }
    }


    if (type === "hour") {
      const displayHour = Number(value)

      const isPM = hour >= 12

      if (isPM) {
        hour = displayHour === 12 ? 12 : displayHour + 12
      } else {
        hour = displayHour === 12 ? 0 : displayHour
      }
    }


    if (type === "minute") {
      minute = value
    }


    const newTime =
      `${String(hour).padStart(2, "0")}:${minute}`

    handleChange(place.id, "time", newTime)
  }


  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      className={`rounded-2xl border bg-white p-4 shadow-sm transition ${
        isSelected ? "border-sky-500 ring-2 ring-sky-100" : ""
      } ${place.visited ? "border-emerald-200 bg-emerald-50/40" : ""} ${!isEditing ? "cursor-pointer hover:shadow-md" : ""}`}
      onClick={() => {
        if (!isEditing) {
          onSelectPlace?.(place)
          setSelectedPlace(place)
        }
      }}
    >
      <div className="flex items-start gap-4">

        {/* 드래그 영역 */}
        <div
          {...listeners}
          className="cursor-grab pt-1 text-gray-300 active:cursor-grabbing"
          onClick={(e) => e.stopPropagation()}
        >
          ⋮⋮
        </div>


        {/* 시간 */}
        <div
          className="w-auto shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {isEditing ? (
            <div className="flex items-center gap-1">

              {/* 오전 / 오후 */}
              <select
                value={getPeriod(place.time)}
                onChange={(e) =>
                  handleTimeChange(
                    "period",
                    e.target.value
                  )
                }
                className="rounded-lg border px-2 py-2 text-sm"
              >
                <option value="오전">오전</option>
                <option value="오후">오후</option>
              </select>


              {/* 시 */}
              <select
                value={getDisplayHour(place.time)}
                onChange={(e) =>
                  handleTimeChange(
                    "hour",
                    e.target.value
                  )
                }
                className="rounded-lg border px-2 py-2 text-sm"
              >
                {Array.from(
                  { length: 12 },
                  (_, index) => {
                    const hour = index + 1

                    return (
                      <option
                        key={hour}
                        value={hour}
                      >
                        {hour}
                      </option>
                    )
                  }
                )}
              </select>


              {/* 분 */}
              <select
                value={
                  place.time
                    ? place.time.split(":")[1]
                    : "00"
                }
                onChange={(e) =>
                  handleTimeChange(
                    "minute",
                    e.target.value
                  )
                }
                className="rounded-lg border px-2 py-2 text-sm"
              >
                {["00", "10", "20", "30", "40", "50"].map(
                  (minute) => (
                    <option
                      key={minute}
                      value={minute}
                    >
                      {minute}
                    </option>
                  )
                )}
              </select>

            </div>
          ) : (
            <div className="flex items-start gap-1.5 text-sm font-semibold text-gray-700">
              <Clock3 size={16} className="mt-0.5 shrink-0" />
              <div className="leading-5">
                <div>{place.time ? formatTime(place.time) : "시간 미정"}</div>
                {getStayMinutes(place) && <div className="text-xs font-medium text-gray-400">체류 {formatDuration(getStayMinutes(place))}</div>}
              </div>
            </div>
          )}
        </div>


        {/* 장소 내용 */}
        <div
          className="min-w-0 flex-1"
          onClick={(e) => {
            e.stopPropagation()
            if (!isEditing) {
              onSelectPlace?.(place)
              setSelectedPlace(place)
            }
          }}
        >
          {place.isNew ? (
            <div className="space-y-2">
              <input
                autoFocus
                value={place.name}
                onChange={(e) =>
                  handleChange(place.id, "name", e.target.value)
                }
                placeholder="장소 이름을 입력하세요"
                className="w-full rounded-lg border px-3 py-2 font-semibold outline-none focus:border-sky-400"
              />

              <textarea
                value={place.description}
                onChange={(e) =>
                  handleChange(place.id, "description", e.target.value)
                }
                placeholder="장소에 대한 간단한 설명을 입력하세요"
                rows={2}
                className="w-full resize-none rounded-lg border px-3 py-2 text-sm outline-none focus:border-sky-400"
              />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <PlaceIcon
                  category={place.category}
                  name={place.name}
                  size={18}
                  className={place.visited ? "text-emerald-600" : "text-sky-500"}
                />

                <h3 className={`font-bold ${place.visited ? "text-gray-500 line-through" : "text-gray-900"}`}>
                  {place.name}
                </h3>
              </div>

              <p className="mt-1 text-sm text-gray-500">
                {place.description}
              </p>

              <div className="mt-2 text-xs font-medium text-sky-500">
                {place.category}
              </div>
            </>
          )}
        </div>


        {!isEditing && (
          <button
            type="button"
            aria-label={place.visited ? `${place.name} 방문 완료 해제` : `${place.name} 방문 완료`}
            aria-pressed={Boolean(place.visited)}
            title={place.visited ? "방문 완료 해제" : "방문 완료 체크"}
            onClick={(event) => {
              event.stopPropagation()
              onToggleVisited?.(place.id)
            }}
            className={`shrink-0 rounded-full p-1 transition ${place.visited ? "text-emerald-600" : "text-gray-300 hover:text-emerald-500"}`}
          >
            {place.visited ? <CheckCircle2 size={22} /> : <Circle size={22} />}
          </button>
        )}

        {/* 삭제 버튼 */}
        {isEditing && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handleDelete(place.id)
            }}
            className="rounded-lg p-2 text-red-400 hover:bg-red-50 hover:text-red-500"
          >
            <Trash2 size={18} />
          </button>
        )}

      </div>
    </div>
  )
}


// ------------------------------------
// Result
// ------------------------------------

export default function Result({
  travelData,
  initialPlan,
  onPlanChange,
  onBack,
  onSave,
}) {
  const [plan, setPlan] = useState(() => {
    if (Array.isArray(initialPlan) && initialPlan.length > 0) {
      return initialPlan.map((day) => ({
        ...day,
        places: (day.places || []).map((place) => ({
          ...place,
          category: normalizeCategory(place.style || place.location?.style || place.category || ""),
        })),
      }))
    }
    return normalizeAIPlan(travelData?.result)
  })
  const [selectedDayId, setSelectedDayId] = useState("all")
  const [selectedCategory, setSelectedCategory] = useState("all")
  const [activePlaceId, setActivePlaceId] = useState(null)
  const [showSaveNotice, setShowSaveNotice] = useState(false)
  const [activeRoute, setActiveRoute] = useState(null)
  const [routeMapStatus, setRouteMapStatus] = useState("idle")

  useEffect(() => {
    onPlanChange?.(plan)
  }, [plan, onPlanChange])

  useEffect(() => {
    if (!showSaveNotice) return undefined
    const timeoutId = window.setTimeout(() => setShowSaveNotice(false), 2800)
    return () => window.clearTimeout(timeoutId)
  }, [showSaveNotice])

  const handleToggleVisited = (placeId) => {
    setPlan((currentPlan) => currentPlan.map((day) => ({
      ...day,
      places: day.places.map((place) =>
        place.id === placeId ? { ...place, visited: !place.visited } : place
      ),
    })))
  }

  const handleSelectPlace = (place, dayId) => {
    setSelectedDayId(dayId)
    setActivePlaceId(place.id)
  }

  const handleMapSelectPlace = (placeId, dayId) => {
    setActivePlaceId(placeId)
    setSelectedDayId(dayId)
  }

  const handleOpenRoute = (day, fromPlace, toPlace) => {
    setSelectedDayId(day.id)
    setActiveRoute({
      dayId: day.id,
      dayLabel: `DAY ${day.id} · ${getTravelDate(day)}`,
      fromPlace,
      toPlace,
      routeData: toPlace.move || toPlace.route || toPlace.movement || null,
    })
    window.setTimeout(() => {
      document.getElementById("travel-map-section")?.scrollIntoView({ behavior: "smooth", block: "center" })
    }, 0)
  }

  const [isEditing, setIsEditing] =
    useState(false)

  const [selectedPlace, setSelectedPlace] =
    useState(null)

  const [isPlaceSearchOpen, setIsPlaceSearchOpen] =
    useState(false)
  const [selectedDayIndex, setSelectedDayIndex] =
    useState(null)
  const [placeSearchText, setPlaceSearchText] =
    useState("")
  const [placeSearchResults, setPlaceSearchResults] = useState([])
  const [selectedPlaceResult, setSelectedPlaceResult] = useState(null)
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false)
  const [isRevisingItinerary, setIsRevisingItinerary] = useState(false)
  const [pendingNewPlace, setPendingNewPlace] = useState(null)
  const [isAddChoiceOpen, setIsAddChoiceOpen] = useState(false)
  const [regeneratingDayId, setRegeneratingDayId] = useState(null)
  const [newPlaceDescription, setNewPlaceDescription] =
    useState("")
  const [newPlaceCategory, setNewPlaceCategory] =
    useState("관광")
  const [newPlaceVisitTime, setNewPlaceVisitTime] = useState("18:00")

  useEffect(() => {
    const query = placeSearchText.trim()
    if (!isPlaceSearchOpen || query.length < 2 || selectedPlaceResult?.name === query) {
      const timeoutId = window.setTimeout(() => {
        setPlaceSearchResults([])
        setIsSearchingPlaces(false)
      }, 0)
      return () => window.clearTimeout(timeoutId)
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      setIsSearchingPlaces(true)
      try {
        const matches = await searchPlaces(query)
        let results = Array.isArray(matches) ? matches : []
        if (results.length === 0) {
          const addresses = await geocodeAddress(query)
          results = (Array.isArray(addresses) ? addresses : []).map((item) => ({
            name: item.address || query,
            ...item,
          }))
        }
        if (!cancelled) setPlaceSearchResults(results.slice(0, 6))
      } catch (error) {
        if (!cancelled) setPlaceSearchResults([])
        console.error("장소 검색 실패:", error)
      } finally {
        if (!cancelled) setIsSearchingPlaces(false)
      }
    }, 300)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [isPlaceSearchOpen, placeSearchText, selectedPlaceResult])


  // ----------------------------------
  // 장소 시간 업데이트
  // ----------------------------------

  const updateTimes = (places) => {
    const defaultTimes = [
      "09:00",
      "11:00",
      "13:00",
      "15:30",
      "17:30",
      "19:00",
    ]

    return places.map((place, index) => ({
      ...place,
      time:
        defaultTimes[index] ||
        place.time ||
        "19:00",
    }))
  }


  // ----------------------------------
  // 장소 수정
  // ----------------------------------

  const handleChange = (
    placeId,
    field,
    value
  ) => {
    setPlan((currentPlan) =>
      currentPlan.map((day) => {
        const hasPlace = day.places.some(
          (place) => place.id === placeId
        )

        if (!hasPlace) {
          return day
        }

        let newPlaces = day.places.map(
          (place) =>
            place.id === placeId
              ? {
                  ...place,
                  [field]: value,
                }
              : place
        )

        if (field === "time") {
          newPlaces = [...newPlaces].sort(
            (a, b) =>
              a.time.localeCompare(b.time)
          )
        }

        return {
          ...day,
          places: newPlaces,
        }
      })
    )
  }


  // ----------------------------------
  // 장소 삭제
  // ----------------------------------

  const handleDelete = (placeId) => {
    setPlan((currentPlan) =>
      currentPlan.map((day) => ({
        ...day,
        places: day.places.filter(
          (place) => place.id !== placeId
        ),
      }))
    )
  }


  // ----------------------------------
  // 장소 추가
  // ----------------------------------

  const handleAdd = (dayIndex) => {
    setSelectedDayIndex(dayIndex)
    setPlaceSearchText("")
    setPlaceSearchResults([])
    setSelectedPlaceResult(null)
    setNewPlaceDescription("")
    setNewPlaceCategory("관광")
    setNewPlaceVisitTime("18:00")
    setIsPlaceSearchOpen(true)
  }

  const handleConfirmAddPlace = () => {
    if (!selectedPlaceResult || selectedDayIndex === null || isRevisingItinerary) return
    setPendingNewPlace({ ...selectedPlaceResult, time: newPlaceVisitTime, category: newPlaceCategory, description: newPlaceDescription.trim() })
    setIsPlaceSearchOpen(false)
    setIsAddChoiceOpen(true)
  }

  const handleAddPlaceChoice = async (choice) => {
    const selectedPlace = pendingNewPlace

    if (!selectedPlace || selectedDayIndex === null || isRevisingItinerary) return

    const selectedDay = plan[selectedDayIndex]
    if (!selectedDay) return

    const categoryIcons = {
      관광: Landmark,
      맛집: Utensils,
      카페: Coffee,
      자연: Trees,
      기타: MapPin,
    }

    const newPlace = {
      id: selectedPlace.id ?? `manual-${selectedDayIndex}-${selectedDay.places.length + 1}`,
      time: selectedPlace.time || newPlaceVisitTime,
      name: selectedPlace.name,
      address: selectedPlace.address,
      latitude: Number(selectedPlace.latitude),
      longitude: Number(selectedPlace.longitude),
      description: selectedPlace.description || "",
      category: selectedPlace.category || newPlaceCategory,
      style: selectedPlace.category || newPlaceCategory,
      icon: categoryIcons[selectedPlace.category || newPlaceCategory] || Landmark,
    }

    const getCoordinates = (place) => {
      const nested = place?.location && typeof place.location === "object" ? place.location : {}
      const coordinates = place?.coordinates || place?.position || nested.coordinates || nested.position
      const latitude = Number(place?.latitude ?? place?.lat ?? nested.latitude ?? nested.lat ?? coordinates?.latitude ?? coordinates?.lat)
      const longitude = Number(place?.longitude ?? place?.lng ?? nested.longitude ?? nested.lng ?? coordinates?.longitude ?? coordinates?.lng)
      return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null
    }
    const makeLocation = (place, fallbackId) => {
      const coordinates = getCoordinates(place)
      if (!coordinates) throw new Error(`${place?.name || "장소"}의 좌표를 찾지 못했습니다.`)
      const candidateId = Number(place?.id ?? place?.locationId ?? place?.location_id)
      return {
        id: Number.isInteger(candidateId) ? candidateId : fallbackId,
        name: place?.name || place?.place_name || "장소명 없음",
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        style: place?.style || place?.category || place?.type || "관광",
        address: place?.address || place?.roadAddress || place?.road_address || null,
      }
    }
    const addMinutesToTime = (time, minutes) => {
      const [hours, mins] = String(time || "09:00").split(":").map(Number)
      const total = (hours * 60) + mins + minutes
      return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
    }
    const toRouteInfo = (place) => {
      const raw = place.route_from_prev || place.routeFromPrev || place.move
      if (!raw) return null
      const segments = Array.isArray(raw) ? raw : Array.isArray(raw.segments) ? raw.segments : []
      const routeLike = Array.isArray(raw) || raw.transport_mode || raw.transportMode || raw.duration_minutes != null || raw.distance_meters != null || segments.length > 0
      if (!routeLike) return null
      const durationFromSegments = segments.reduce((total, segment) => total + (Number(segment.duration_minutes ?? segment.durationMinutes) || 0), 0)
      const distances = segments.map((segment) => Number(segment.distance_meters ?? segment.distanceMeters)).filter(Number.isFinite)
      const distanceFromSegments = distances.length ? distances.reduce((total, value) => total + value, 0) : null
      return {
        transport_mode: raw.transport_mode || raw.transportMode || segments[0]?.transport_mode || segments[0]?.transportMode || "DRIVING",
        duration_minutes: Number(raw.duration_minutes ?? raw.durationMinutes) || durationFromSegments,
        distance_meters: raw.distance_meters ?? raw.distanceMeters ?? distanceFromSegments,
        transfer_count: raw.transfer_count ?? raw.transferCount ?? null,
        route_source: raw.route_source || raw.routeSource || "frontend_existing_itinerary",
        segments,
      }
    }

    setIsRevisingItinerary(true)
    try {
      const revisionLocation = makeLocation(newPlace, -((selectedDayIndex + 1) * 100000 + selectedDay.places.length + 1))
      const currentScheduleDays = plan.map((day, dayIndex) => ({
        day: Number(day.id) || dayIndex + 1,
        date: day.date || getTravelDate(day),
        schedule: (day.places || []).map((place, placeIndex) => {
          const location = makeLocation(place, -((dayIndex + 1) * 1000 + placeIndex + 1))
          const arrivalTime = place.time || place.visitTime || place.visit_time || "09:00"
          const stayMinutes = Math.round(Number(getStayMinutes(place) || 60))
          const departureTime = place.endTime || place.departure_time || addMinutesToTime(arrivalTime, stayMinutes)
          const route = toRouteInfo(place)
          return {
            location,
            arrival_time: arrivalTime,
            departure_time: departureTime,
            stay_duration_minutes: stayMinutes,
            wait_time_minutes: Math.round(Number(place.wait_time_minutes ?? place.waitTimeMinutes) || 0),
            travel_time_from_prev_minutes: Math.round(Number(place.travel_time_from_prev_minutes ?? place.travelTimeFromPrevMinutes ?? route?.duration_minutes ?? route?.durationMinutes) || 0),
            estimated_rating: Number(place.estimated_rating ?? place.estimatedRating) || 0,
            route_from_prev: route,
          }
        }),
      }))
      const currentLocations = currentScheduleDays.flatMap((day) => day.schedule.map((item) => item.location))
      const startSource = {
        id: travelData?.startPlaceLocation?.id ?? travelData?.startLocation?.id ?? -1,
        name: travelData?.startPlace || travelData?.arrivalPlace || "여행 시작",
        address: travelData?.startPlaceLocation?.address || travelData?.startPlace || travelData?.arrivalPlace || "",
        ...(travelData?.startPlaceLocation || travelData?.startLocation || {}),
      }
      let startLocation
      try {
        startLocation = makeLocation(startSource, -1)
      } catch {
        const query = String(travelData?.startPlace || travelData?.arrivalPlace || "").trim()
        const matches = query ? await searchPlaces(query) : []
        const match = Array.isArray(matches) ? matches[0] : null
        if (match && getCoordinates(match)) startLocation = makeLocation(match, -1)
        if (!startLocation && query) {
          const addresses = await geocodeAddress(query)
          const address = Array.isArray(addresses) ? addresses[0] : null
          if (address && getCoordinates(address)) startLocation = makeLocation({ ...address, name: query }, -1)
        }
        if (!startLocation) throw new Error("여행 시작 위치의 좌표가 없어 일정을 수정할 수 없습니다.")
      }

      const travelRequest = {
        destination: travelData?.destination || "",
        startDate: travelData?.startDate || travelData?.arrivalDate || "",
        endDate: travelData?.endDate || travelData?.departureDate || "",
        startTime: travelData?.startTime || travelData?.arrivalTime || "09:00",
        endTime: travelData?.endTime || travelData?.departureTime || "21:00",
        styles: Array.isArray(travelData?.styles) ? travelData.styles : [],
        disliked: travelData?.disliked || "",
        transport: travelData?.transport || "DRIVING",
        people: Number(travelData?.people) || 1,
        budget: Number(travelData?.budget) || 0,
        startPlace: travelData?.startPlace || travelData?.arrivalPlace || "",
        endPlace: travelData?.endPlace || travelData?.departurePlace || "",
        startLocation,
        locations: [...currentLocations, revisionLocation],
      }
      const keepExistingVisits = choice === "add-only"
        ? currentScheduleDays
          .filter((day) => day.day === (Number(selectedDay.id) || selectedDayIndex + 1))
          .flatMap((day) => day.schedule.map((item) => ({
          day: day.day,
          location: item.location,
          arrival_time: item.arrival_time,
          departure_time: item.departure_time,
          })))
        : []
      const revisionRequest = {
        itineraryRequest: travelRequest,
        currentItinerary: {
          days: currentScheduleDays,
          total_locations: currentLocations.length,
          total_travel_time_minutes: currentScheduleDays.reduce((total, day) => total + day.schedule.reduce((sum, item) => sum + item.travel_time_from_prev_minutes, 0), 0),
        },
        regenerateFromDay: Number(selectedDay.id) || selectedDayIndex + 1,
        // Add-only fixes all existing visits so the backend can refresh routes without reshuffling stops.
        regenerateScope: choice === "add-only" ? "DAY" : "FROM_TIME",
        ...(choice === "replan-after" ? { regenerateFromTime: newPlaceVisitTime } : {}),
        fixedVisits: [...keepExistingVisits, {
          day: Number(selectedDay.id) || selectedDayIndex + 1,
          location: revisionLocation,
          arrival_time: newPlaceVisitTime,
          departure_time: null,
        }],
      }

      const response = await reviseTravelPlan(revisionRequest)
      const revisedDays = normalizeAIPlan(response)
      const revisedDay = revisedDays.find((day) => Number(day.id) === (Number(selectedDay.id) || selectedDayIndex + 1))
      if (!revisedDay) throw new Error("수정된 날짜 일정을 확인하지 못했습니다.")

      setPlan((currentPlan) => currentPlan.map((day, index) => (
        index === selectedDayIndex ? revisedDay : day
      )))
      setActiveRoute(null)
      setIsPlaceSearchOpen(false)
      setIsAddChoiceOpen(false)
      setPendingNewPlace(null)
      setSelectedDayIndex(null)
      setPlaceSearchText("")
      setPlaceSearchResults([])
      setSelectedPlaceResult(null)
      setNewPlaceDescription("")
      const insertedPlace = revisedDay.places.find((place) => place.name === newPlace.name)
      setActivePlaceId(insertedPlace?.id ?? newPlace.id)
    } catch (error) {
      console.error("일정 수정 오류:", error)
      alert(`${choice === "add-only" ? "장소 추가 및 경로 갱신" : "추가 장소 이후 일정 재추천"} 실패: ${error.message}`)
    } finally {
      setIsRevisingItinerary(false)
    }
  }


  const handleRegenerateDay = async (dayIndex) => {
    if (isRevisingItinerary) return
    const day = plan[dayIndex]
    if (!day) return
    setRegeneratingDayId(day.id)
    setIsRevisingItinerary(true)
    try {
      const currentDays = plan.map((currentDay, dayIndex) => ({
        day: Number(currentDay.id) || dayIndex + 1,
        date: currentDay.date || getTravelDate(currentDay),
        schedule: currentDay.places.map((place, placeIndex) => {
          const latitude = Number(place.latitude ?? place.lat)
          const longitude = Number(place.longitude ?? place.lng)
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            throw new Error(`${place.name || "일정 장소"}의 좌표가 없어 일정을 재생성할 수 없습니다.`)
          }
          const numericId = Number(place.id)
          return {
          location: { id: Number.isInteger(numericId) ? numericId : -((dayIndex + 1) * 1000 + placeIndex + 1), name: place.name, latitude, longitude, style: place.style || place.category || "관광" },
          arrival_time: place.time || "09:00",
          departure_time: place.endTime || null,
          stay_duration_minutes: Math.round(Number(getStayMinutes(place) || 60)),
          wait_time_minutes: Math.round(Number(place.wait_time_minutes ?? place.waitTimeMinutes) || 0),
          estimated_rating: Number(place.estimated_rating ?? place.estimatedRating) || 0,
          route_from_prev: place.route_from_prev || place.move || null,
          travel_time_from_prev_minutes: Number(place.travel_time_from_prev_minutes || place.move?.duration_minutes) || 0,
        }}),
      }))
      const startSource = travelData?.startPlaceLocation || travelData?.startLocation || travelData?.arrivalLocation || {}
      const startLatitude = Number(startSource.latitude ?? startSource.lat)
      const startLongitude = Number(startSource.longitude ?? startSource.lng)
      if (!Number.isFinite(startLatitude) || !Number.isFinite(startLongitude)) throw new Error("여행 시작 위치의 좌표가 없어 일정을 재생성할 수 없습니다.")
      const startLocation = {
        id: Number.isInteger(Number(startSource.id)) ? Number(startSource.id) : -1,
        name: startSource.name || travelData?.startPlace || travelData?.arrivalPlace || "여행 시작",
        latitude: startLatitude,
        longitude: startLongitude,
        style: startSource.style || "기타",
      }
      const response = await reviseTravelPlan({
        itineraryRequest: {
          destination: travelData?.destination || "",
          startDate: travelData?.startDate || travelData?.arrivalDate || "",
          endDate: travelData?.endDate || travelData?.departureDate || "",
          startTime: travelData?.startTime || travelData?.arrivalTime || "09:00",
          endTime: travelData?.endTime || travelData?.departureTime || "21:00",
          styles: Array.isArray(travelData?.styles) ? travelData.styles : [],
          disliked: travelData?.disliked || "",
          transport: travelData?.transport || "DRIVING",
          people: Number(travelData?.people) || 1,
          budget: Number(travelData?.budget) || 0,
          startPlace: travelData?.startPlace || travelData?.arrivalPlace || "",
          endPlace: travelData?.endPlace || travelData?.departurePlace || "",
          startLocation,
          locations: currentDays.flatMap((currentDay) => currentDay.schedule.map((item) => item.location)),
        },
        currentItinerary: {
          days: currentDays,
          total_locations: currentDays.reduce((total, item) => total + item.schedule.length, 0),
          total_travel_time_minutes: currentDays.reduce((total, item) => total + item.schedule.reduce((sum, stop) => sum + stop.travel_time_from_prev_minutes, 0), 0),
        },
        regenerateFromDay: Number(day.id) || dayIndex + 1,
        regenerateScope: "DAY",
      })
      const revisedDay = normalizeAIPlan(response).find((item) => Number(item.id) === Number(day.id))
      if (!revisedDay) throw new Error("선택한 날짜 일정을 확인하지 못했습니다.")
      setPlan((currentPlan) => currentPlan.map((item, index) => index === dayIndex ? revisedDay : item))
      setActiveRoute(null)
    } catch (error) {
      console.error("날짜 일정 재생성 오류:", error)
      alert(`DAY ${day.id} 일정 재생성 실패: ${error.message}`)
    } finally {
      setRegeneratingDayId(null)
      setIsRevisingItinerary(false)
    }
  }

  // ----------------------------------
  // 드래그 종료
  // ----------------------------------

  const handleDragEnd = (event) => {
    const {
      active,
      over,
    } = event

    if (!over) return

    const activeId = active.id
    const overId = over.id


    // 같은 장소를 자기 자신에게 드롭
    if (activeId === overId) {
      return
    }


    setPlan((currentPlan) => {
      let sourceDayIndex = -1
      let sourcePlaceIndex = -1
      let targetDayIndex = -1
      let targetPlaceIndex = -1


      currentPlan.forEach(
        (day, dayIndex) => {
          day.places.forEach(
            (place, placeIndex) => {
              if (place.id === activeId) {
                sourceDayIndex = dayIndex
                sourcePlaceIndex = placeIndex
              }

              if (place.id === overId) {
                targetDayIndex = dayIndex
                targetPlaceIndex = placeIndex
              }
            }
          )
        }
      )


      // 날짜 영역으로 이동
      if (
        overId.startsWith("day-")
      ) {
        const targetDayId = Number(
          overId.replace("day-", "")
        )

        targetDayIndex =
          currentPlan.findIndex(
            (day) =>
              day.id === targetDayId
          )

        if (
          sourceDayIndex === -1 ||
          targetDayIndex === -1
        ) {
          return currentPlan
        }

        const newPlan =
          currentPlan.map((day) => ({
            ...day,
            places: [...day.places],
          }))

        const [
          movedPlace,
        ] = newPlan[
          sourceDayIndex
        ].places.splice(
          sourcePlaceIndex,
          1
        )

        newPlan[
          targetDayIndex
        ].places.push(movedPlace)

        newPlan[targetDayIndex].places =
          updateTimes(
            newPlan[targetDayIndex]
              .places
          )

        return newPlan
      }


      // 장소 사이로 이동
      if (
        sourceDayIndex === -1 ||
        targetDayIndex === -1
      ) {
        return currentPlan
      }


      const newPlan =
        currentPlan.map((day) => ({
          ...day,
          places: [...day.places],
        }))


      const [
        movedPlace,
      ] = newPlan[
        sourceDayIndex
      ].places.splice(
        sourcePlaceIndex,
        1
      )


      let insertIndex =
        targetPlaceIndex

      if (
        sourceDayIndex === targetDayIndex &&
        sourcePlaceIndex <
          targetPlaceIndex
      ) {
        insertIndex -= 1
      }


      newPlan[
        targetDayIndex
      ].places.splice(
        insertIndex,
        0,
        movedPlace
      )


      newPlan[
        targetDayIndex
      ].places = updateTimes(
        newPlan[targetDayIndex]
          .places
      )


      if (
        sourceDayIndex !== targetDayIndex
      ) {
        newPlan[
          sourceDayIndex
        ].places = updateTimes(
          newPlan[sourceDayIndex]
            .places
        )
      }


      return newPlan
    })
  }


  // ----------------------------------
  // 여행 날짜 표시
  // ----------------------------------

  const getTravelDate = (day) => {
    if (!travelData) {
      return day.date
    }

    const startDate =
      travelData.startDate

    if (!startDate) {
      return day.date
    }

    const date = new Date(startDate)

    date.setDate(
      date.getDate() +
        (day.id - 1)
    )

    return `${date.getMonth() + 1}월 ${date.getDate()}일`
  }


  return (
    <main className="min-h-screen bg-sky-50 px-6 py-10">

      {/* -------------------------------- */}
      {/* 상단 */}
      {/* -------------------------------- */}

      <div className="mx-auto max-w-5xl">

        <div className="mb-8">
          <div className="mb-2 flex items-center gap-2 text-sky-500">
            <MapPin size={20} />

            <span className="font-semibold">
              여행 계획
            </span>
          </div>

          <h1 className="text-3xl font-bold text-gray-900">
            {travelData?.destination ? `${travelData.destination} 여행 일정` : "여행 일정"}
          </h1>

          <p className="mt-2 text-gray-500">
            {plan.length > 0 ? "AI가 추천한 여행 일정을 확인하고 원하는 대로 수정해보세요." : "여행 계획 생성 결과를 확인할 수 있습니다."}
          </p>
        </div>


        {/* -------------------------------- */}
        {/* 여행 일정 */}
        {/* -------------------------------- */}

        {/* 여행지 지도 */}
<div id="travel-map-section" className="mb-8 rounded-3xl bg-white p-6 shadow-sm">
<div className="mb-4 flex flex-wrap gap-2" aria-label="지도에 표시할 날짜 선택">
  <button
    type="button"
    onClick={() => setSelectedDayId("all")}
    className={`rounded-full border px-4 py-2 text-sm font-semibold transition ${selectedDayId === "all" ? "border-slate-800 bg-slate-800 text-white shadow-sm" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:bg-gray-50"}`}
  >모든 날짜</button>
  {plan.map((day, dayIndex) => (
    <button
      key={day.id}
      type="button"
      onClick={() => setSelectedDayId(day.id)}
      className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition ${selectedDayId === day.id ? "shadow-sm" : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"}`}
      style={selectedDayId === day.id ? {
        color: dayColors[dayIndex % dayColors.length].text,
        backgroundColor: dayColors[dayIndex % dayColors.length].soft,
        borderColor: dayColors[dayIndex % dayColors.length].main,
      } : undefined}
    ><span className="h-2 w-2 rounded-full" style={{ backgroundColor: dayColors[dayIndex % dayColors.length].main }} />DAY {day.id}<span className="font-normal opacity-75">{getTravelDate(day)}</span></button>
  ))}
</div>
<div className="mb-4 flex flex-wrap items-center gap-2" aria-label="장소 종류 필터">
  <span className="mr-1 text-xs font-semibold text-gray-500">종류</span>
  {[
    { key: "all", label: "전체" },
    { key: "food", label: "맛집" },
    { key: "history", label: "역사" },
    { key: "culture", label: "문화" },
    { key: "activity", label: "액티비티" },
    { key: "nature", label: "자연" },
    { key: "landmark", label: "관광" },
    { key: "pin", label: "기타" },
  ].map((category) => (
    <button
      key={category.key}
      type="button"
      onClick={() => setSelectedCategory(category.key)}
      aria-pressed={selectedCategory === category.key}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${selectedCategory === category.key ? "border-sky-600 bg-sky-600 text-white shadow-sm" : "border-gray-200 bg-white text-gray-600 hover:border-sky-200 hover:bg-sky-50"}`}
    >
      {category.key !== "all" && <PlaceIcon category={category.label} size={14} />}
      {category.label}
    </button>
  ))}
</div>
{activeRoute && (
  <div className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-violet-200 bg-violet-50 p-4" role="status">
    <div className="min-w-0 flex-1">
      <p className="text-xs font-bold uppercase tracking-wide text-violet-700">{activeRoute.dayLabel} · 이동 경로</p>
      <p className="mt-1 truncate text-sm font-semibold text-gray-900">{activeRoute.fromPlace.name} <ArrowRight size={14} className="mx-1 inline" /> {activeRoute.toPlace.name}</p>
      <p className="mt-1 text-xs text-gray-600">
        {routeMapStatus === "route" ? "실제 도로 경로를 표시하고 있어요." : routeMapStatus === "approximate" ? "출발지와 도착지를 연결해 표시하고 있어요." : routeMapStatus === "missing-route" ? "이 구간의 경로를 표시할 수 없어요." : routeMapStatus === "missing" ? "위치를 확인할 수 없어 경로를 표시할 수 없어요." : "지도에 경로를 표시하는 중이에요."}
      </p>
      {(() => {
        const summary = summarizeRouteLegs(getRouteLegs(activeRoute.toPlace))
        return <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold text-violet-800">{summary.modeLabel && <span>{summary.modeLabel}</span>}{summary.durationLabel && <span>{summary.durationLabel}</span>}{summary.distanceLabel && <span>{summary.distanceLabel}</span>}</div>
      })()}
    </div>
    <button type="button" onClick={() => { setActiveRoute(null); setRouteMapStatus("idle") }} className="rounded-full p-2 text-gray-500 hover:bg-white" aria-label="경로 표시 닫기"><X size={18} /></button>
  </div>
)}
<NaverMap
  destination={travelData?.destination || ""}
  startPlace={travelData?.startPlace || travelData?.arrivalPlace || ""}
  endPlace={travelData?.endPlace || travelData?.departurePlace || ""}
  startPlaceLocation={travelData?.startPlaceLocation || travelData?.arrivalLocation || null}
  endPlaceLocation={travelData?.endPlaceLocation || travelData?.departureLocation || null}
  plan={plan}
  selectedDayId={selectedDayId}
  categoryFilter={selectedCategory}
  selectedPlaceId={activePlaceId}
  onSelectPlace={handleMapSelectPlace}
  selectedRoute={activeRoute}
  onRouteStatus={setRouteMapStatus}
/>
<div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-gray-100 pt-4 text-xs text-gray-500">
  <span className="font-semibold text-gray-700">선택한 종류의 핀만 지도에 표시돼요</span>
  <span className="flex items-center gap-1.5"><PlaceIcon category="카페" size={14} />카페</span>
  <span className="flex items-center gap-1.5"><PlaceIcon category="맛집" size={14} />음식점</span>
  <span className="flex items-center gap-1.5"><PlaceIcon category="자연" size={14} />자연</span>
  <span className="flex items-center gap-1.5"><PlaceIcon category="관광" size={14} />관광</span>
  <span className="ml-auto flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-green-600" />시작</span>
  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-500" />종료</span>
</div>
</div>

        {plan.length > 0 && <DndContext
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >

          <div className="space-y-6">

            {plan.map(
              (day, dayIndex) => (
                <DayDropZone
                  key={day.id}
                  dayId={day.id}
                >

                  <div
                    className="rounded-3xl border border-white bg-white p-6 shadow-sm"
                    style={{ borderLeft: `5px solid ${dayColors[dayIndex % dayColors.length].main}` }}
                  >

                    {/* 날짜 */}
                    <div className="mb-5 flex items-center justify-between">

                      <div>
                        <div
                          className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold"
                          style={{
                            color: dayColors[dayIndex % dayColors.length].text,
                            backgroundColor: dayColors[dayIndex % dayColors.length].soft,
                          }}
                        >
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dayColors[dayIndex % dayColors.length].main }} />
                          DAY {day.id}
                        </div>

                        <h2 className="mt-1 text-xl font-bold text-gray-900">
                          {getTravelDate(day)}
                        </h2>
                      </div>

                    </div>


                    <button
                      type="button"
                      onClick={() => handleRegenerateDay(dayIndex)}
                      disabled={isRevisingItinerary}
                      className="mb-4 inline-flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-100 disabled:opacity-50"
                    >
                      <Sparkles size={16} />
                      {regeneratingDayId === day.id ? "이 날짜 일정 재생성 중…" : "선택한 날짜만 일정 재생성"}
                    </button>

                    {/* 장소 목록 */}
                    <SortableContext
                      items={day.places.map((place) => place.id)}
                      strategy={
                        verticalListSortingStrategy
                      }
                    >

                      <div className="space-y-3">
                        {day.places.map((place, placeIndex) => (
                          <Fragment key={place.id}>
                            {placeIndex === 0 && (travelData?.startPlace || travelData?.arrivalPlace) && (() => {
                              const startLocation = travelData?.startPlaceLocation || travelData?.startLocation || travelData?.arrivalLocation || {}
                              const startName = travelData?.startPlace || travelData?.arrivalPlace
                              const startTravelMinutes = Number(place.travel_time_from_prev_minutes ?? place.travelTimeFromPrevMinutes)
                              const startPlace = {
                                ...startLocation,
                                id: startLocation.id ?? `stay-start-${day.id}`,
                                name: "숙소 출발",
                                address: startLocation.address || startLocation.roadAddress || startName,
                              }
                              return (
                                <button
                                  type="button"
                                  onClick={() => handleOpenRoute(day, startPlace, place)}
                                  className="group flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-left text-gray-500 hover:text-sky-700"
                                  aria-label={`숙소 출발에서 ${place.name}까지 이동 정보 보기`}
                                >
                                  <span className="ml-[9px] h-5 border-l-2 border-dashed border-gray-200" />
                                  <span className="inline-flex items-center gap-1 text-xs font-medium">숙소 출발 <ArrowRight size={13} /> 이동 정보</span>
                                  {Number.isFinite(startTravelMinutes) && startTravelMinutes > 0 && <span className="text-xs font-semibold text-violet-700">약 {formatDuration(startTravelMinutes)}</span>}
                                </button>
                              )
                            })()}
                            <SortablePlace
                              place={place}
                              isEditing={isEditing}
                              handleChange={handleChange}
                              handleDelete={handleDelete}
                              setSelectedPlace={setSelectedPlace}
                              onSelectPlace={(selectedPlace) => handleSelectPlace(selectedPlace, day.id)}
                              isSelected={activePlaceId === place.id}
                              onToggleVisited={handleToggleVisited}
                            />
                            {!isEditing && placeIndex < day.places.length - 1 && (() => {
                              const nextPlace = day.places[placeIndex + 1]
                              const routeSummary = summarizeRouteLegs(getRouteLegs(nextPlace))
                              return (
                                <button
                                  type="button"
                                  onClick={() => handleOpenRoute(day, place, nextPlace)}
                                  className="group flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-left text-gray-500 hover:text-sky-700"
                                  aria-label={`${place.name}에서 ${nextPlace.name}까지 이동 정보 보기`}
                                >
                                  <span className="ml-[9px] h-5 border-l-2 border-dashed border-gray-200" />
                                  <span className="inline-flex items-center gap-1 text-xs font-medium">이동 정보 <ArrowRight size={13} /></span>
                                  {routeSummary.durationLabel && <span className="text-xs font-semibold text-violet-700">{routeSummary.durationLabel}</span>}
                                  {routeSummary.distanceLabel && <span className="text-xs text-gray-500">{routeSummary.distanceLabel}</span>}
                                </button>
                              )
                            })()}
                          </Fragment>
                        ))}

                      </div>

                    </SortableContext>


                    {/* 장소 추가 */}
                    {isEditing && (
                      <button
                        type="button"
                        onClick={() =>
                          handleAdd(
                            dayIndex
                          )
                        }
                        className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-200 py-4 text-sm font-semibold text-gray-400 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-500"
                      >
                        <Plus size={18} />
                        장소 추가
                      </button>
                    )}

                  </div>

                </DayDropZone>
              )
            )}

          </div>

        </DndContext>}


        {/* -------------------------------- */}
        {/* 하단 버튼 */}
        {/* -------------------------------- */}

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">

          <button
            type="button"
            onClick={onBack}
            className="flex-1 rounded-2xl border border-gray-200 bg-white px-5 py-4 font-semibold text-gray-700 hover:bg-gray-50"
          >
            여행 계획 다시 만들기
          </button>


          <button
            type="button"
            onClick={() => {
              if (isEditing) {
                setIsEditing(false)
              } else {
                setIsEditing(true)
              }
            }}
            className="flex-1 rounded-2xl border border-sky-200 bg-white px-5 py-4 font-semibold text-sky-600 hover:bg-sky-50"
          >
            {isEditing ? "수정 완료" : "여행 계획 수정하기"}
          </button>


          <button
            type="button"
            onClick={() => {
              onSave?.()
              setShowSaveNotice(true)
            }}
            className="flex-1 rounded-2xl bg-sky-500 px-5 py-4 font-semibold text-white hover:bg-sky-600"
          >
            일정 저장하기
          </button>

        </div>

        {showSaveNotice && (
          <div
            role="status"
            className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-gray-900 px-5 py-3 text-sm font-medium text-white shadow-xl"
          >
            일정이 저장됐어요. 지도와 방문 체크를 계속 사용할 수 있습니다.
          </div>
        )}

      </div>


      {/* ================================== */}
      {/* 장소 검색 및 일정 추가 모달 */}
      {/* ================================== */}
      {isPlaceSearchOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4 py-6"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isRevisingItinerary) {
              setIsPlaceSearchOpen(false)
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="place-search-title"
            className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                <h2 id="place-search-title" className="text-xl font-bold text-gray-900">
                  장소 검색 및 추가
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  여행 일정에 추가할 장소를 입력하세요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPlaceSearchOpen(false)}
                disabled={isRevisingItinerary}
                className="rounded-full p-2 text-gray-500 hover:bg-gray-100"
                aria-label="팝업 닫기"
              >
                <X size={20} />
              </button>
            </div>

            <label htmlFor="place-search-input" className="mb-2 block text-sm font-semibold text-gray-700">
              장소명 또는 건물명
            </label>
            <div className="flex items-center gap-2 rounded-xl border border-gray-200 px-3 focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-100">
              <Search size={18} className="shrink-0 text-gray-400" />
              <input
                id="place-search-input"
                type="text"
                autoFocus
                value={placeSearchText}
                onChange={(e) => { setPlaceSearchText(e.target.value); setSelectedPlaceResult(null) }}
                disabled={isRevisingItinerary}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    handleConfirmAddPlace()
                  }
                }}
                placeholder="장소명 또는 주소 입력"
                className="w-full border-0 py-3 text-sm outline-none focus:ring-0"
              />
            </div>
            <div className="mt-2 text-xs leading-5 text-gray-500" aria-live="polite">
              {isSearchingPlaces ? "장소를 검색하고 있어요…" : selectedPlaceResult ? `선택됨 · ${selectedPlaceResult.address}` : "검색 결과에서 장소를 선택하면 좌표가 일정과 지도에 저장돼요."}
            </div>
            {placeSearchResults.length > 0 && (
              <div className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-gray-200">
                {placeSearchResults.map((place, index) => (
                  <button key={`${place.name}-${place.latitude}-${index}`} type="button" onClick={() => { setSelectedPlaceResult(place); setPlaceSearchText(place.name); setPlaceSearchResults([]) }} className="block w-full border-b border-gray-100 px-4 py-3 text-left last:border-0 hover:bg-sky-50">
                    <span className="block text-sm font-semibold text-gray-800">{place.name}</span>
                    <span className="mt-0.5 block text-xs text-gray-500">{place.address}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="new-place-visit-time" className="mb-2 block text-sm font-semibold text-gray-700">
                  방문 시간
                </label>
                <input
                  id="new-place-visit-time"
                  type="time"
                  value={newPlaceVisitTime}
                  onChange={(e) => setNewPlaceVisitTime(e.target.value)}
                  disabled={isRevisingItinerary}
                  className="w-full rounded-xl border border-gray-200 px-3 py-3 text-sm outline-none focus:border-sky-500 disabled:bg-gray-100"
                />
              </div>
              <div>
                <label htmlFor="new-place-category" className="mb-2 block text-sm font-semibold text-gray-700">
                  장소 유형
                </label>
                <select
                  id="new-place-category"
                  value={newPlaceCategory}
                  onChange={(e) => setNewPlaceCategory(e.target.value)}
                  disabled={isRevisingItinerary}
                  className="w-full rounded-xl border border-gray-200 px-3 py-3 text-sm outline-none focus:border-sky-500"
                >
                  <option value="관광">관광</option>
                  <option value="맛집">맛집</option>
                  <option value="카페">카페</option>
                  <option value="자연">자연</option>
                  <option value="기타">기타</option>
                </select>
              </div>
              <div>
                <label htmlFor="new-place-description" className="mb-2 block text-sm font-semibold text-gray-700">
                  메모 (선택)
                </label>
                <input
                  id="new-place-description"
                  type="text"
                  value={newPlaceDescription}
                  onChange={(e) => setNewPlaceDescription(e.target.value)}
                  disabled={isRevisingItinerary}
                  placeholder="예: 점심 식사"
                  className="w-full rounded-xl border border-gray-200 px-3 py-3 text-sm outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => { if (!isRevisingItinerary) setIsPlaceSearchOpen(false) }}
                disabled={isRevisingItinerary}
                className="rounded-xl border border-gray-200 px-5 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirmAddPlace}
                disabled={!selectedPlaceResult || isRevisingItinerary}
                className="rounded-xl bg-sky-500 px-5 py-3 text-sm font-semibold text-white hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isRevisingItinerary ? "일정을 다시 조정하고 있어요…" : "일정에 추가"}
              </button>
            </div>
          </section>
        </div>
      )}

      {isAddChoiceOpen && pendingNewPlace && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/50 px-4 py-6" onClick={(e) => { if (e.target === e.currentTarget && !isRevisingItinerary) { setIsAddChoiceOpen(false); setIsPlaceSearchOpen(true) } }}>
          <section role="dialog" aria-modal="true" aria-labelledby="add-choice-title" className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
            <h2 id="add-choice-title" className="text-xl font-bold text-gray-900">{pendingNewPlace.name} 추가 방식</h2>
            <p className="mt-2 text-sm leading-6 text-gray-600">방문 시간 {pendingNewPlace.time}에 장소를 추가합니다. 이후 일정을 그대로 둘지 다시 추천받을지 선택하세요.</p>
            <div className="mt-5 grid gap-3">
              <button type="button" disabled={isRevisingItinerary} onClick={() => handleAddPlaceChoice("add-only")} className="rounded-2xl border border-sky-200 p-4 text-left hover:bg-sky-50">
                <span className="block font-bold text-gray-900">장소만 추가하기</span>
                <span className="mt-1 block text-sm text-gray-600">기존 방문 장소와 시간을 고정하고, 새 장소를 넣어 이동 경로와 거리를 다시 계산합니다.</span>
              </button>
              <button type="button" disabled={isRevisingItinerary} onClick={() => handleAddPlaceChoice("replan-after")} className="rounded-2xl border border-violet-200 p-4 text-left hover:bg-violet-50 disabled:opacity-50">
                <span className="block font-bold text-gray-900">추가 장소 이후 일정 다시 추천</span>
                <span className="mt-1 block text-sm text-gray-600">이 장소 방문을 고정하고 이후 일정을 다시 추천합니다.</span>
              </button>
            </div>
            {isRevisingItinerary && <p className="mt-4 text-sm font-medium text-violet-700">일정과 이동 정보를 갱신하고 있어요…</p>}
            <button type="button" disabled={isRevisingItinerary} onClick={() => { setIsAddChoiceOpen(false); setIsPlaceSearchOpen(true) }} className="mt-4 w-full rounded-xl border border-gray-200 px-4 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50">이전</button>
          </section>
        </div>
      )}

      {/* ================================== */}
      {/* 장소 상세정보 모달 */}
      {/* ================================== */}

      {selectedPlace && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
          onClick={() =>
            setSelectedPlace(null)
          }
        >

          <div
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
            onClick={(e) =>
              e.stopPropagation()
            }
          >

            {/* 모달 상단 */}
            <div className="mb-5 flex items-start justify-between">

              <div>
                <div className="mb-1 text-sm font-medium text-sky-500">
                  여행 추천 장소
                </div>

                <h2 className="text-2xl font-bold text-gray-900">
                  {selectedPlace.name}
                </h2>
              </div>


              <button
                type="button"
                onClick={() =>
                  setSelectedPlace(null)
                }
                className="rounded-full p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X size={22} />
              </button>

            </div>


            {/* 주소 / 별점 */}
            <div className="mb-5 rounded-2xl bg-sky-50 p-4">

              <div className="mb-2 flex items-center gap-2 text-sm text-gray-600">
                <MapPin
                  size={17}
                  className="text-sky-500"
                />

                {
                  getPlaceDetail(
                    selectedPlace
                  ).address
                }
              </div>


              {getPlaceDetail(selectedPlace).rating != null && (
                <div className="text-sm text-gray-600">⭐ {getPlaceDetail(selectedPlace).rating}</div>
              )}

            </div>


            {/* 설명 */}
            <p className="mb-6 leading-7 text-gray-600">
              {
                getPlaceDetail(
                  selectedPlace
                ).description
              }
            </p>


            {/* 체류시간 / 운영시간 */}
            <div className="mb-6 grid grid-cols-2 gap-3">

              <div className="rounded-2xl bg-gray-50 p-4">

                <div className="mb-1 text-xs text-gray-400">
                  추천 체류시간
                </div>

                <div className="font-semibold text-gray-800">
                  {
                    getPlaceDetail(
                      selectedPlace
                    ).stay
                  }
                </div>

              </div>


              <div className="rounded-2xl bg-gray-50 p-4">

                <div className="mb-1 text-xs text-gray-400">
                  운영시간
                </div>

                <div className="font-semibold text-gray-800">
                  {
                    getPlaceDetail(
                      selectedPlace
                    ).hours
                  }
                </div>

              </div>

            </div>


            {/* 버튼 */}
            <div className="flex gap-3">

              <button
                type="button"
                onClick={() => {
                  handleDelete(
                    selectedPlace.id
                  )

                  setSelectedPlace(null)
                }}
                className="flex-1 rounded-xl border border-red-200 px-4 py-3 font-semibold text-red-500 hover:bg-red-50"
              >
                일정에서 삭제
              </button>


              <button
                type="button"
                onClick={() =>
                  setSelectedPlace(null)
                }
                className="flex-1 rounded-xl bg-sky-500 px-4 py-3 font-semibold text-white hover:bg-sky-600"
              >
                닫기
              </button>

            </div>

          </div>

        </div>
      )}

    </main>
  )
}
