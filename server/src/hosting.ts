export function hosting(env:NodeJS.ProcessEnv,port:number){
  const production=env.NODE_ENV==='production'
  const fallback='http://127.0.0.1:'+port
  const origin=env.APP_ORIGIN || (production ? env.RENDER_EXTERNAL_URL || '' : fallback)
  const parsed=new URL(origin)
  if(parsed.origin!==origin || !['http:','https:'].includes(parsed.protocol) ||
    (production && parsed.protocol!=='https:')) throw Error('Invalid public origin')
  if(production && (!env.MONGODB_URI?.startsWith('mongodb+srv://') ||
    /[?&](?:tls=false|ssl=false|tlsInsecure=true|tlsAllowInvalid\w+=true)/i.test(env.MONGODB_URI))) {
    throw Error('Hosted MongoDB requires TLS')
  }
  return {origin,host:production?'0.0.0.0':'127.0.0.1',production}
}
