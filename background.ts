type ConvertMessage = {
  type: "CONVERT_USD_TO_KRW"
  usd: number
}

type ConvertSuccessResponse = {
  ok: true
  usd: number
  krw: number
  rate: number
}

type ConvertErrorResponse = {
  ok: false
  error: string
}

type RateSource = {
  name: string
  url: string
  extractRate: (data: unknown) => number | null
}

const RATE_SOURCES: RateSource[] = [
  {
    name: "open-er-api",
    url: "https://open.er-api.com/v6/latest/USD",
    extractRate: (data) => {
      const candidate = data as { rates?: Record<string, number> }
      const rate = candidate?.rates?.KRW
      return typeof rate === "number" && Number.isFinite(rate) ? rate : null
    }
  },
  {
    name: "frankfurter",
    url: "https://api.frankfurter.app/latest?from=USD&to=KRW",
    extractRate: (data) => {
      const candidate = data as { rates?: Record<string, number> }
      const rate = candidate?.rates?.KRW
      return typeof rate === "number" && Number.isFinite(rate) ? rate : null
    }
  }
]

const CACHE_TTL_MS = 10 * 60 * 1000
const FETCH_TIMEOUT_MS = 7000
const PERSISTED_RATE_TTL_MS = 24 * 60 * 60 * 1000
const STORAGE_KEY = "usd_krw_cached_rate"

let cachedRate: number | null = null
let cacheExpiresAt = 0

const isConvertMessage = (value: unknown): value is ConvertMessage => {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as Partial<ConvertMessage>
  return (
    candidate.type === "CONVERT_USD_TO_KRW" &&
    typeof candidate.usd === "number" &&
    Number.isFinite(candidate.usd)
  )
}

const fetchJsonWithTimeout = async (url: string, timeoutMs: number): Promise<unknown> => {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(url, {
      signal: controller.signal
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }
    return response.json()
  } finally {
    clearTimeout(timeoutId)
  }
}

const fetchRateFromSource = async (source: RateSource): Promise<number> => {
  const data = await fetchJsonWithTimeout(source.url, FETCH_TIMEOUT_MS)
  const rate = source.extractRate(data)
  if (typeof rate !== "number" || !Number.isFinite(rate)) {
    throw new Error("Invalid KRW rate payload")
  }
  return rate
}

type PersistedRate = {
  rate: number
  updatedAt: number
}

const readPersistedRate = async (): Promise<number | null> => {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY)
    const payload = result?.[STORAGE_KEY] as PersistedRate | undefined
    if (!payload) return null
    if (
      typeof payload.rate !== "number" ||
      !Number.isFinite(payload.rate) ||
      typeof payload.updatedAt !== "number"
    ) {
      return null
    }

    if (Date.now() - payload.updatedAt > PERSISTED_RATE_TTL_MS) {
      return null
    }

    return payload.rate
  } catch (error) {
    console.warn("Failed to read persisted rate", error)
    return null
  }
}

const writePersistedRate = async (rate: number): Promise<void> => {
  try {
    const payload: PersistedRate = {
      rate,
      updatedAt: Date.now()
    }
    await chrome.storage.local.set({
      [STORAGE_KEY]: payload
    })
  } catch (error) {
    console.warn("Failed to persist rate", error)
  }
}

const toUserFacingError = (detail: string): string => {
  const normalized = detail.toLowerCase()

  if (
    normalized.includes("failed to fetch") ||
    normalized.includes("networkerror") ||
    normalized.includes("aborterror")
  ) {
    return "환율 API 네트워크 접근에 실패했습니다. 확장 설정에서 사이트 액세스를 모든 사이트로 바꾼 뒤 다시 시도해주세요."
  }

  if (normalized.includes("http 4")) {
    return "환율 API 요청이 거부되었습니다. 잠시 후 다시 시도해주세요."
  }

  if (normalized.includes("http 5")) {
    return "환율 API 서버 오류입니다. 잠시 후 다시 시도해주세요."
  }

  return "환율 정보를 불러오지 못했습니다. 잠시 후 다시 시도해주세요."
}

const fetchUsdToKrwRate = async (): Promise<number> => {
  const now = Date.now()
  if (cachedRate !== null && now < cacheExpiresAt) {
    return cachedRate
  }

  const persistedRate = await readPersistedRate()
  if (persistedRate !== null) {
    cachedRate = persistedRate
    cacheExpiresAt = now + CACHE_TTL_MS
  }

  const errors: string[] = []

  for (const source of RATE_SOURCES) {
    try {
      const rate = await fetchRateFromSource(source)
      cachedRate = rate
      cacheExpiresAt = now + CACHE_TTL_MS
      await writePersistedRate(rate)
      return rate
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${source.name}: ${message}`)
    }
  }

  if (persistedRate !== null) {
    return persistedRate
  }

  if (cachedRate !== null) {
    return cachedRate
  }

  throw new Error(errors.join(" | "))
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isConvertMessage(message)) {
    return false
  }

  void (async () => {
    try {
      const rate = await fetchUsdToKrwRate()
      const payload: ConvertSuccessResponse = {
        ok: true,
        usd: message.usd,
        krw: message.usd * rate,
        rate
      }
      sendResponse(payload)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      console.error("USD->KRW conversion failed", detail)
      const payload: ConvertErrorResponse = {
        ok: false,
        error: toUserFacingError(detail)
      }
      sendResponse(payload)
    }
  })()

  return true
})
