
import { useCallback, useEffect, useState } from "react"
import { Search, Bell, User, Menu, X, LoaderCircle } from "lucide-react"
import Start from "./pages/Start"
import Home from "./pages/Home"
import Result from "./pages/Result"
import { createTravelPlan } from "./api/travel"

const SAVED_TRIP_KEY = "ai-travel-optimizer:saved-trip"

const readSavedTrip = () => {
  try {
    const savedTrip = JSON.parse(localStorage.getItem(SAVED_TRIP_KEY) || "null")
    if (!savedTrip?.travelData) return null

    // 이전 결과 화면에서 예시 일정에 사용하던 ID는 재개 시 복원하지 않습니다.
    const hasLegacySamplePlan = Array.isArray(savedTrip.plan) && savedTrip.plan.some((day) =>
      Array.isArray(day.places) && day.places.some((place) => /^place-\d+$/.test(String(place.id)))
    )
    if (hasLegacySamplePlan) {
      const migratedTrip = { ...savedTrip, plan: null }
      localStorage.setItem(SAVED_TRIP_KEY, JSON.stringify(migratedTrip))
      return migratedTrip
    }

    return savedTrip
  } catch {
    return null
  }
}

const writeSavedTrip = (savedTrip) => {
  try {
    localStorage.setItem(SAVED_TRIP_KEY, JSON.stringify(savedTrip))
  } catch (error) {
    console.error("여행 계획을 브라우저에 저장하지 못했습니다:", error)
  }
}

