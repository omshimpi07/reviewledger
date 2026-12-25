import type { ProjectRecord } from '../database/projects.js'

export interface CoverageAudit {
  status: 'empty' | 'issues' | 'complete'
  recommendationCount: number
  findingCount: number
  missingOccurrenceIds: string[]
  unknownMembershipIds: string[]
  duplicateOccurrenceIds: string[]
  repeatedMembershipIds: string[]
  emptyFindingIds: string[]
}

export interface DifferenceFlags {
  polarity: boolean
  scope: boolean
  identifier: boolean
  version: boolean
  numeric: boolean
}

export interface SuggestedPair {
  leftFindingId: string
  rightFindingId: string
  leftFindingNumber: string
  rightFindingNumber: string
  score: number
  sharedTokenCount: number
  sharedTerms: string[]
  leftDistinctTerms: string[]
  rightDistinctTerms: string[]
  differences: DifferenceFlags
}

export interface PairSuggestionResult {
  attentionIds: string[]
  total: number
  suggestions: SuggestedPair[]
  method: {
    name: 'informative-token-jaccard'
    formula: string
    sharedTokenCountBaseline: string
    thresholds: { review: number; strongCandidate: number; calibrated: false }
    advisoryOnly: true
  }
  complexity: {
    recommendations: number
    findings: number
    maximumPairsAtFiveHundredFindings: number
    candidateGeneration: string
    pairScoring: string
    memory: string
  }
}

const stopWords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'into',
  'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'with'
])
const polarityTerms = new Set([
  'no', 'not', 'never', 'without', 'avoid', 'prevent', 'disable', 'deny', 'reject'
])
const scopeTerms = new Set([
  'all', 'any', 'each', 'only', 'some', 'every', 'except', 'unless', 'must', 'may'
])
const tokenPattern = /[\p{L}\p{N}\p{M}]+(?:[._:/-][\p{L}\p{N}\p{M}]+)*/gu

interface FindingText {
  id: string
  number: string
  text: string
}

function findingTexts(project: ProjectRecord): FindingText[] {
  const recommendationById = new Map(
    project.recommendations.map((recommendation) => [recommendation.id, recommendation])
  )
  const reviewById = new Map(project.reviews.map((review) => [review.id, review]))

  return project.findings.map((finding) => {
    const text = finding.recommendationIds.flatMap((id) => {
      const recommendation = recommendationById.get(id)
      const review = recommendation && reviewById.get(recommendation.reviewId)
      if (!recommendation || !review) return []
      return [review.originalText.slice(recommendation.originalStart, recommendation.originalEnd)]
    }).join(' ')
    return { id: finding.id, number: finding.number, text }
  })
}

function informativeTokens(text: string): Set<string> {
  const matches = text.normalize('NFC').toLocaleLowerCase('en-US').match(tokenPattern) ?? []
  return new Set(matches.filter((token) => !stopWords.has(token) && (token.length > 1 || /^\d$/.test(token))))
}

function flaggedTokens(tokens: Set<string>, terms: Set<string>): Set<string> {
  return new Set([...tokens].filter((token) => terms.has(token)))
}

function regexTokens(text: string, expression: RegExp): Set<string> {
  return new Set([...text.matchAll(expression)].map(([match]) => match.toLocaleLowerCase('en-US')))
}

