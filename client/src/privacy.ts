// Best-effort local warning. Never transmit a match or log the input.
export function sensitive(...fields:string[]){
  return fields.some(value=>/(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|mongodb(?:\+srv)?:\/\/[^/\s]+@|(?:password|api[_-]?key|session_secret)\s*[:=]\s*\S{6,}|(?:ghp_|github_pat_|sk-|gsk_|AIza)[\w-]{16,}|Bearer\s+\S{12,})/i.test(value))
}
export const warning='Possible credential detected. Remove it before continuing.'
