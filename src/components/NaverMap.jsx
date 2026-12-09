import { useEffect, useRef } from "react"
import { getPlaceIconKey, getPlaceIconMarkup } from "./PlaceIcon"
import { geocodeAddress, searchPlaces } from "../api/travel"

const knownPlaceCoordinates = {
  부산역: [35.1152, 129.0403],
  구포역: [35.2055, 128.9972],
  김해국제공항: [35.179444, 128.938056],
  부산종합버스터미널: [35.2836, 129.0955],
  부산서부버스터미널: [35.1629, 128.9847],
}

const dayColors = [
  { main: "#0284c7", soft: "#e0f2fe", text: "#0369a1" },
  { main: "#8b5cf6", soft: "#ede9fe", text: "#6d28d9" },
  { main: "#e11d48", soft: "#ffe4e6", text: "#be123c" },
  { main: "#d97706", soft: "#fef3c7", text: "#b45309" },
  { main: "#4f46e5", soft: "#e0e7ff", text: "#4338ca" },
]

const getItineraryIcon = (categoryIcon, color, active = false) => ({
  content: `<div style="width:42px;height:42px;border:3px solid ${active ? "#fef08a" : "white"};border-radius:50% 50% 50% 10%;transform:rotate(-45deg);background:${color};display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px #0f172a40"><svg xmlns="http://www.w3.org/2000/svg" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(45deg)">${getPlaceIconMarkup(categoryIcon)}</svg></div>`,
  size: new window.naver.maps.Size(42, 42),
  anchor: new window.naver.maps.Point(21, 39),
})

const getCoordinates = (place) => {
  const nestedLocation = place?.location && typeof place.location === "object" ? place.location : {}
  const coordinates = place?.coordinates || place?.position || nestedLocation.coordinates || nestedLocation.position
  const lat = place?.latitude ?? place?.lat ?? nestedLocation.latitude ?? nestedLocation.lat ?? coordinates?.lat ?? coordinates?.latitude
  const lng = place?.longitude ?? place?.lng ?? nestedLocation.longitude ?? nestedLocation.lng ?? coordinates?.lng ?? coordinates?.longitude
  if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
    return [Number(lat), Number(lng)]
  }
  return null
}

const toLatLngPair = (point) => {
  if (Array.isArray(point) && point.length >= 2) {
    const first = Number(point[0])
    const second = Number(point[1])
    if (Number.isFinite(first) && Number.isFinite(second)) return [second, first]
  }
  if (!point || typeof point !== "object") return null
  const lat = point.latitude ?? point.lat
  const lng = point.longitude ?? point.lng ?? point.lon
  if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) return [Number(lat), Number(lng)]
  // GeoJSON/Naver route points commonly use x=longitude and y=latitude.
  if (Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y))) return [Number(point.y), Number(point.x)]
  return null
}

const findRouteGeometry = (value) => {
  const visited = new Set()
  const walk = (item, depth = 0) => {
    if (!item || typeof item !== "object" || depth > 7 || visited.has(item)) return null
    visited.add(item)
    if (Array.isArray(item)) {
      const points = item.map(toLatLngPair)
      if (points.length >= 2 && points.every(Boolean)) return points
      for (const child of item) {
        const found = walk(child, depth + 1)
        if (found) return found
      }
      return null
    }
    const direct = toLatLngPair(item)
    if (direct) return null
    for (const [key, child] of Object.entries(item)) {
      if (/path|coordinate|geometry|point|polyline|vertex|route/i.test(key)) {
        const found = walk(child, depth + 1)
        if (found) return found
      }
    }
    return null
  }
  const geometry = walk(value)
  if (geometry?.length >= 2) return geometry

  // Some routing responses provide step endpoints instead of a route geometry.
  const legs = []
  const collectLegs = (item, depth = 0) => {
    if (!item || typeof item !== "object" || depth > 7) return
    if (Array.isArray(item)) return item.forEach((child) => collectLegs(child, depth + 1))
    const start = toLatLngPair({ latitude: item.start_latitude ?? item.startLatitude, longitude: item.start_longitude ?? item.startLongitude })
    const end = toLatLngPair({ latitude: item.end_latitude ?? item.endLatitude, longitude: item.end_longitude ?? item.endLongitude })
    if (start && end) legs.push(start, end)
    Object.values(item).forEach((child) => collectLegs(child, depth + 1))
  }
  collectLegs(value)
  return legs.length >= 2 ? legs : null
}

