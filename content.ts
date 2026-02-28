import type { PlasmoCSConfig } from "plasmo"

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  run_at: "document_idle",
  all_frames: true,
  match_about_blank: true,
  match_origin_as_fallback: true
}

type ParseResult = {
  usdAmount: number
  sourceText: string
}

type ConvertResponse =
  | {
      ok: true
      usd: number
      krw: number
      rate: number
    }
  | {
      ok: false
      error: string
    }

let tooltipEl: HTMLDivElement | null = null
let lastRequestId = 0

type SelectedTextContext = {
  text: string
  rect: DOMRect
}

const formatPlainNumber = (value: number, maxFractionDigits = 2): string => {
  if (!Number.isFinite(value)) return "0"
  if (Number.isInteger(value)) return String(value)
  return value.toFixed(maxFractionDigits).replace(/\.?0+$/, "")
}

const formatUsdReadable = (usdAmount: number): string => {
  const manDollar = usdAmount / 10000

  if (manDollar < 1) {
    return `${formatPlainNumber(usdAmount, 0)}달러`
  }

  if (manDollar < 10000) {
    return `${formatPlainNumber(manDollar)}만달러`
  }

  const roundedManDollar = Math.round(manDollar)
  const eok = Math.floor(roundedManDollar / 10000)
  const man = roundedManDollar % 10000

  if (man === 0) {
    return `${eok}억달러`
  }

  return `${eok}억${man}만달러`
}

const formatKrwReadable = (krwAmount: number): string => {
  if (krwAmount < 10000) {
    return `${Math.round(krwAmount)}원`
  }

  const totalManWon = Math.round(krwAmount / 10000)
  const eok = Math.floor(totalManWon / 10000)
  const man = totalManWon % 10000

  if (eok === 0) {
    return `${totalManWon}만원`
  }

  if (man === 0) {
    return `${eok}억원`
  }

  return `${eok}억${man}만원`
}

const parseNumber = (value: string): number => {
  return Number(value.replace(/,/g, ""))
}

const MULTIPLIER_BY_SUFFIX: Record<string, number> = {
  k: 1_000,
  thousand: 1_000,
  m: 1_000_000,
  million: 1_000_000,
  b: 1_000_000_000,
  billion: 1_000_000_000
}

const parseScaledUsd = (
  amountText: string,
  suffixText: string
): ParseResult | null => {
  const amount = parseNumber(amountText)
  const multiplier = MULTIPLIER_BY_SUFFIX[suffixText.toLowerCase()]
  if (!Number.isFinite(amount) || typeof multiplier !== "number") {
    return null
  }
  return {
    usdAmount: amount * multiplier,
    sourceText: `${amountText}${suffixText}`
  }
}

const parseKoreanDollarUnit = (text: string): ParseResult | null => {
  const match = text.match(
    /(\d[\d,]*(?:\.\d+)?)\s*(만|억)\s*달러(?=\b|[^0-9A-Za-z가-힣]|$)/i
  )
  if (!match) return null

  const base = parseNumber(match[1])
  const unit = match[2]
  const multiplier = unit === "억" ? 100000000 : 10000
  if (!Number.isFinite(base)) return null

  return {
    usdAmount: base * multiplier,
    sourceText: match[0]
  }
}

const parseUsdLikeAmount = (rawText: string): ParseResult | null => {
  const text = rawText.replace(/\u00a0/g, " ").trim()
  if (!text) return null

  const koreanMatch = parseKoreanDollarUnit(text)
  if (koreanMatch) return koreanMatch

  const prefixedScaledMatch = text.match(
    /(?:\bUSD\b|\$)\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|m|million|b|billion)\b/i
  )
  if (prefixedScaledMatch) {
    const parsed = parseScaledUsd(prefixedScaledMatch[1], prefixedScaledMatch[2])
    if (parsed) {
      return {
        ...parsed,
        sourceText: prefixedScaledMatch[0]
      }
    }
  }

  const scaledDollarWordMatch = text.match(
    /(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|m|million|b|billion)\s*(?:dollars?|usd)\b/i
  )
  if (scaledDollarWordMatch) {
    const parsed = parseScaledUsd(scaledDollarWordMatch[1], scaledDollarWordMatch[2])
    if (parsed) {
      return {
        ...parsed,
        sourceText: scaledDollarWordMatch[0]
      }
    }
  }

  const bareScaledMatch = text.match(
    /(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|m|million|b|billion)\b/i
  )
  if (bareScaledMatch) {
    const parsed = parseScaledUsd(bareScaledMatch[1], bareScaledMatch[2])
    if (parsed) {
      return {
        ...parsed,
        sourceText: bareScaledMatch[0]
      }
    }
  }

  return null
}

const getSelectionRect = (selection: Selection): DOMRect | null => {
  if (!selection.rangeCount) return null
  const range = selection.getRangeAt(0)
  const rect = range.getBoundingClientRect()

  if (rect.width || rect.height) return rect

  const rects = range.getClientRects()
  return rects.length ? rects[0] : null
}

