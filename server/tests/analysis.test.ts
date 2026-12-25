import { ObjectId } from 'mongodb'
import { describe, expect, test } from 'vitest'
import type { ProjectRecord } from '../src/database/projects.js'
import { auditCoverage, suggestPairs } from '../src/domain/analysis.js'

interface FixtureOccurrence {
  id: string
  text: string
}

function makeProject(
  occurrences: FixtureOccurrence[],
  memberships: Array<{ id: string; recommendationIds: string[] }> = occurrences.map((occurrence) => ({
    id: `finding-${occurrence.id}`,
    recommendationIds: [occurrence.id]
  }))
): ProjectRecord {
  const reviews = occurrences.map((occurrence, index) => ({
    id: `review-${index}`,
    importId: `fictional-import-${index}`,
    requestDigest: `fictional-digest-${index}`,
    reviewerName: 'Fictional Reviewer',
    reviewerType: 'human' as const,
    originalText: occurrence.text,
    documentVersion: 1,
    importedAt: new Date('2026-01-01T00:00:00.000Z')
  }))
  const recommendations = occurrences.map((occurrence, index) => ({
    id: occurrence.id,
    reviewId: `review-${index}`,
    originalStart: 0,
    originalEnd: occurrence.text.length,
    displayText: occurrence.text,
    wasEdited: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z')
  }))
  const findings = memberships.map((membership, index) => ({
    id: membership.id,
    number: `RL-${String(index + 1).padStart(3, '0')}`,
    title: `Fictional finding ${index + 1}`,
    recommendationIds: [...membership.recommendationIds],
    membershipRevision: 1,
    decision: {
      status: 'Open',
      rationale: '',
      reviewedMembershipRevision: 0,
      updatedAt: new Date('2026-01-01T00:00:00.000Z')
    },
    implementation: null
  }))
  return {
    _id: new ObjectId('000000000000000000000001'),
    workspaceId: 'fictional-workspace',
    schemaVersion: 1,
    revision: 1,
    nextFindingNumber: findings.length + 1,
    projectSlot: 1,
    name: 'Fictional analysis project',
    description: '',
    document: null,
    reviews,
    recommendations,
    findings,
    relationships: [],
    activity: [],
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: new Date('2026-01-08T00:00:00.000Z')
  }
}

describe('auditCoverage', () => {
  test('reports complete only when nonempty occurrences each have one membership', () => {
    expect(auditCoverage(makeProject([
      { id: 'occurrence-a', text: 'Fictional recommendation A' },
      { id: 'occurrence-b', text: 'Fictional recommendation B' }
    ]))).toMatchObject({
      status: 'complete',
      recommendationCount: 2,
      findingCount: 2,
      missingOccurrenceIds: [],
      unknownMembershipIds: [],
      duplicateOccurrenceIds: [],
      repeatedMembershipIds: [],
      emptyFindingIds: []
    })
  })

  test('does not report success for empty projects or projects without findings', () => {
    expect(auditCoverage(makeProject([])).status).toBe('empty')
    expect(auditCoverage(makeProject(
      [{ id: 'occurrence-a', text: 'Fictional recommendation' }],
      []
    ))).toMatchObject({ status: 'empty', missingOccurrenceIds: ['occurrence-a'] })
  })

  test('reports missing, unknown, repeated, duplicate occurrences and empty groups', () => {
    const project = makeProject(
      [
        { id: 'occurrence-a', text: 'Fictional recommendation A' },
        { id: 'occurrence-a', text: 'Fictional duplicate occurrence record' },
        { id: 'occurrence-b', text: 'Fictional recommendation B' },
        { id: 'occurrence-c', text: 'Fictional unassigned recommendation' }
      ],
      [
        { id: 'finding-a', recommendationIds: ['occurrence-a', 'occurrence-a', 'ghost-occurrence'] },
        { id: 'finding-empty', recommendationIds: [] }
      ]
    )
    expect(auditCoverage(project)).toMatchObject({
      status: 'issues',
      missingOccurrenceIds: ['occurrence-b', 'occurrence-c'],
      unknownMembershipIds: ['ghost-occurrence'],
      duplicateOccurrenceIds: ['occurrence-a'],
      repeatedMembershipIds: ['occurrence-a'],
      emptyFindingIds: ['finding-empty']
    })
  })
})