const getPlaceSearchQuery = (place) => {
  const location = place?.location
  const locationText = typeof location === "string"
    ? location
    : location && typeof location === "object"
      ? location.name || location.placeName || location.place_name || location.address || location.roadAddress || location.road_address || ""
      : ""
  const value = place?.address || place?.roadAddress || place?.road_address || locationText || place?.name
  return typeof value === "string" ? value.trim() : ""
}

export default function NaverMap({
  destination = "",
  startPlace = "",
  endPlace = "",
  startPlaceLocation = null,
  endPlaceLocation = null,
  plan = [],
  selectedDayId = "all",
  categoryFilter = "all",
  selectedPlaceId = null,
  onSelectPlace,
  selectedRoute = null,
  onRouteStatus,
}) {
  const mapElement = useRef(null)
  const mapRef = useRef(null)
  const destinationMarkerRef = useRef(null)
  const itineraryMarkersRef = useRef([])
  const routeMarkersRef = useRef([])
  const routePolylineRef = useRef(null)
  const onRouteStatusRef = useRef(onRouteStatus)
  const onSelectPlaceRef = useRef(onSelectPlace)
  const selectedPlaceIdRef = useRef(selectedPlaceId)
  const hasUserChangedDayRef = useRef(false)
  const previousDayIdRef = useRef(selectedDayId)
  useEffect(() => { onSelectPlaceRef.current = onSelectPlace }, [onSelectPlace])
  useEffect(() => { onRouteStatusRef.current = onRouteStatus }, [onRouteStatus])
  useEffect(() => { selectedPlaceIdRef.current = selectedPlaceId }, [selectedPlaceId])
  useEffect(() => {
    if (previousDayIdRef.current !== selectedDayId) {
      hasUserChangedDayRef.current = true
      previousDayIdRef.current = selectedDayId
    }
  }, [selectedDayId])

  useEffect(() => {
    if (!window.naver?.maps || !mapElement.current) {
      console.error("네이버 지도 SDK를 불러오지 못했습니다.")
      return
    }
    mapRef.current = new window.naver.maps.Map(mapElement.current, {
      center: new window.naver.maps.LatLng(36.5, 127.8),
      zoom: 7,
    })
  }, [])

  useEffect(() => {
    if (!destination.trim() || !mapRef.current || !window.naver?.maps?.Service) return
    window.naver.maps.Service.geocode({ query: destination }, (status, response) => {
      if (status !== window.naver.maps.Service.Status.OK) return
      const result = response?.v2?.addresses?.[0]
      if (!result || !mapRef.current) return
      const position = new window.naver.maps.LatLng(Number(result.y), Number(result.x))
      if (destinationMarkerRef.current) destinationMarkerRef.current.setMap(null)
      destinationMarkerRef.current = new window.naver.maps.Marker({
        position,
        map: mapRef.current,
        title: `${destination} 여행지`,
      })
      mapRef.current.setCenter(position)
      mapRef.current.setZoom(12)
    })
  }, [destination])

  useEffect(() => {
    if (!mapRef.current || !window.naver?.maps?.Service) return
    let cancelled = false
    itineraryMarkersRef.current.forEach(({ marker }) => marker.setMap(null))
    itineraryMarkersRef.current = []

    const visibleDays = selectedDayId === "all"
      ? plan
      : plan.filter((day) => String(day.id) === String(selectedDayId))
    const entries = visibleDays.flatMap((day) => {
      const actualDayIndex = plan.findIndex((item) => String(item.id) === String(day.id))
      return (day.places || [])
        .filter((place) => categoryFilter === "all" || getPlaceIconKey(place) === categoryFilter)
        .map((place) => ({
          dayId: day.id,
          place,
          dayIndex: actualDayIndex,
          categoryIcon: getPlaceIconKey(place),
        }))
    })
    const bounds = new window.naver.maps.LatLngBounds()
    let resolvedCount = 0
    const positions = []

    const finishIfReady = () => {
      if (cancelled || resolvedCount !== entries.length || positions.length === 0 || !mapRef.current) return
      // 첫 화면은 사용자가 선택한 여행 지역을 중심으로 보여줍니다.
      // 사용자가 날짜를 고른 뒤에는 선택한 일정 핀 범위로 맞춥니다.
      if (destination.trim() && !hasUserChangedDayRef.current) return
      if (positions.length === 1) {
        mapRef.current.setCenter(positions[0])
        mapRef.current.setZoom(14)
      } else {
        mapRef.current.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 })
      }
    }

    const addPlaceMarker = (entry, location) => {
      if (cancelled || !mapRef.current) return
      const isActive = String(entry.place.id) === String(selectedPlaceIdRef.current)
      const dayColor = dayColors[entry.dayIndex % dayColors.length].main
      const marker = new window.naver.maps.Marker({
        position: location,
        map: mapRef.current,
        title: `${entry.place.name || "일정 장소"}`,
        zIndex: isActive ? 200 : 100,
        icon: getItineraryIcon(entry.categoryIcon, dayColor, isActive),
      })
      window.naver.maps.Event.addListener(marker, "click", () => {
        onSelectPlaceRef.current?.(entry.place.id, entry.dayId)
      })
      itineraryMarkersRef.current.push({
        marker,
        placeId: entry.place.id,
        categoryIcon: entry.categoryIcon,
        dayColor,
      })
      positions.push(location)
      bounds.extend(location)
    }

    if (entries.length === 0) return undefined
    entries.forEach((entry) => {
      const { place } = entry
      const coordinates = getCoordinates(place)
      if (coordinates) {
        addPlaceMarker(entry, new window.naver.maps.LatLng(coordinates[0], coordinates[1]))
        resolvedCount += 1
        finishIfReady()
        return
      }

      const query = getPlaceSearchQuery(place)
      const fallback = knownPlaceCoordinates[String(place.name || "").replaceAll(" ", "")]
      if (!query) {
        resolvedCount += 1
        finishIfReady()
        return
      }
      const resolve = async () => {
        let result = null
        try {
          const matches = await searchPlaces(query)
          const match = Array.isArray(matches) ? matches[0] : null
          if (match && Number.isFinite(Number(match.latitude)) && Number.isFinite(Number(match.longitude))) {
            result = { y: match.latitude, x: match.longitude }
          }
          if (!result) {
            const addresses = await geocodeAddress(query)
            const address = Array.isArray(addresses) ? addresses[0] : null
            if (address && Number.isFinite(Number(address.latitude)) && Number.isFinite(Number(address.longitude))) {
              result = { y: address.latitude, x: address.longitude }
            }
          }
        } catch (error) {
          console.warn(`장소 좌표 API 조회 실패: ${query}`, error)
        }
        if (cancelled) return
        if (result) {
          addPlaceMarker(entry, new window.naver.maps.LatLng(Number(result.y), Number(result.x)))
          resolvedCount += 1
          finishIfReady()
          return
        }
        window.naver.maps.Service.geocode({ query }, (status, response) => {
          if (cancelled) return
          const naverResult = status === window.naver.maps.Service.Status.OK
            ? response?.v2?.addresses?.[0]
            : null
          if (naverResult) addPlaceMarker(entry, new window.naver.maps.LatLng(Number(naverResult.y), Number(naverResult.x)))
          else if (fallback) addPlaceMarker(entry, new window.naver.maps.LatLng(fallback[0], fallback[1]))
          else console.warn(`일정 장소 좌표를 찾지 못했습니다: ${place.name || query}`)
          resolvedCount += 1
          finishIfReady()
        })
      }
      resolve()
    })

    return () => {
      cancelled = true
      itineraryMarkersRef.current.forEach(({ marker }) => marker.setMap(null))
      itineraryMarkersRef.current = []
    }
  }, [categoryFilter, destination, plan, selectedDayId])

  useEffect(() => {
    if (!mapRef.current || !window.naver?.maps?.Service) return
    let cancelled = false
    routeMarkersRef.current.forEach((marker) => marker.setMap(null))
    routeMarkersRef.current = []
    const places = [
      { label: "S", name: "여행 시작", place: startPlace, location: startPlaceLocation, color: "#16a34a" },
      { label: "E", name: "여행 종료", place: endPlace, location: endPlaceLocation, color: "#ef4444" },
    ].filter((item) => item.place?.trim())
    if (places.length === 0) return undefined
    places.forEach(({ label, name, place, location, color }) => {
      const addMarker = (lat, lng) => {
        if (cancelled) return
        const position = new window.naver.maps.LatLng(Number(lat), Number(lng))
        const marker = new window.naver.maps.Marker({
          position,
          map: mapRef.current,
          title: `${name}: ${place}`,
          zIndex: label === "S" ? 300 : 301,
          icon: {
            content: `<div style="width:34px;height:34px;border:3px solid white;border-radius:50%;background:${color};color:white;display:flex;align-items:center;justify-content:center;font:bold 14px sans-serif;box-shadow:0 2px 6px #0005">${label}</div>`,
            size: new window.naver.maps.Size(34, 34),
            anchor: new window.naver.maps.Point(17, 17),
          },
        })
        routeMarkersRef.current.push(marker)
      }
      const coordinates = getCoordinates(location)
      if (coordinates) {
        addMarker(coordinates[0], coordinates[1])
        return
      }
      const query = place.trim()
      const fallback = knownPlaceCoordinates[query.replaceAll(" ", "")]
      const resolve = async () => {
        try {
          const matches = await searchPlaces(query)
          const match = Array.isArray(matches) ? matches[0] : null
          if (match && Number.isFinite(Number(match.latitude)) && Number.isFinite(Number(match.longitude))) {
            addMarker(match.latitude, match.longitude)
            return
          }
          const addresses = await geocodeAddress(query)
          const address = Array.isArray(addresses) ? addresses[0] : null
          if (address && Number.isFinite(Number(address.latitude)) && Number.isFinite(Number(address.longitude))) {
            addMarker(address.latitude, address.longitude)
            return
          }
        } catch (error) {
          console.warn(`${name} 위치 API 조회 실패: ${query}`, error)
        }
        if (fallback) {
          addMarker(fallback[0], fallback[1])
          return
        }
        console.warn(`${name} 위치 좌표를 찾지 못했습니다: ${query}`)
      }
      resolve()
    })
    return () => {
      cancelled = true
      routeMarkersRef.current.forEach((marker) => marker.setMap(null))
      routeMarkersRef.current = []
    }
  }, [startPlace, endPlace, startPlaceLocation, endPlaceLocation])

  useEffect(() => {
    if (!selectedPlaceId || !mapRef.current) return
    const selectedEntry = itineraryMarkersRef.current.find(({ placeId }) =>
      String(placeId) === String(selectedPlaceId)
    )
    if (selectedEntry) {
      const { marker } = selectedEntry
      mapRef.current.setCenter(marker.getPosition())
      mapRef.current.setZoom(14)
      marker.setZIndex(200)
      marker.setIcon(getItineraryIcon(
        selectedEntry.categoryIcon,
        selectedEntry.dayColor,
        true,
      ))
    }
    itineraryMarkersRef.current.forEach(({ marker, placeId, categoryIcon, dayColor }) => {
      if (String(placeId) !== String(selectedPlaceId)) {
        marker.setZIndex(100)
        marker.setIcon(getItineraryIcon(categoryIcon, dayColor))
      }
    })
  }, [categoryFilter, selectedPlaceId, selectedDayId])

  useEffect(() => {
    const map = mapRef.current
    const maps = window.naver?.maps
    if (routePolylineRef.current) {
      routePolylineRef.current.setMap(null)
      routePolylineRef.current = null
    }
    if (!selectedRoute || !map || !maps) {
      onRouteStatusRef.current?.("idle")
      return undefined
    }
    let cancelled = false
    onRouteStatusRef.current?.("loading")

    const boundsFor = (positions) => {
      const bounds = new maps.LatLngBounds()
      positions.forEach((position) => bounds.extend(position))
      if (positions.length === 1) {
        map.setCenter(positions[0])
        map.setZoom(15)
      } else {
        map.fitBounds(bounds, { top: 70, right: 70, bottom: 70, left: 70 })
      }
    }
    const draw = (coords, exact) => {
      if (cancelled || !map) return
      const positions = coords.map(([lat, lng]) => new maps.LatLng(lat, lng))
      routePolylineRef.current = new maps.Polyline({
        map,
        path: positions,
        strokeColor: "#7c3aed",
        strokeWeight: 6,
        strokeOpacity: 0.9,
        strokeStyle: exact ? "solid" : "shortdash",
        strokeLineCap: "round",
        strokeLineJoin: "round",
        zIndex: 500,
      })
      boundsFor(positions)
      onRouteStatusRef.current?.(exact ? "route" : "approximate")
    }
    const routeGeometry = findRouteGeometry(selectedRoute.routeData)
      || findRouteGeometry(selectedRoute.toPlace)
    if (routeGeometry?.length >= 2) {
      draw(routeGeometry, true)
      return () => { cancelled = true }
    }

    const getMarkerPosition = (place) => {
      const marker = itineraryMarkersRef.current.find(({ placeId }) => String(placeId) === String(place?.id))?.marker
      const position = marker?.getPosition?.()
      return position ? [position.lat(), position.lng()] : null
    }
    const resolveCoordinate = async (place) => {
      const direct = getCoordinates(place)
      if (direct) return direct
      const markerPosition = getMarkerPosition(place)
      if (markerPosition) return markerPosition
      const query = getPlaceSearchQuery(place)
      if (!query) return null
      try {
        const matches = await searchPlaces(query)
        const match = Array.isArray(matches) ? matches[0] : null
        if (match && Number.isFinite(Number(match.latitude)) && Number.isFinite(Number(match.longitude))) return [Number(match.latitude), Number(match.longitude)]
        const addresses = await geocodeAddress(query)
        const address = Array.isArray(addresses) ? addresses[0] : null
        if (address && Number.isFinite(Number(address.latitude)) && Number.isFinite(Number(address.longitude))) return [Number(address.latitude), Number(address.longitude)]
      } catch (error) {
        console.warn(`경로 좌표 API 조회 실패: ${query}`, error)
      }
      if (!maps.Service) return null
      return new Promise((resolve) => maps.Service.geocode({ query }, (status, response) => {
        const result = status === maps.Service.Status.OK ? response?.v2?.addresses?.[0] : null
        resolve(result ? [Number(result.y), Number(result.x)] : null)
      }))
    }

    Promise.all([
      resolveCoordinate(selectedRoute.fromPlace),
      resolveCoordinate(selectedRoute.toPlace),
    ]).then(([start, end]) => {
      if (cancelled) return
      if (start && end) draw([start, end], false)
      else onRouteStatusRef.current?.("missing")
    })
    return () => { cancelled = true }
  }, [selectedRoute, plan, selectedDayId, categoryFilter])



  return (
    <div>
      {destination && <p className="mb-3 font-bold text-gray-800">📍 {destination} 여행 지도</p>}
      <div ref={mapElement} className="h-[450px] w-full rounded-2xl" />
    </div>
  )
}
