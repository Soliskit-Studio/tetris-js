import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import {
  createRequestHandler,
  serverSettings
} from './scripts/static-file-server.js'

const { port, root } = serverSettings(
  process.argv,
  process.env,
  path.dirname(fileURLToPath(import.meta.url))
)

const server = http.createServer(createRequestHandler(root))

server.listen(port, () => {
  console.log(`Server is running on port ${String(port)}`)
})

// Exit normally when stopped, so the tests that start this file as a child
// process record its coverage. The default ends the process the same way,
// only without writing it.
process.on('SIGTERM', () => {
  process.exit(0)
})
