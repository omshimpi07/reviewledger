export const sample = {
  "name": "Payment Gateway Architecture",
  "description": "Fictional imported reviews. No live inference.",
  "reviews": [
    {
      "reviewerName": "Backend Engineer",
      "reviewerType": "human",
      "originalText": "1. Add rate limiting to public API routes.\n2. Implement payment idempotency keys.\n3. Introduce Redis caching.\n4. Set the request timeout to 10 seconds."
    },
    {
      "reviewerName": "Security Reviewer",
      "reviewerType": "human",
      "originalText": "1. Add rate limiting to public API routes.\n2. Validate webhook signatures.\n3. Avoid storing sensitive payment information in logs.\n4. Disable automatic payment retries."
    },
    {
      "reviewerName": "Performance Reviewer",
      "reviewerType": "human",
      "originalText": "1. Avoid Redis until database latency is measured.\n2. Set the request timeout to 60 seconds.\n3. Add indexes for transaction lookups.\n4. Enable automatic payment retries."
    },
    {
      "reviewerName": "AI Assistant",
      "reviewerType": "ai",
      "originalText": "1. Implement payment idempotency keys.\n2. Validate incoming API requests.\n3. Add request limits to public endpoints.\n4. Document payment failure handling."
    }
  ]
} as const
