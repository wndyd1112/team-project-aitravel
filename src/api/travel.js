
const API_BASE_URL = "https://team-project-aitravel.onrender.com"

function normalizeTransport(value) {
  const transport = String(value || "").trim().toUpperCase()
  if (["자동차", "CAR", "DRIVE", "DRIVING"].includes(transport)) return "DRIVING"
  if (["도보", "WALK", "WALKING", "FOOT"].includes(transport)) return "WALK"
  return value || "DRIVING"
}

async function fetchTravelApi(url, options) {
  try {
    return await fetch(url, options)
  } catch (error) {
    if (error instanceof TypeError) {
      const path = new URL(url).pathname
      throw new Error(
        `백엔드 ${path} 요청을 브라우저가 완료하지 못했습니다. 서버 연결, CORS 허용 도메인, OPTIONS 요청 처리 상태를 확인해주세요.`,
        { cause: error }
      )
    }
    throw error
  }
}

async function getTravelData(endpoint, query) {
  const params = new URLSearchParams({ query: String(query || "").trim() })
  const response = await fetchTravelApi(`${API_BASE_URL}${endpoint}?${params}`)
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
  // The form stores Korean labels, while the backend expects transport codes.
  // Keep this conversion at the API boundary so both create and revise requests agree.
  const requestData = endpoint === "/trips/revise"
    ? {
        ...travelData,
        itineraryRequest: {
          ...travelData.itineraryRequest,
          transport: normalizeTransport(travelData.itineraryRequest?.transport),
        },
      }
    : { ...travelData, transport: normalizeTransport(travelData.transport) }

  const response = await fetchTravelApi(`${API_BASE_URL}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestData),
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

// 현재 일정을 기준으로 사용자가 추가한 장소를 반영해 다시 조정합니다.
export function reviseTravelPlan(revisionData) {
  return postTravelData("/trips/revise", revisionData)
}

// 여행 스타일별 장소 추천
export function getPlacesByStyles(travelData) {
  return postTravelData("/places-by-styles", travelData)
}