describe('suggestPairs', () => {
  test('shows informative shared and distinct terms with Jaccard and advisory thresholds', () => {
    const result = suggestPairs(makeProject([
      { id: 'occurrence-a', text: 'Service preserve stable records.' },
      { id: 'occurrence-b', text: 'Service preserve stable identifiers.' }
    ]))
    expect(result.suggestions).toHaveLength(1)
    expect(result.suggestions[0]).toMatchObject({
      sharedTerms: ['preserve', 'service', 'stable'],
      leftDistinctTerms: ['records'],
      rightDistinctTerms: ['identifiers'],
      sharedTokenCount: 3,
      score: 3 / 5
    })
    expect(result.method).toMatchObject({
      name: 'informative-token-jaccard',
      formula: '|A ∩ B| / |A ∪ B|',
      thresholds: { review: 0.45, strongCandidate: 0.7, calibrated: false },
      advisoryOnly: true
    })
    expect(result.method.sharedTokenCountBaseline).toContain('longer texts')
  })

  test('flags lexical polarity, scope, identifier, version and numeric differences', () => {
    const result = suggestPairs(makeProject([
      { id: 'occurrence-a', text: 'Do not update user_id for version 2.1 using limit 5; preserve stable records.' },
      { id: 'occurrence-b', text: 'Update account_id for version 3.0 using limit 10; preserve stable records.' }
    ]))
    expect(result.suggestions).toHaveLength(1)
    expect(result.suggestions[0]?.differences).toEqual({
      polarity: true,
      scope: false,
      identifier: true,
      version: true,
      numeric: true
    })
  })

  test('flags scope changes and keeps pairs with empty informative sets unmatched', () => {
    const project = makeProject([
      { id: 'occurrence-a', text: 'Only use the record.' },
      { id: 'occurrence-b', text: 'Use each record.' },
      { id: 'occurrence-c', text: 'the and is a' },
      { id: 'occurrence-d', text: 'a the and is' }
    ])
    const result = suggestPairs(project)
    const scopePair = result.suggestions.find(({ leftFindingId, rightFindingId }) =>
      new Set([leftFindingId, rightFindingId]).has('finding-occurrence-a') &&
      new Set([leftFindingId, rightFindingId]).has('finding-occurrence-b'))
    expect(scopePair?.differences.scope).toBe(true)
    expect(result.suggestions).toHaveLength(1)
    expect(result.suggestions.every(({ sharedTerms }) => sharedTerms.length > 0)).toBe(true)
  })

  test('emits each unordered pair once and does not mutate saved project records', () => {
    const project = makeProject([
      { id: 'occurrence-a', text: 'Fictional routing validates request fields.' },
      { id: 'occurrence-b', text: 'Fictional routing validates response fields.' },
      { id: 'occurrence-c', text: 'Fictional routing validates response headers.' }
    ])
    const before = JSON.stringify(project)
    const result = suggestPairs(project)
    const keys = result.suggestions.map(({ leftFindingId, rightFindingId }) =>
      [leftFindingId, rightFindingId].sort().join(':'))
    expect(new Set(keys).size).toBe(keys.length)
    expect(JSON.stringify(project)).toBe(before)
    expect(result.complexity).toMatchObject({
      recommendations: 3,
      findings: 3,
      maximumPairsAtFiveHundredFindings: 124750
    })
    expect(result.complexity.candidateGeneration).toContain('O(F²)')
  })

  test('returns no suggestions for empty projects', () => {
    const result = suggestPairs(makeProject([]))
    expect(result.suggestions).toEqual([])
    expect(result.complexity.maximumPairsAtFiveHundredFindings).toBe(124750)
  })
})

test('limits explanations while retaining the total and all affected findings',()=>{
  const p=makeProject(Array.from({length:15},(_,i)=>({id:String(i),text:'Validate request header version 1.'+i})))
  const result=suggestPairs(p)
  expect(result.total).toBe(105)
  expect(result.suggestions).toHaveLength(50)
  expect(result.attentionIds).toHaveLength(15)
  expect(result.suggestions[0]?.differences.version).toBe(true)
})

test('recognizes spelled quantities and hyphenated issue identifiers',()=>{
  const p=makeProject([{id:'a',text:'Repeat account event delivery three times TASK-45'},
    {id:'b',text:'Repeat account event delivery five times TASK-46'}])
  expect(suggestPairs(p).suggestions[0]?.differences).toMatchObject({identifier:true,numeric:true})
})
