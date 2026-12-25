import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { createApp } from './app.js'

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3000)
const client = fileURLToPath(new URL('../../client/dist/', import.meta.url))
createApp(client).listen(port, '127.0.0.1', () => console.log('ReviewLedger listening on port', port))