function differenceFlags(leftText: string, rightText: string): DifferenceFlags {
  const leftTokens = informativeTokens(leftText)
  const rightTokens = informativeTokens(rightText)
  const differs = (terms: Set<string>) => {
    const left = flaggedTokens(leftTokens, terms)
    const right = flaggedTokens(rightTokens, terms)
    return left.size !== right.size || [...left].some((term) => !right.has(term))
  }
  const leftIdentifiers = regexTokens(leftText, /\b(?:[a-z][a-z0-9_]*_[a-z0-9_]+|[a-z]+-\d+)\b/gi)
  const rightIdentifiers = regexTokens(rightText, /\b(?:[a-z][a-z0-9_]*_[a-z0-9_]+|[a-z]+-\d+)\b/gi)
  const leftVersions = regexTokens(leftText, /\b(?:(?:version\s+|v)?\d+(?:\.\d+)+|version\s+\d+|v\d+)\b/gi)
  const rightVersions = regexTokens(rightText, /\b(?:(?:version\s+|v)?\d+(?:\.\d+)+|version\s+\d+|v\d+)\b/gi)
  const leftNumbers = regexTokens(leftText, /\b(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi)
  const rightNumbers = regexTokens(rightText, /\b(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi)
  const setsDiffer = (left: Set<string>, right: Set<string>) =>
    left.size !== right.size || [...left].some((term) => !right.has(term))
  return {
    polarity: differs(polarityTerms),
    scope: differs(scopeTerms),
    identifier: setsDiffer(leftIdentifiers, rightIdentifiers),
    version: setsDiffer(leftVersions, rightVersions),
    numeric: setsDiffer(leftNumbers, rightNumbers)
  }
}

export function auditCoverage(project: ProjectRecord): CoverageAudit {
  const recommendationIds = project.recommendations.map(({ id }) => id)
  const occurrenceCounts = new Map<string, number>()
  for (const id of recommendationIds) occurrenceCounts.set(id, (occurrenceCounts.get(id) ?? 0) + 1)

  const knownIds = new Set(recommendationIds)
  const membershipCounts = new Map<string, number>()
  const unknownMembershipIds = new Set<string>()
  const emptyFindingIds: string[] = []

  for (const finding of project.findings) {
    if (finding.recommendationIds.length === 0) emptyFindingIds.push(finding.id)
    for (const id of finding.recommendationIds) {
      membershipCounts.set(id, (membershipCounts.get(id) ?? 0) + 1)
      if (!knownIds.has(id)) unknownMembershipIds.add(id)
    }
  }

  const missingOccurrenceIds = recommendationIds.filter((id) => !membershipCounts.has(id))
  const repeatedMembershipIds = [...membershipCounts]
    .filter(([, count]) => count > 1)
    .map(([id]) => id)
  const duplicateOccurrenceIds = [...occurrenceCounts]
    .filter(([, count]) => count > 1)
    .map(([id]) => id)
  const status = recommendationIds.length === 0 || project.findings.length === 0
    ? 'empty'
    : missingOccurrenceIds.length > 0 ||
      unknownMembershipIds.size > 0 ||
      duplicateOccurrenceIds.length > 0 ||
      repeatedMembershipIds.length > 0 ||
      emptyFindingIds.length > 0
      ? 'issues'
      : 'complete'

  return {
    status,
    recommendationCount: recommendationIds.length,
    findingCount: project.findings.length,
    missingOccurrenceIds,
    unknownMembershipIds: [...unknownMembershipIds],
    duplicateOccurrenceIds,
    repeatedMembershipIds,
    emptyFindingIds
  }
}

export function suggestPairs(project: ProjectRecord, limit = 50): PairSuggestionResult {
  const texts = findingTexts(project)
  const byFindingId = new Map(texts.map((finding) => [finding.id, finding]))
  const tokenSets = new Map(texts.map((finding) => [finding.id, informativeTokens(finding.text)]))
  // Score each unordered pair once. Materialize term arrays only for the top results.
  const ignored = new Set((project.activity ?? [])
    .filter(event=>event.type==='pair.dismissed').map(event=>event.entityId))
  const linked = new Set((project.relationships ?? []).map(link=>link.findingIds.join(':')))
  const ranked: {leftId:string;rightId:string;score:number}[] = []
  const ids = [...byFindingId.keys()].sort()
  for (const [i,leftId] of ids.entries()) {
    const a = tokenSets.get(leftId)!
    if (!a.size) continue
    for (let j=i+1;j<ids.length;j++) {
      const rightId = ids[j]!
      const key = leftId+':'+rightId
      if(ignored.has(key) || linked.has(key)) continue
      const b = tokenSets.get(rightId)!
      const [small,large] = a.size < b.size ? [a,b] : [b,a]
      if (small.size < large.size * 0.45) continue
      let shared = 0
      for (const term of small) if (large.has(term)) shared++
      const score = shared / (a.size + b.size - shared)
      if (score >= 0.45) ranked.push({leftId,rightId,score})
    }
  }
  ranked.sort((a,b)=>b.score-a.score)
  const attentionIds = [...new Set(ranked.flatMap(pair=>[pair.leftId,pair.rightId]))]
  const suggestions: SuggestedPair[] = []
  for (const {leftId,rightId,score} of ranked.slice(0,limit)) {
    const left = byFindingId.get(leftId)!
    const right = byFindingId.get(rightId)!
    const leftTokens = tokenSets.get(leftId)!
    const rightTokens = tokenSets.get(rightId)!
    const sharedTerms = [...leftTokens].filter((token) => rightTokens.has(token)).sort()
    if (sharedTerms.length === 0) continue
    const leftDistinctTerms = [...leftTokens].filter((token) => !rightTokens.has(token)).sort()
    const rightDistinctTerms = [...rightTokens].filter((token) => !leftTokens.has(token)).sort()



    suggestions.push({
      leftFindingId: left.id,
      rightFindingId: right.id,
      leftFindingNumber: left.number,
      rightFindingNumber: right.number,
      score,
      sharedTokenCount: sharedTerms.length,
      sharedTerms,
      leftDistinctTerms,
      rightDistinctTerms,
      differences: differenceFlags(left.text, right.text)
    })
  }
  suggestions.sort((left, right) =>
    right.score - left.score ||
    left.leftFindingId.localeCompare(right.leftFindingId) ||
    left.rightFindingId.localeCompare(right.rightFindingId)
  )

  const recommendationCount = project.recommendations.length
  const findingCount = project.findings.length
  return {
    attentionIds,
    total:ranked.length,
    suggestions,
    method: {
      name: 'informative-token-jaccard',
      formula: '|A ∩ B| / |A ∪ B|',
      sharedTokenCountBaseline: 'Raw shared-token count is simpler but biased toward longer texts; it is shown as context, not a match score.',
      thresholds: { review: 0.45, strongCandidate: 0.70, calibrated: false },
      advisoryOnly: true
    },
    complexity: {
      recommendations: recommendationCount,
      findings: findingCount,
      maximumPairsAtFiveHundredFindings: 500 * 499 / 2,
      candidateGeneration: 'Pair enumeration is O(F²) with a token-count bound; at most F(F - 1)/2 candidate pairs are possible.',
      pairScoring: 'O(F × T + P log P) including ranking; in the 500-recommendation, 500-group worst case this is at most 124,750 comparisons, each proportional to the participating token-set sizes.',
      memory: 'O(T + P) plus returned explanations, where T counts tokens and P counts qualifying pairs.'
    }
  }
}