function App() {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [step, setStep] = useState(0)
  const [travelData, setTravelData] = useState(null)
  const [savedTrip, setSavedTrip] = useState(readSavedTrip)
  const [isTripChoiceOpen, setIsTripChoiceOpen] = useState(() => Boolean(readSavedTrip()))

  // 백엔드 요청 상태
  const [isCreating, setIsCreating] = useState(false)

  // 화면이 바뀔 때 항상 맨 위로 이동
  useEffect(() => {
    window.history.scrollRestoration = "manual"

    window.scrollTo({
      top: 0,
      behavior: "instant",
    })

    return () => {
      window.history.scrollRestoration = "auto"
    }
  }, [step])

  const handlePlanChange = useCallback((plan) => {
    setSavedTrip((currentTrip) => {
      if (!currentTrip?.travelData) return currentTrip
      const nextTrip = {
        ...currentTrip,
        plan,
        updatedAt: new Date().toISOString(),
      }
      writeSavedTrip(nextTrip)
      return nextTrip
    })
  }, [])

  const handleSaveTrip = () => {
    if (savedTrip?.travelData) {
      writeSavedTrip({ ...savedTrip, updatedAt: new Date().toISOString() })
    }
  }

  const handleResumeTrip = () => {
    if (!savedTrip?.travelData) return
    setTravelData(savedTrip.travelData)
    setStep(2)
    setIsTripChoiceOpen(false)
  }

  const handleStartNewTrip = () => {
    setTravelData(null)
    setStep(1)
    setIsTripChoiceOpen(false)
  }

  // 여행 계획 생성 및 백엔드 전송
  const handleCreatePlan = async (data) => {
    setIsCreating(true)


    const requestData = {
      destination: data.destination,
      startDate: data.startDate,
      endDate: data.endDate,

      startPlace: data.startPlace,
      startTime: data.startTime,
      endPlace: data.endPlace,
      endTime: data.endTime,

      styles: data.styles,
      disliked: data.disliked,
      transport: data.transport,
    }

    try {
      const result = await createTravelPlan(requestData)

      const nextTravelData = {
        ...requestData,
        // 좌표는 프론트 지도에 사용하고 여행 생성 API 요청에는 포함하지 않습니다.
        startPlaceLocation: data.arrivalLocation || null,
        endPlaceLocation: data.departureLocation || null,
        result,
      }
      const nextSavedTrip = {
        travelData: nextTravelData,
        plan: null,
        updatedAt: new Date().toISOString(),
      }
      setTravelData(nextTravelData)
      setSavedTrip(nextSavedTrip)
      writeSavedTrip(nextSavedTrip)

      setStep(2)
    } catch (error) {
      console.error("여행 계획 생성 오류:", error)
      alert(`여행 계획 생성 실패: ${error.message}`)
    } finally {
      setIsCreating(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-100">

      {/* 상단 헤더 */}
      <header className="fixed top-0 left-0 right-0 z-50 h-16 bg-white border-b flex items-center justify-between px-6">

        <div className="flex items-center gap-3">

          <button
            type="button"
            onClick={() => setIsSidebarOpen(true)}
            className="text-gray-600 hover:text-blue-600 transition"
          >
            <Menu size={24} />
          </button>

          <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold">
            AI
          </div>

          <button
            type="button"
            onClick={() => {
              setTravelData(null)
              setStep(0)
              setIsTripChoiceOpen(Boolean(savedTrip?.travelData))
            }}
            className="text-lg font-bold text-gray-900 hover:text-sky-600 transition"
          >
            AI Travel Optimizer
          </button>

        </div>

        <div className="flex items-center gap-5">

          <div className="flex items-center gap-2 bg-gray-100 rounded-lg px-3 py-2">
            <Search size={18} className="text-gray-500" />

            <input
              type="text"
              placeholder="Search..."
              className="bg-transparent outline-none text-sm w-32"
            />
          </div>

          <button
            type="button"
            className="text-gray-600 hover:text-blue-600 transition"
          >
            <Bell size={20} />
          </button>

          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-full bg-gray-200 flex items-center justify-center">
              <User size={18} className="text-gray-600" />
            </div>

            <span className="text-sm font-medium text-gray-700">
              User
            </span>
          </div>

        </div>
      </header>

      {/* 사이드바 */}
      {isSidebarOpen && (
        <aside className="fixed left-0 top-16 z-50 h-[calc(100vh-4rem)] w-60 bg-white border-r p-4 shadow-lg">

          <div className="mb-6 flex items-center justify-between">
            <p className="text-sm font-semibold text-gray-500">
              MENU
            </p>

            <button
              type="button"
              onClick={() => setIsSidebarOpen(false)}
              className="text-gray-500 hover:text-gray-800 transition"
            >
              <X size={22} />
            </button>
          </div>

          <nav className="space-y-2">

            {/* 홈 */}
            <button
              type="button"
              onClick={() => {
                setStep(0)
                setTravelData(null)
                setIsTripChoiceOpen(Boolean(savedTrip?.travelData))
                setIsSidebarOpen(false)
              }}
              className="w-full rounded-lg px-4 py-3 text-left font-medium transition hover:bg-gray-100"
            >
              🏠 홈
            </button>

            {/* 여행 계획 만들기 */}
            <button
              type="button"
              onClick={() => {
                setStep(1)
                setTravelData(null)
                setIsSidebarOpen(false)
              }}
              className="w-full rounded-lg px-4 py-3 text-left font-medium transition hover:bg-gray-100"
            >
              ✈️ 여행 계획 만들기
            </button>

            {/* 여행 지도 */}
            <button
              type="button"
              onClick={() => {
                alert("여행 지도 기능은 준비 중입니다.")
              }}
              className="w-full rounded-lg px-4 py-3 text-left transition hover:bg-gray-100"
            >
              🗺️ 여행 지도
            </button>

            {/* 일정 보기 */}
            <button
              type="button"
              onClick={() => {
                alert("일정 보기 기능은 준비 중입니다.")
              }}
              className="w-full rounded-lg px-4 py-3 text-left transition hover:bg-gray-100"
            >
              📅 일정 보기
            </button>

            {/* 여행 요약 */}
            <button
              type="button"
              onClick={() => {
                alert("여행 요약 기능은 준비 중입니다.")
              }}
              className="w-full rounded-lg px-4 py-3 text-left transition hover:bg-gray-100"
            >
              📊 여행 요약
            </button>

            <div className="my-4 border-t border-gray-200" />

            {/* 설정 */}
            <button
              type="button"
              onClick={() => {
                alert("설정 기능은 준비 중입니다.")
              }}
              className="w-full rounded-lg px-4 py-3 text-left transition hover:bg-gray-100"
            >
              ⚙️ 설정
            </button>

          </nav>
        </aside>
      )}

      {/* 본문 */}
      <main className="flex-1 pt-16">

        {/* 시작 화면 */}
        {step === 0 && (
          <Start
            onStart={() => setStep(1)}
          />
        )}

        {/* 여행 정보 입력 화면 */}
        {step === 1 && (
          <Home
            isCreating={isCreating}
            onCreatePlan={handleCreatePlan}
          />
        )}

        {/* 여행 결과 화면 */}
        {step === 2 && (
          <Result
            travelData={travelData}
            initialPlan={savedTrip?.plan}
            onPlanChange={handlePlanChange}
            onBack={() => setStep(1)}
            onSave={handleSaveTrip}
          />
        )}

      </main>

      {isCreating && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 px-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="trip-creation-title"
          aria-describedby="trip-creation-description"
          aria-busy="true"
        >
          <section className="w-full max-w-sm rounded-3xl bg-white px-8 py-9 text-center shadow-2xl">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-sky-50 text-sky-600">
              <LoaderCircle size={38} className="animate-spin" aria-hidden="true" />
            </div>
            <h2 id="trip-creation-title" className="text-xl font-bold text-gray-900">
              여행 계획을 만들고 있어요
            </h2>
            <p id="trip-creation-description" className="mt-2 text-sm leading-6 text-gray-500" role="status" aria-live="polite">
              서버에 요청을 보냈습니다. 생성이 끝나면 일정 화면으로 자동 이동합니다.
            </p>
          </section>
        </div>
      )}

      {isTripChoiceOpen && savedTrip?.travelData && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 px-4 py-6 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="trip-choice-title"
            className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl"
          >
            <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-100 text-2xl">✈️</div>
            <p className="text-sm font-semibold text-sky-600">저장된 여행</p>
            <h2 id="trip-choice-title" className="mt-1 text-2xl font-bold text-gray-900">
              여행을 이어서 할까요?
            </h2>
            <p className="mt-2 text-sm leading-6 text-gray-500">
              {savedTrip.travelData.destination || "여행지 미정"}
              {savedTrip.travelData.startDate ? ` · ${savedTrip.travelData.startDate}` : ""}
              <br />일정과 방문 체크를 이 브라우저에서 불러올 수 있어요.
            </p>
            <div className="mt-7 grid gap-3">
              <button
                type="button"
                onClick={handleResumeTrip}
                className="rounded-xl bg-sky-600 px-4 py-3.5 font-semibold text-white shadow-sm transition hover:bg-sky-700"
              >이어서 하기</button>
              <button
                type="button"
                onClick={handleStartNewTrip}
                className="rounded-xl border border-gray-200 px-4 py-3.5 font-semibold text-gray-700 transition hover:bg-gray-50"
              >새 여행 계획하기</button>
            </div>
            <p className="mt-4 text-center text-xs text-gray-400">
              저장 내용은 이 브라우저와 기기에 보관됩니다.
            </p>
          </section>
        </div>
      )}
    </div>
  )
}

export default App
