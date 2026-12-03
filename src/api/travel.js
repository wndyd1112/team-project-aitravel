
const API_BASE_URL = "https://team-project-aitravel.onrender.com"

async function getTravelData(endpoint, query) {
  const params = new URLSearchParams({ query: String(query || "").trim() })
  const response = await fetch(`${API_BASE_URL}${endpoint}?${params}`)
  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`${endpoint} 요청 실패 (${response.status}): ${errorText}`)
  }
  return response.json()
}

// 장소명 검색 결과에는 주소와 위도/경도가 포함됩니다.
export function searchPlaces(query) {
  return getTravelData("/places/search", query)
}

// 도로명 주소 등의 문자열을 좌표로 변환합니다.
export function geocodeAddress(query) {
  return getTravelData("/geocoding", query)
}

async function postTravelData(endpoint, travelData) {
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(travelData),
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(
      `${endpoint} 요청 실패 (${response.status}): ${errorText}`
    )
  }

  return response.json()
}

// 전체 여행 일정 생성
export function createTravelPlan(travelData) {
  return postTravelData("/trips", travelData)
}

// 여행 스타일별 장소 추천
export function getPlacesByStyles(travelData) {
  return postTravelData("/places-by-styles", travelData)
}
