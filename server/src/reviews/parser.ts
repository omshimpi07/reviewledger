export interface ReviewSpan {
  start: number
  end: number
  text: string
}

interface SourceLine {
  start: number
  end: number
  next: number
  text: string
}

const listMarker = /^\s*(?:[-*+•]\s+|\d+[.)]\s+)/

function sourceLines(rawText: string): SourceLine[] {
  const lines: SourceLine[] = []
  let start = 0

  while (start < rawText.length) {
    let end = start
    while (end < rawText.length && rawText[end] !== '\r' && rawText[end] !== '\n') end += 1
    let next = end
    if (rawText[next] === '\r' && rawText[next + 1] === '\n') next += 2
    else if (next < rawText.length) next += 1
    lines.push({ start, end, next, text: rawText.slice(start, end) })
    start = next
  }
  if (rawText.length === 0 || rawText.endsWith('\n') || rawText.endsWith('\r')) {
    lines.push({ start: rawText.length, end: rawText.length, next: rawText.length, text: '' })
  }
  return lines
}

function trimSpan(rawText: string, start: number, end: number): ReviewSpan | undefined {
  while (start < end && /\s/u.test(rawText[start] ?? '')) start += 1
  while (end > start && /\s/u.test(rawText[end - 1] ?? '')) end -= 1
  if (start === end) return undefined
  return { start, end, text: rawText.slice(start, end) }
}

export function parseReviewText(rawText: string): ReviewSpan[] {
  const lines = sourceLines(rawText)
  const spans: ReviewSpan[] = []
  let blockStart: number | undefined
  let blockEnd = 0

  const flush = () => {
    if (blockStart !== undefined) {
      const span = trimSpan(rawText, blockStart, blockEnd)
      if (span) spans.push(span)
    }
    blockStart = undefined
    blockEnd = 0
  }

  for (const line of lines) {
    if (line.text.trim() === '') {
      flush()
      continue
    }

    const marker = listMarker.exec(line.text)
    if (marker) {
      flush()
      blockStart = line.start + marker[0].length
      blockEnd = line.end
      continue
    }

    if (blockStart === undefined) {
      blockStart = line.start
      blockEnd = line.end
    } else {
      blockEnd = line.end
    }
  }
  flush()
  return spans
}

export function exactGroupingKey(displayText: string): string {
  return displayText
    .replace(listMarker, '')
    .normalize('NFC')
    .trim()
}
