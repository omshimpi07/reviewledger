import { Router, type ErrorRequestHandler } from 'express'
import { MongoError, type Db } from 'mongodb'
import { z } from 'zod'
import {
  getReviewSource,
  getProject,
  importReview,
  ReviewImportError
} from '../database/projects.js'
import { parseReviewText } from '../reviews/parser.js'

const previewInput = z.strictObject({
  reviewerName: z.string().trim().min(1).max(100),
  reviewerType: z.enum(['human', 'ai', 'other']),
  originalText: z.string().min(1).max(25_000)
})

const importInput = z.strictObject({
  expectedRevision: z.number().int().positive(),
  importId: z.string().min(1).max(128),
  reviewerName: z.string().trim().min(1).max(100),
  reviewerType: z.enum(['human', 'ai', 'other']),
  originalText: z.string().min(1).max(25_000),
  recommendations: z.array(z.strictObject({
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    displayText: z.string().max(25_000).refine((text) => text.trim().length > 0)
  })).max(100)
})

const projectIdInput = z.string().regex(/^[a-f\d]{24}$/i)
const reviewIdInput = z.string().uuid()

export function reviewRoutes(db: Db) {
  const router = Router()

  router.post('/:id/reviews/preview', async (req, res) => {
    const projectId = projectIdInput.parse(req.params.id)
    const input = previewInput.parse(req.body)
    await getProject(db, req.session.workspaceId!, projectId)
    const spans = parseReviewText(input.originalText)
    res.json({
      data: {
        spans: spans.map(({ start, end, text }) => ({ start, end, text }))
      }
    })
  })

  router.post('/:id/reviews', async (req, res) => {
    const projectId = projectIdInput.parse(req.params.id)
    const input = importInput.parse(req.body)
    const result = await importReview(db, req.session.workspaceId!, projectId, input)
    res.status(result.replayed ? 200 : 201).json({
      data: {
        reviewId: result.reviewId,
        revision: result.revision,
        recommendations: result.recommendations
      }
    })
  })

  router.get('/:id/reviews/:reviewId', async (req, res) => {
    const projectId = projectIdInput.parse(req.params.id)
    const reviewId = reviewIdInput.parse(req.params.reviewId)
    const source = await getReviewSource(db, req.session.workspaceId!, projectId, reviewId)
    const { review } = source
    res.json({
      data: {
        review: {
          id: review.id,
          reviewerName: review.reviewerName,
          reviewerType: review.reviewerType,
          ...(review.title === undefined ? {} : { title: review.title }),
          originalText: review.originalText,
          ...(review.documentVersion === undefined ? {} : { documentVersion: review.documentVersion }),
          ...(review.reviewedAt === undefined ? {} : { reviewedAt: review.reviewedAt }),
          importedAt: review.importedAt
        },
        recommendations: source.recommendations
      }
    })
  })

  return router
}

export const reviewErrors: ErrorRequestHandler = (err, _, res, next) => {
  if (err instanceof ReviewImportError) {
    const [status, message] = ({
      INVALID_SPANS: [422, 'Recommendation spans must be ordered, non-overlapping source ranges.'],
      IMPORT_REUSED: [409, 'This import identifier was already used for different content.'],
      STALE_REVISION: [409, 'This project changed. Reload before retrying.'],
      NOT_FOUND: [404, 'Project unavailable.'],
      REVIEW_NOT_FOUND: [404, 'Review unavailable.'],
      IMPORT_LIMIT: [422, 'Review import limit reached.'],
      DOCUMENT_TOO_LARGE: [413, 'Project size limit exceeded.']
    } as const)[err.code]
    res.status(status).json({ error: { code: err.code, message } })
  } else if (err instanceof MongoError) {
    res.status(503).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } })
  } else {
    next(err)
  }
}
