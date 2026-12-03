import { Fragment, useEffect, useState } from "react"
import NaverMap from "../components/NaverMap"
import PlaceIcon, { getPlaceIconKey } from "../components/PlaceIcon"
import { geocodeAddress, searchPlaces } from "../api/travel"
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
  Pencil,
  CheckCircle2,
  Circle,
  Footprints,
  Bus,
  Car,
  ArrowRight,
  Route as RouteIcon,
} from "lucide-react"


// ------------------------------------
// 샘플 여행 일정
// ------------------------------------

const dayColors = [
  { main: "#0284c7", soft: "#e0f2fe", text: "#0369a1" },
  { main: "#8b5cf6", soft: "#ede9fe", text: "#6d28d9" },
  { main: "#e11d48", soft: "#ffe4e6", text: "#be123c" },
  { main: "#d97706", soft: "#fef3c7", text: "#b45309" },
  { main: "#4f46e5", soft: "#e0e7ff", text: "#4338ca" },
]

const routeModeInfo = {
  transit: { label: "대중교통", Icon: Bus, color: "#7c3aed" },
  walk: { label: "도보", Icon: Footprints, color: "#0284c7" },
  taxi: { label: "택시", Icon: Car, color: "#f97316" },
}

const getSampleRouteOptions = (fromPlace, toPlace) => {
  const fromLat = Number(fromPlace.latitude ?? fromPlace.lat)
  const fromLng = Number(fromPlace.longitude ?? fromPlace.lng)
  const toLat = Number(toPlace.latitude ?? toPlace.lat)
  const toLng = Number(toPlace.longitude ?? toPlace.lng)
  const hasCoordinates = [fromLat, fromLng, toLat, toLng].every(Number.isFinite)
  let directDistanceKm = 2.5

  if (hasCoordinates) {
    const toRadians = (degrees) => degrees * Math.PI / 180
    const latDifference = toRadians(toLat - fromLat)
    const lngDifference = toRadians(toLng - fromLng)
    const haversine = Math.sin(latDifference / 2) ** 2
      + Math.cos(toRadians(fromLat)) * Math.cos(toRadians(toLat))
      * Math.sin(lngDifference / 2) ** 2
    directDistanceKm = 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
  }

  const makeOption = (mode, multiplier, speedMinutes, extraMinutes) => {
    const distanceKm = directDistanceKm * multiplier
    const minutes = Math.max(5, Math.round(distanceKm * speedMinutes + extraMinutes))
    return { mode, distanceKm, minutes }
  }

  return {
    transit: makeOption("transit", 1.4, 3.5, 13),
    walk: makeOption("walk", 1.2, 14, 1),
    taxi: makeOption("taxi", 1.3, 2.8, 7),
  }
}

const formatDistance = (distanceKm) => distanceKm < 1
  ? `${Math.max(50, Math.round(distanceKm * 1000 / 10) * 10)}m`
  : `${distanceKm.toFixed(1)}km`

const getSampleRouteSteps = (mode, fromPlace, toPlace, minutes) => {
  if (mode === "transit") {
    return [
      { title: `${fromPlace.name}에서 정류장까지`, description: "도보 약 4분", icon: Footprints },
      { title: "버스 또는 지하철 탑승 (예시)", description: `이동 약 ${Math.max(5, minutes - 9)}분 · 환승 정보는 API 연동 후 표시`, icon: Bus },
      { title: `${toPlace.name}까지 이동`, description: "도보 약 5분", icon: Footprints },
    ]
  }
  if (mode === "walk") {
    return [{ title: `${fromPlace.name}에서 ${toPlace.name}까지`, description: `도보 약 ${minutes}분`, icon: Footprints }]
  }
  return [
    { title: `${fromPlace.name}에서 택시 탑승`, description: "승차 위치는 경로 API 연결 후 안내", icon: Car },
    { title: `${toPlace.name} 도착`, description: `차량 이동 약 ${minutes}분`, icon: MapPin },
  ]
}