const getInputSelectionContext = (): SelectedTextContext | null => {
  const active = document.activeElement

  if (active instanceof HTMLInputElement) {
    const isTextLikeType = /^(text|search|url|tel|password|email|number)$/i.test(
      active.type || "text"
    )
    if (!isTextLikeType) return null

    const { selectionStart, selectionEnd, value } = active
    if (
      selectionStart === null ||
      selectionEnd === null ||
      selectionEnd <= selectionStart
    ) {
      return null
    }

    const selected = value.slice(selectionStart, selectionEnd).trim()
    if (!selected) return null

    return {
      text: selected,
      rect: active.getBoundingClientRect()
    }
  }

  if (active instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd, value } = active
    if (
      selectionStart === null ||
      selectionEnd === null ||
      selectionEnd <= selectionStart
    ) {
      return null
    }

    const selected = value.slice(selectionStart, selectionEnd).trim()
    if (!selected) return null

    return {
      text: selected,
      rect: active.getBoundingClientRect()
    }
  }

  return null
}

const getSelectedTextContext = (): SelectedTextContext | null => {
  const selection = window.getSelection()
  if (selection && !selection.isCollapsed) {
    const selectedText = selection.toString().trim()
    const rect = getSelectionRect(selection)
    if (selectedText && rect) {
      return {
        text: selectedText,
        rect
      }
    }
  }

  return getInputSelectionContext()
}

const ensureTooltip = (): HTMLDivElement => {
  if (tooltipEl) return tooltipEl

  const el = document.createElement("div")
  el.setAttribute("id", "__usd_krw_selection_tooltip")
  el.style.position = "fixed"
  el.style.zIndex = "2147483647"
  el.style.padding = "8px 10px"
  el.style.borderRadius = "8px"
  el.style.background = "rgba(17, 24, 39, 0.95)"
  el.style.color = "#f9fafb"
  el.style.fontSize = "13px"
  el.style.lineHeight = "1.3"
  el.style.fontFamily =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans KR', sans-serif"
  el.style.whiteSpace = "pre-line"
  el.style.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.25)"
  el.style.pointerEvents = "none"
  el.style.maxWidth = "min(320px, calc(100vw - 16px))"
  el.style.display = "none"
  document.documentElement.appendChild(el)

  tooltipEl = el
  return el
}

const hideTooltip = (): void => {
  if (!tooltipEl) return
  tooltipEl.style.display = "none"
}

const showTooltip = (text: string, x: number, y: number): void => {
  const el = ensureTooltip()
  el.textContent = text
  el.style.display = "block"

  const minX = 8
  const maxX = window.innerWidth - 8
  const minY = 8
  const maxY = window.innerHeight - 8

  const clampedX = Math.max(minX, Math.min(x, maxX))
  const clampedY = Math.max(minY, Math.min(y, maxY))

  el.style.left = `${clampedX}px`
  el.style.top = `${clampedY}px`
  el.style.transform = "translate(-50%, 0)"
}

const convertUsdToKrw = async (usdAmount: number): Promise<ConvertResponse> => {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        type: "CONVERT_USD_TO_KRW",
        usd: usdAmount
      },
      (response: ConvertResponse) => {
        const runtimeError = chrome.runtime.lastError
        if (runtimeError) {
          reject(new Error(runtimeError.message))
          return
        }
        resolve(response)
      }
    )
  })
}

const handleSelection = async (): Promise<void> => {
  const context = getSelectedTextContext()
  if (!context) {
    hideTooltip()
    return
  }

  const parsed = parseUsdLikeAmount(context.text)
  if (!parsed) {
    hideTooltip()
    return
  }

  const requestId = ++lastRequestId

  try {
    const converted = await convertUsdToKrw(parsed.usdAmount)
    if (requestId !== lastRequestId) return

    const tooltipX = context.rect.left + context.rect.width / 2
    const tooltipY = context.rect.bottom + 10

    if (!converted.ok) {
      showTooltip(converted.error, tooltipX, tooltipY)
      return
    }

    const message = `${formatUsdReadable(converted.usd)}=${formatKrwReadable(converted.krw)}\n1달러=${Math.round(converted.rate)}원`
    showTooltip(message, tooltipX, tooltipY)
  } catch {
    if (requestId !== lastRequestId) return
    const tooltipX = context.rect.left + context.rect.width / 2
    const tooltipY = context.rect.bottom + 10
    showTooltip("환율 조회 중 오류가 발생했습니다.", tooltipX, tooltipY)
  }
}

document.addEventListener("mouseup", () => {
  void handleSelection()
})

document.addEventListener("keyup", (event) => {
  if (
    event.key.startsWith("Arrow") ||
    event.key === "Shift" ||
    event.key === "Control"
  ) {
    void handleSelection()
  }
})

document.addEventListener("mousedown", () => {
  if (!window.getSelection()?.toString().trim()) {
    hideTooltip()
  }
})
