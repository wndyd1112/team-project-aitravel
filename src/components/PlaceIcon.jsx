const placeIconMarkup = {
  coffee: '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  food: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  history: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/><path d="M8 7h8M8 11h7"/>',
  culture: '<path d="M12 7c-2-3-7-3-9 0-2 3 0 7 4 8 3 1 5-2 5-5Z"/><path d="M12 7c2-3 7-3 9 0 2 3 0 7-4 8-3 1-5-2-5-5Z"/><path d="M8 10h.01M16 10h.01M10 18c1-1 3-1 4 0"/>',
  activity: '<path d="m13 2-3 8h7l-6 12 1-9H5l8-11Z"/>',
  nature: '<path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z"/><path d="M7 16v6"/><path d="M13 19v3"/><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5"/>',
  landmark: '<path d="M10 18v-7"/><path d="M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M3 22h18"/><path d="M6 18v-7"/>',
  pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
}

export const getPlaceIconKey = (place = {}) => {
  const text = `${place.style || ""} ${place.category || ""} ${place.name || ""}`.toLowerCase()
  if (/카페|커피|디저트|coffee|cafe/.test(text)) return "coffee"
  if (/맛집|음식|식당|레스토랑|식사|food|restaurant/.test(text)) return "food"
  if (/역사|history|historic/.test(text)) return "history"
  if (/문화|culture/.test(text)) return "culture"
  if (/액티비티|activity|activities/.test(text)) return "activity"
  if (/자연|공원|산책|해변|바다|섬|nature|park|beach/.test(text)) return "nature"
  if (/관광|박물관|전망|광장|attraction|landmark|museum|tourism/.test(text)) return "landmark"
  return "pin"
}

export const getPlaceIconMarkup = (key) => placeIconMarkup[key] || placeIconMarkup.pin

export default function PlaceIcon({ category, name, size = 18, className = "" }) {
  const iconKey = getPlaceIconKey({ category, name })

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: getPlaceIconMarkup(iconKey) }}
    />
  )
}