const samplePlan = [
  {
    id: 1,
    date: "10월 3일",
    places: [
      {
        id: "place-1",
        latitude: 35.1586,
        longitude: 129.1702,
        time: "09:00",
        name: "부산 카페거리",
        description: "분위기 좋은 카페에서 여유롭게 아침을 시작해보세요.",
        category: "카페",
        icon: Coffee,
      },
      {
        id: "place-2",
        latitude: 35.1587,
        longitude: 129.1604,
        time: "11:00",
        name: "해운대 해수욕장",
        description: "부산을 대표하는 해변에서 바다를 즐겨보세요.",
        category: "관광",
        icon: Landmark,
      },
      {
        id: "place-3",
        latitude: 35.1593,
        longitude: 129.1625,
        time: "13:00",
        name: "해운대 맛집",
        description: "부산의 대표적인 음식과 맛집을 즐겨보세요.",
        category: "맛집",
        icon: Utensils,
      },
      {
        id: "place-4",
        latitude: 35.1532,
        longitude: 129.1526,
        time: "15:30",
        name: "동백섬",
        description: "해운대 주변의 아름다운 자연을 감상해보세요.",
        category: "자연",
        icon: Trees,
      },
    ],
  },
  {
    id: 2,
    date: "10월 4일",
    places: [
      {
        id: "place-5",
        latitude: 35.0976,
        longitude: 129.0109,
        time: "09:00",
        name: "감천문화마을",
        description: "알록달록한 골목길과 예쁜 풍경을 만나보세요.",
        category: "관광",
        icon: Landmark,
      },
      {
        id: "place-6",
        latitude: 35.0988,
        longitude: 129.0307,
        time: "12:00",
        name: "남포동 맛집",
        description: "남포동에서 부산의 다양한 음식을 즐겨보세요.",
        category: "맛집",
        icon: Utensils,
      },
      {
        id: "place-7",
        latitude: 35.0982,
        longitude: 129.0276,
        time: "14:00",
        name: "BIFF 광장",
        description: "부산의 대표적인 번화가를 둘러보세요.",
        category: "관광",
        icon: Landmark,
      },
      {
        id: "place-8",
        latitude: 35.1011,
        longitude: 129.0321,
        time: "17:00",
        name: "용두산공원",
        description: "부산 시내를 한눈에 볼 수 있는 공원입니다.",
        category: "자연",
        icon: Trees,
      },
    ],
  },
  {
    id: 3,
    date: "10월 5일",
    places: [
      {
        id: "place-9",
        latitude: 35.1534,
        longitude: 129.1183,
        time: "09:00",
        name: "광안리 카페",
        description: "광안대교를 바라보며 커피를 즐겨보세요.",
        category: "카페",
        icon: Coffee,
      },
      {
        id: "place-10",
        latitude: 35.1532,
        longitude: 129.1187,
        time: "11:30",
        name: "광안리 해변",
        description: "광안리 해변을 산책하며 바다를 즐겨보세요.",
        category: "자연",
        icon: Trees,
      },
      {
        id: "place-11",
        latitude: 35.154,
        longitude: 129.1202,
        time: "13:00",
        name: "부산 대표 맛집",
        description: "부산 여행의 마지막 식사를 즐겨보세요.",
        category: "맛집",
        icon: Utensils,
      },
    ],
  },
]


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
  const details = {
    감천문화마을: {
      address: "부산 사하구 감천동",
      rating: "4.5",
      stay: "1시간 30분",
      hours: "09:00 ~ 18:00",
      description:
        "알록달록한 집들이 모여 있는 부산의 대표적인 관광 명소입니다.",
    },

    "해운대 해수욕장": {
      address: "부산 해운대구 해운대해변로",
      rating: "4.6",
      stay: "2시간",
      hours: "상시 이용",
      description:
        "부산을 대표하는 해수욕장으로 바다와 주변 관광지를 함께 즐길 수 있습니다.",
    },

    동백섬: {
      address: "부산 해운대구 동백로",
      rating: "4.5",
      stay: "1시간",
      hours: "상시 이용",
      description:
        "해운대 해변과 연결된 아름다운 자연 명소입니다.",
    },

    남포동: {
      address: "부산 중구 남포동",
      rating: "4.4",
      stay: "1시간 30분",
      hours: "매장별 상이",
      description:
        "맛집과 쇼핑, 다양한 볼거리가 모여 있는 부산의 대표적인 번화가입니다.",
    },

    "BIFF 광장": {
      address: "부산 중구 비프광장로",
      rating: "4.3",
      stay: "1시간",
      hours: "상시 이용",
      description:
        "부산 국제영화제의 중심지로 다양한 먹거리와 볼거리를 즐길 수 있습니다.",
    },

    용두산공원: {
      address: "부산 중구 용두산길",
      rating: "4.5",
      stay: "1시간",
      hours: "상시 이용",
      description:
        "부산타워와 아름다운 전망을 볼 수 있는 부산의 대표적인 공원입니다.",
    },

    "광안리 해변": {
      address: "부산 수영구 광안해변로",
      rating: "4.6",
      stay: "1시간 30분",
      hours: "상시 이용",
      description:
        "광안대교의 아름다운 야경으로 유명한 부산의 대표적인 해변입니다.",
    },
  }

  return (
    details[place.name] || {
      address: "부산광역시",
      rating: "4.3",
      stay: "1시간",
      hours: "매장별 상이",
      description: "여행 일정에 포함된 추천 장소입니다.",
    }
  )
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
            <div className="flex items-center gap-1 text-sm font-semibold text-gray-700">
              <Clock3 size={16} />
              {formatTime(place.time)}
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
  const [plan, setPlan] = useState(() => Array.isArray(initialPlan) ? initialPlan : samplePlan)
  const [selectedDayId, setSelectedDayId] = useState("all")
  const [selectedCategory, setSelectedCategory] = useState("all")
  const [activePlaceId, setActivePlaceId] = useState(null)
  const [showSaveNotice, setShowSaveNotice] = useState(false)
  const [routeModeByLeg, setRouteModeByLeg] = useState({})
  const [activeRoute, setActiveRoute] = useState(null)
  const [activeDayFlow, setActiveDayFlow] = useState(null)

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

  const handleOpenRoute = (day, dayIndex, fromPlace, toPlace) => {
    const routeId = `${fromPlace.id}->${toPlace.id}`
    const mode = routeModeByLeg[routeId] || "transit"
    setSelectedDayId(day.id)
    setActiveRoute({
      routeId,
      dayId: day.id,
      dayLabel: `DAY ${dayIndex + 1} · ${getTravelDate(day)}`,
      fromPlace,
      toPlace,
      mode,
      option: getSampleRouteOptions(fromPlace, toPlace)[mode],
    })
  }

  const handleSetLegMode = (routeId, mode) => {
    setRouteModeByLeg((current) => ({ ...current, [routeId]: mode }))
    setActiveRoute((current) => current?.routeId === routeId ? {
      ...current,
      mode,
      option: getSampleRouteOptions(current.fromPlace, current.toPlace)[mode],
    } : current)
  }

  const handleSelectRouteMode = (mode) => {
    if (!activeRoute) return
    handleSetLegMode(activeRoute.routeId, mode)
  }

  const handleOpenDayFlow = (day, dayIndex) => {
    setSelectedDayId(day.id)
    setActiveDayFlow({ day, dayIndex })
  }

  const [isEditing, setIsEditing] =
    useState(false)

  // 수정 방식 선택 및 AI 추천 안내 모달
  const [isEditModeModalOpen, setIsEditModeModalOpen] =
    useState(false)
  const [isAiRecommendInfoOpen, setIsAiRecommendInfoOpen] =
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
  const [newPlaceDescription, setNewPlaceDescription] =
    useState("")
  const [newPlaceCategory, setNewPlaceCategory] =
    useState("관광")

  useEffect(() => {
    const query = placeSearchText.trim()
    if (!isPlaceSearchOpen || query.length < 2 || selectedPlaceResult?.name === query) {
      setPlaceSearchResults([])
      setIsSearchingPlaces(false)
      return undefined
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
    setIsPlaceSearchOpen(true)
  }

  const handleConfirmAddPlace = () => {
    const selectedPlace = selectedPlaceResult

    if (!selectedPlace || selectedDayIndex === null) return

    const categoryIcons = {
      관광: Landmark,
      맛집: Utensils,
      카페: Coffee,
      자연: Trees,
      기타: MapPin,
    }

    const newPlace = {
      id: `place-${Date.now()}`,
      time: "18:00",
      name: selectedPlace.name,
      address: selectedPlace.address,
      latitude: Number(selectedPlace.latitude),
      longitude: Number(selectedPlace.longitude),
      description: newPlaceDescription.trim(),
      category: newPlaceCategory,
      icon: categoryIcons[newPlaceCategory] || Landmark,
    }

    setPlan((currentPlan) =>
      currentPlan.map((day, index) => {
        if (index !== selectedDayIndex) return day

        return {
          ...day,
          places: [...day.places, newPlace],
        }
      })
    )

    setIsPlaceSearchOpen(false)
    setSelectedDayIndex(null)
    setPlaceSearchText("")
    setPlaceSearchResults([])
    setSelectedPlaceResult(null)
    setNewPlaceDescription("")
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
            {travelData?.destination ||
              "부산"}{" "}
            여행 일정
          </h1>

          <p className="mt-2 text-gray-500">
            AI가 추천한 여행 일정을 확인하고
            원하는 대로 수정해보세요.
          </p>
        </div>


        {/* -------------------------------- */}
        {/* 여행 일정 */}
        {/* -------------------------------- */}

        {/* 여행지 지도 */}
<div className="mb-8 rounded-3xl bg-white p-6 shadow-sm">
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
    ><span className="h-2 w-2 rounded-full" style={{ backgroundColor: dayColors[dayIndex % dayColors.length].main }} />DAY {dayIndex + 1}<span className="font-normal opacity-75">{getTravelDate(day)}</span></button>
  ))}
</div>
<div className="mb-4 flex flex-wrap items-center gap-2" aria-label="장소 종류 필터">
  <span className="mr-1 text-xs font-semibold text-gray-500">종류</span>
  {[
    { key: "all", label: "전체" },
    { key: "coffee", label: "카페" },
    { key: "food", label: "음식점" },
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

        <DndContext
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
                          DAY {dayIndex + 1}
                        </div>

                        <h2 className="mt-1 text-xl font-bold text-gray-900">
                          {getTravelDate(day)}
                        </h2>
                      </div>

                      {day.places.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleOpenDayFlow(day, dayIndex)}
                          className="inline-flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-700 transition hover:border-violet-300 hover:bg-violet-100 sm:px-4 sm:text-sm"
                        >
                          <RouteIcon size={16} />
                          <span>하루 동선 보기</span>
                        </button>
                      )}
                    </div>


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
                              const routeId = `${place.id}->${nextPlace.id}`
                              const mode = routeModeByLeg[routeId] || "transit"
                              const route = getSampleRouteOptions(place, nextPlace)[mode]
                              const Icon = routeModeInfo[mode].Icon
                              return (
                                <button
                                  type="button"
                                  onClick={() => handleOpenRoute(day, dayIndex, place, nextPlace)}
                                  className="group flex w-full items-center gap-3 px-4 py-1.5 text-left"
                                  aria-label={`${place.name}에서 ${nextPlace.name}까지 이동 정보 보기`}
                                >
                                  <span className="ml-[9px] h-5 border-l-2 border-dashed border-sky-200" />
                                  <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 group-hover:bg-violet-100">
                                    <Icon size={14} />{routeModeInfo[mode].label}
                                  </span>
                                  <span className="text-xs text-gray-500">약 {route.minutes}분 · {formatDistance(route.distanceKm)}</span>
                                  <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-sky-600">
                                    상세 <ArrowRight size={13} />
                                  </span>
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

        </DndContext>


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
                setIsEditModeModalOpen(true)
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


      {activeDayFlow && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/45 px-0 py-0 backdrop-blur-sm sm:items-center sm:px-4 sm:py-6"
          onClick={(event) => {
            if (event.target === event.currentTarget) setActiveDayFlow(null)
          }}
        >
          <section role="dialog" aria-modal="true" aria-labelledby="day-flow-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-violet-600">DAY {activeDayFlow.dayIndex + 1} 동선 · {getTravelDate(activeDayFlow.day)}</p>
                <h2 id="day-flow-title" className="mt-1 text-xl font-bold text-gray-900">하루 동선</h2>
                <p className="mt-1 text-sm text-gray-500">방문 순서와 장소 사이 이동 정보를 확인하고 수단을 바꿀 수 있어요.</p>
              </div>
              <button type="button" onClick={() => setActiveDayFlow(null)} className="rounded-full p-2 text-gray-400 hover:bg-gray-100" aria-label="하루 동선 닫기"><X size={20} /></button>
            </div>

            {(() => {
              const places = activeDayFlow.day.places
              const legs = places.slice(0, -1).map((fromPlace, index) => {
                const toPlace = places[index + 1]
                const routeId = `${fromPlace.id}->${toPlace.id}`
                const mode = routeModeByLeg[routeId] || "transit"
                return { fromPlace, toPlace, routeId, mode, option: getSampleRouteOptions(fromPlace, toPlace)[mode] }
              })
              const totalMinutes = legs.reduce((sum, leg) => sum + leg.option.minutes, 0)
              const totalDistance = legs.reduce((sum, leg) => sum + leg.option.distanceKm, 0)

              return (
                <>
                  <div className="mb-5 grid grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-violet-50 p-4"><p className="text-xs font-medium text-violet-600">총 이동 시간</p><p className="mt-1 text-xl font-bold text-violet-900">약 {totalMinutes}분</p></div>
                    <div className="rounded-2xl bg-sky-50 p-4"><p className="text-xs font-medium text-sky-600">총 이동 거리</p><p className="mt-1 text-xl font-bold text-sky-900">{formatDistance(totalDistance)}</p></div>
                  </div>

                  <div className="space-y-1">
                    {places.map((place, index) => {
                      const leg = legs[index]
                      return (
                        <Fragment key={place.id}>
                          <div className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-white px-4 py-3">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">{index + 1}</span>
                            <PlaceIcon category={place.category} name={place.name} size={17} className="shrink-0 text-sky-600" />
                            <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-gray-900">{place.name}</p><p className="mt-0.5 text-xs text-gray-500">{place.time || "시간 미정"}</p></div>
                            {place.visited && <CheckCircle2 size={17} className="shrink-0 text-emerald-600" />}
                          </div>
                          {leg && (
                            <div className="ml-7 border-l-2 border-dashed border-violet-200 py-2 pl-4">
                              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                                <span>약 {leg.option.minutes}분 · {formatDistance(leg.option.distanceKm)}</span>
                                <span className="text-gray-300">·</span>
                                <span>{routeModeInfo[leg.mode].label}</span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {Object.entries(routeModeInfo).map(([mode, info]) => {
                                  const Icon = info.Icon
                                  const selected = leg.mode === mode
                                  return (
                                    <button
                                      key={mode}
                                      type="button"
                                      onClick={() => handleSetLegMode(leg.routeId, mode)}
                                      aria-label={`${leg.fromPlace.name}에서 ${leg.toPlace.name}까지 ${info.label} 선택`}
                                      aria-pressed={selected}
                                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${selected ? "border-violet-300 bg-violet-100 text-violet-800" : "border-gray-200 bg-white text-gray-500 hover:bg-gray-50"}`}
                                    ><Icon size={13} style={selected ? { color: info.color } : undefined} />{info.label}</button>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </Fragment>
                      )
                    })}
                  </div>

                  {legs.length === 0 && <p className="rounded-xl bg-gray-50 p-4 text-center text-sm text-gray-500">이 날짜에는 이동 구간이 없습니다.</p>}
                </>
              )
            })()}

            <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-800">화면 흐름 확인용 예시 정보입니다. 실제 이동 시간·거리·대중교통 경로는 API 연결 후 제공되며, 현재 값은 예시 좌표 기반 추정치입니다.</p>
            <button type="button" onClick={() => setActiveDayFlow(null)} className="mt-5 w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white hover:bg-slate-800">닫기</button>
          </section>
        </div>
      )}

      {activeRoute && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/45 px-0 py-0 backdrop-blur-sm sm:items-center sm:px-4 sm:py-6"
          onClick={(event) => {
            if (event.target === event.currentTarget) setActiveRoute(null)
          }}
        >
          <section role="dialog" aria-modal="true" aria-labelledby="route-detail-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-violet-600">{activeRoute.dayLabel} · 이동 경로 예시</p>
                <h2 id="route-detail-title" className="mt-1 text-xl font-bold text-gray-900">이동 방법을 선택하세요</h2>
              </div>
              <button type="button" onClick={() => setActiveRoute(null)} className="rounded-full p-2 text-gray-400 hover:bg-gray-100" aria-label="이동 정보 닫기"><X size={20} /></button>
            </div>

            <div className="mb-5 flex items-center gap-3 rounded-2xl bg-gray-50 p-4">
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-gray-900">{activeRoute.fromPlace.name}</p><p className="mt-1 text-xs text-gray-400">출발</p></div>
              <ArrowRight size={18} className="shrink-0 text-gray-400" />
              <div className="min-w-0 flex-1 text-right"><p className="truncate text-sm font-semibold text-gray-900">{activeRoute.toPlace.name}</p><p className="mt-1 text-xs text-gray-400">도착</p></div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {Object.entries(routeModeInfo).map(([mode, info]) => {
                const option = getSampleRouteOptions(activeRoute.fromPlace, activeRoute.toPlace)[mode]
                const Icon = info.Icon
                const selected = activeRoute.mode === mode
                return (
                  <button key={mode} type="button" onClick={() => handleSelectRouteMode(mode)} aria-pressed={selected} className={`rounded-2xl border p-3 text-left transition ${selected ? "border-violet-400 bg-violet-50 ring-2 ring-violet-100" : "border-gray-200 hover:bg-gray-50"}`}>
                    <Icon size={18} style={{ color: info.color }} />
                    <p className="mt-2 text-xs font-semibold text-gray-700">{info.label}</p>
                    <p className="mt-1 text-sm font-bold text-gray-900">약 {option.minutes}분</p>
                    <p className="text-xs text-gray-500">{formatDistance(option.distanceKm)}</p>
                  </button>
                )
              })}
            </div>

            <div className="mt-5 rounded-2xl border border-violet-100 bg-violet-50/50 p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 font-bold text-gray-900">
                  {(() => { const Icon = routeModeInfo[activeRoute.mode].Icon; return <Icon size={18} style={{ color: routeModeInfo[activeRoute.mode].color }} /> })()}
                  {routeModeInfo[activeRoute.mode].label} 이동 안내
                </div>
                <span className="text-sm font-bold text-violet-700">약 {activeRoute.option.minutes}분 · {formatDistance(activeRoute.option.distanceKm)}</span>
              </div>
              <ol className="space-y-3">
                {getSampleRouteSteps(activeRoute.mode, activeRoute.fromPlace, activeRoute.toPlace, activeRoute.option.minutes).map((step, index) => {
                  const Icon = step.icon
                  return (
                    <li key={`${step.title}-${index}`} className="flex gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold text-violet-700">{index + 1}</span>
                      <div className="min-w-0 flex-1"><p className="flex items-center gap-1.5 text-sm font-semibold text-gray-800"><Icon size={15} className="text-gray-500" />{step.title}</p><p className="mt-1 text-xs leading-5 text-gray-500">{step.description}</p></div>
                    </li>
                  )
                })}
              </ol>
            </div>

            <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-800">화면 흐름을 보여주는 예시 정보예요. 실제 거리·시간·버스/지하철 경로는 이동 API 연결 후 제공됩니다. 지도 선은 두 장소를 잇는 직선입니다.</p>
            <button type="button" onClick={() => setActiveRoute(null)} className="mt-5 w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white hover:bg-slate-800">닫기</button>
          </section>
        </div>
      )}

      {/* ================================== */}
      {/* 수정 방식 선택 모달 */}
      {/* ================================== */}
      {isEditModeModalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 px-4 py-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsEditModeModalOpen(false)
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-mode-title"
            className="w-full max-w-xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
          >
            <div className="mb-6 flex items-start justify-between gap-3">
              <div>
                <h2 id="edit-mode-title" className="text-2xl font-bold text-gray-900">
                  여행 계획 수정하기
                </h2>
                <p className="mt-2 text-sm text-gray-500">
                  어떤 방식으로 여행 일정을 수정할까요?
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEditModeModalOpen(false)}
                className="rounded-full p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                aria-label="닫기"
              >
                <X size={21} />
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setIsEditModeModalOpen(false)
                  setIsAiRecommendInfoOpen(true)
                }}
                className="group rounded-2xl border border-purple-200 bg-purple-50/60 p-5 text-left transition hover:border-purple-400 hover:bg-purple-50 hover:shadow-md"
              >
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-purple-100 text-purple-600 group-hover:bg-purple-200">
                  <Sparkles size={25} />
                </div>
                <h3 className="text-lg font-bold text-gray-900">AI에게 추천받기</h3>
                <p className="mt-2 text-sm leading-6 text-gray-600">
                  기존 여행 조건과 일정을 바탕으로 장소를 바꾸거나 새로운 일정을 추천받아요.
                </p>
                <div className="mt-4 space-y-1 text-xs text-gray-500">
                  <p>· 기존 장소 대체 추천</p>
                  <p>· 새로운 장소 추가 추천</p>
                  <p>· 여행 동선 및 일정 개선</p>
                </div>
                <span className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-purple-700">
                  AI 추천 선택하기 <span aria-hidden="true">→</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsEditModeModalOpen(false)
                  setIsEditing(true)
                }}
                className="group rounded-2xl border border-sky-200 bg-sky-50/60 p-5 text-left transition hover:border-sky-400 hover:bg-sky-50 hover:shadow-md"
              >
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-sky-100 text-sky-600 group-hover:bg-sky-200">
                  <Pencil size={24} />
                </div>
                <h3 className="text-lg font-bold text-gray-900">직접 수정하기</h3>
                <p className="mt-2 text-sm leading-6 text-gray-600">
                  원하는 장소와 시간을 직접 입력하고 여행 일정을 자유롭게 편집해요.
                </p>
                <div className="mt-4 space-y-1 text-xs text-gray-500">
                  <p>· 장소 추가 및 삭제</p>
                  <p>· 방문 시간 변경</p>
                  <p>· 일정 순서 변경</p>
                </div>
                <span className="mt-5 inline-flex items-center gap-1 text-sm font-semibold text-sky-700">
                  직접 수정 선택하기 <span aria-hidden="true">→</span>
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsEditModeModalOpen(false)}
              className="mt-5 w-full rounded-xl border border-gray-200 px-4 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50"
            >
              취소
            </button>
          </section>
        </div>
      )}

      {/* ================================== */}
      {/* AI 추천 연동 대기 안내 모달 */}
      {/* ================================== */}
      {isAiRecommendInfoOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 px-4 py-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsAiRecommendInfoOpen(false)
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-recommend-title"
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-purple-100 text-purple-600">
              <Sparkles size={28} />
            </div>
            <h2 id="ai-recommend-title" className="text-xl font-bold text-gray-900">
              AI 일정 추천
            </h2>
            <p className="mt-3 text-sm leading-6 text-gray-600">
              AI 추천 기능은 알고리즘과 백엔드 연동이 완료된 후 사용할 수 있어요.
              연동이 완료되면 현재 여행 조건과 선택한 일정을 바탕으로 추천 장소를 보여드릴게요.
            </p>
            <div className="mt-5 rounded-2xl bg-purple-50 p-4 text-sm text-purple-800">
              <p className="font-semibold">연동 후 제공할 기능</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-purple-700">
                <li>선택한 장소를 다른 장소로 대체 추천</li>
                <li>현재 일정에 어울리는 장소 추가 추천</li>
                <li>이동 동선을 고려한 일정 개선</li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => setIsAiRecommendInfoOpen(false)}
              className="mt-6 w-full rounded-xl bg-purple-600 px-4 py-3 font-semibold text-white transition hover:bg-purple-700"
            >
              확인
            </button>
          </section>
        </div>
      )}

      {/* ================================== */}
      {/* 장소 검색 및 일정 추가 모달 */}
      {/* ================================== */}
      {isPlaceSearchOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4 py-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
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
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    handleConfirmAddPlace()
                  }
                }}
                placeholder="예: 해운대 해수욕장, 부산역, 숙소명"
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
                <label htmlFor="new-place-category" className="mb-2 block text-sm font-semibold text-gray-700">
                  장소 유형
                </label>
                <select
                  id="new-place-category"
                  value={newPlaceCategory}
                  onChange={(e) => setNewPlaceCategory(e.target.value)}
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
                  placeholder="예: 점심 식사"
                  className="w-full rounded-xl border border-gray-200 px-3 py-3 text-sm outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsPlaceSearchOpen(false)}
                className="rounded-xl border border-gray-200 px-5 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirmAddPlace}
                disabled={!selectedPlaceResult}
                className="rounded-xl bg-sky-500 px-5 py-3 text-sm font-semibold text-white hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                일정에 추가
              </button>
            </div>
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


              <div className="text-sm text-gray-600">
                ⭐{" "}
                {
                  getPlaceDetail(
                    selectedPlace
                  ).rating
                }
              </div>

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
