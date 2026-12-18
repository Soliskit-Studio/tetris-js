// In-process coverage for scripts/static-file-server.js, which
// test/server.test.js cannot reach because it spawns index.js as a child
// process. Covers the ordinary serving behavior: content types, HEAD,
// conditional requests, directory redirects, zero-byte files and open
// failure.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import stream from 'node:stream'
import streamPromises from 'node:stream/promises'
import {
  createRequestHandler,
  requestPath,
  serveStatic,
  serverSettings
} from '../scripts/static-file-server.js'

// A fixture root with one file per served content type, an empty file, a
// directory with an index and one without.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'static-file-server-'))
const files = {
  'index.html': '<h1>home</h1>',
  'style.css': 'body { margin: 0 }',
  'app.js': 'console.log("hi")',
  'img.png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  'img.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'site.webmanifest': '{"name":"fixture"}',
  'data.bin': 'unknown extension',
  'empty.txt': '',
  'revalidated.txt': 'first version'
}
for (const [name, content] of Object.entries(files)) {
  fs.writeFileSync(path.join(root, name), content)
}
fs.mkdirSync(path.join(root, 'sub'))
fs.writeFileSync(path.join(root, 'sub', 'index.html'), '<h1>sub</h1>')
fs.mkdirSync(path.join(root, 'noindex'))
fs.mkdirSync(path.join(root, 'sub', 'inner'))
fs.writeFileSync(
  path.join(root, 'sub', 'inner', 'index.html'),
  '<h1>inner</h1>'
)
fs.writeFileSync(path.join(root, '.env'), 'SECRET=1')
fs.mkdirSync(path.join(root, '.hidden'))
fs.writeFileSync(path.join(root, '.hidden', 'page.html'), '<h1>hidden</h1>')

/** @param {import('node:test').TestContext} t */
async function startServer(t) {
  const server = http.createServer((request, response) => {
    const pathname = requestPath(request)
    if (pathname === null) {
      response.writeHead(404).end()
      return
    }
    serveStatic(request, response, root, pathname).catch(() => {
      if (!response.headersSent) response.writeHead(500)
      response.end()
    })
  })
  t.after(() => server.close())
  await new Promise((resolve) => {
    server.listen(0, () => {
      resolve(undefined)
    })
  })
  const address = server.address()
  assert.ok(address !== null && typeof address === 'object')
  return `http://localhost:${String(address.port)}`
}

// Minimal request/response pair for calling serveStatic directly on paths
// that fetch() normalizes before they reach the server.
/**
 * @param {string} method
 * @param {string | undefined} url
 * @param {Record<string, string>} headers
 */
function mockRequest(method, url, headers = {}) {
  return /** @type {import('node:http').IncomingMessage} */ (
    /** @type {unknown} */ ({ method, url, headers })
  )
}

class MockResponse extends stream.Writable {
  constructor() {
    super()
    this.status = 0
    /** @type {Record<string, string | number>} */
    this.headers = {}
    this.headersSent = false
    this.body = Buffer.alloc(0)
  }

  /**
   * @param {number} status
   * @param {Record<string, string | number>} [headers]
   */
  writeHead(status, headers) {
    this.status = status
    this.headers = headers ?? {}
    this.headersSent = true
    return this
  }

  /**
   * @param {Buffer} chunk
   * @param {string} _encoding
   * @param {() => void} callback
   */
  _write(chunk, _encoding, callback) {
    this.body = Buffer.concat([this.body, chunk])
    callback()
  }
}

/**
 * @param {MockResponse} response
 * @returns {import('node:http').ServerResponse}
 */
function asResponse(response) {
  return /** @type {import('node:http').ServerResponse} */ (
    /** @type {unknown} */ (response)
  )
}

/**
 * @param {string} pathname
 * @returns {Promise<MockResponse>}
 */
async function serve(pathname) {
  const response = new MockResponse()
  await serveStatic(
    mockRequest('GET', pathname),
    asResponse(response),
    root,
    pathname
  )
  return response
}

void test('requestPath returns the sent path without the query [APP-3]', () => {
  assert.equal(requestPath(mockRequest('GET', '/style.css?x=1')), '/style.css')
  assert.equal(requestPath(mockRequest('GET', '//x')), '//x')
  assert.equal(
    requestPath(mockRequest('GET', 'http://example.com/a?b=1')),
    '/a'
  )
  assert.equal(requestPath(mockRequest('GET', 'http://:bad/')), null)
  assert.equal(requestPath(mockRequest('GET', undefined)), '/')
})

void test('each served file carries its content type and caching headers [APP-3]', async (t) => {
  const base = await startServer(t)
  const expectations = [
    ['/', 'text/html; charset=utf-8'],
    ['/style.css', 'text/css; charset=utf-8'],
    ['/app.js', 'text/javascript; charset=utf-8'],
    ['/img.png', 'image/png'],
    ['/img.svg', 'image/svg+xml'],
    ['/site.webmanifest', 'application/manifest+json; charset=utf-8'],
    ['/data.bin', 'application/octet-stream']
  ]
  for (const [file, type] of expectations) {
    const response = await fetch(base + file)
    assert.equal(response.status, 200, file)
    assert.equal(response.headers.get('content-type'), type, file)
    assert.match(
      String(response.headers.get('etag')),
      /^W\/"[0-9a-f]+-[0-9a-f]+"$/,
      file
    )
    assert.ok(response.headers.get('last-modified') !== null, file)
    assert.equal(
      response.headers.get('cache-control'),
      'public, max-age=0',
      file
    )
    await response.arrayBuffer()
  }
})

void test('HEAD answers the headers with no body [APP-3]', async (t) => {
  const base = await startServer(t)
  const response = await fetch(base + '/style.css', { method: 'HEAD' })
  assert.equal(response.status, 200)
  assert.equal(
    response.headers.get('content-length'),
    String(files['style.css'].length)
  )
  assert.equal(await response.text(), '')
})

void test('a zero-byte file answers 200 with no body [APP-3]', async (t) => {
  const base = await startServer(t)
  const response = await fetch(base + '/empty.txt')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-length'), '0')
  assert.equal(await response.text(), '')
})

void test('If-None-Match answers 304 for a matching tag [APP-3]', async (t) => {
  const base = await startServer(t)
  const first = await fetch(base + '/app.js')
  const etag = String(first.headers.get('etag'))
  await first.arrayBuffer()
  for (const header of [etag, etag.slice(2), '*', `W/"0-0", ${etag}`]) {
    const response = await fetch(base + '/app.js', {
      headers: { 'if-none-match': header }
    })
    assert.equal(response.status, 304, header)
    assert.equal(response.headers.get('etag'), etag)
    await response.arrayBuffer()
  }
  const stale = await fetch(base + '/app.js', {
    headers: { 'if-none-match': 'W/"ffffffff-ffffffff"' }
  })
  assert.equal(stale.status, 200)
  await stale.arrayBuffer()
})

void test('If-Modified-Since answers 304 only when the file is not newer [APP-3]', async (t) => {
  const base = await startServer(t)
  const first = await fetch(base + '/app.js')
  await first.arrayBuffer()
  const fresh = await fetch(base + '/app.js', {
    headers: { 'if-modified-since': new Date().toUTCString() }
  })
  assert.equal(fresh.status, 304)
  await fresh.arrayBuffer()
  const stale = await fetch(base + '/app.js', {
    headers: { 'if-modified-since': new Date(0).toUTCString() }
  })
  assert.equal(stale.status, 200)
  await stale.arrayBuffer()
  const invalid = await fetch(base + '/app.js', {
    headers: { 'if-modified-since': 'not a date' }
  })
  assert.equal(invalid.status, 200)
  await invalid.arrayBuffer()
})

void test('the entity tag takes precedence when both cache validators are sent [APP-3]', async (t) => {
  const base = await startServer(t)
  const url = base + '/app.js'
  const first = await fetch(url)
  assert.equal(first.status, 200)
  const etag = first.headers.get('etag')
  const lastModified = first.headers.get('last-modified')
  assert.ok(etag)
  assert.ok(lastModified)
  await first.arrayBuffer()

  const notModified = await fetch(url, {
    headers: {
      'if-none-match': etag,
      'if-modified-since': new Date(0).toUTCString()
    }
  })
  assert.equal(notModified.status, 304)
  assert.equal(notModified.headers.get('etag'), etag)
  assert.equal(await notModified.text(), '')

  const modified = await fetch(url, {
    headers: {
      'if-none-match': '"another-version"',
      'if-modified-since': lastModified
    }
  })
  assert.equal(modified.status, 200)
  assert.equal(await modified.text(), files['app.js'])
})

void test('a changed file returns new bytes to a client revalidating its cached copy [APP-3]', async (t) => {
  const base = await startServer(t)
  const file = 'revalidated.txt'
  const url = base + '/' + file
  const first = await fetch(url)
  assert.equal(first.status, 200)
  const etag = first.headers.get('etag')
  assert.ok(etag)
  assert.equal(await first.text(), files[file])

  const content = 'a longer, updated version'
  fs.writeFileSync(path.join(root, file), content)
  const second = await fetch(url, { headers: { 'if-none-match': etag } })
  assert.equal(second.status, 200)
  const updatedTag = second.headers.get('etag')
  assert.ok(updatedTag)
  assert.notEqual(updatedTag, etag)
  assert.equal(await second.text(), content)
})

void test('a directory without its trailing slash redirects, keeping the query [APP-3]', async (t) => {
  const base = await startServer(t)
  const plain = await fetch(base + '/sub', { redirect: 'manual' })
  assert.equal(plain.status, 301)
  assert.equal(plain.headers.get('location'), '/sub/')
  const withQuery = await fetch(base + '/sub?a=1', { redirect: 'manual' })
  assert.equal(withQuery.status, 301)
  assert.equal(withQuery.headers.get('location'), '/sub/?a=1')
  const index = await fetch(base + '/sub/')
  assert.equal(index.status, 200)
  assert.equal(await index.text(), '<h1>sub</h1>')
  assert.equal((await fetch(base + '/noindex/')).status, 404)
})

void test('a method other than GET or HEAD answers 404 [APP-3]', async (t) => {
  const base = await startServer(t)
  const response = await fetch(base + '/style.css', { method: 'POST' })
  assert.equal(response.status, 404)
  assert.equal(await response.text(), 'Cannot POST /style.css')
})

void test('a missing file answers 404 [APP-3]', async (t) => {
  const base = await startServer(t)
  const response = await fetch(base + '/missing.js')
  assert.equal(response.status, 404)
  assert.equal(await response.text(), 'Cannot GET /missing.js')
})

void test('a file that cannot be opened answers 404 [APP-3]', async (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('root can open a mode-000 file')
    return
  }
  const sealed = path.join(root, 'sealed.txt')
  fs.writeFileSync(sealed, 'sealed')
  fs.chmodSync(sealed, 0o000)
  t.after(() => {
    fs.chmodSync(sealed, 0o644)
  })
  const base = await startServer(t)
  assert.equal((await fetch(base + '/sealed.txt')).status, 404)
})

void test('a component too long for the filesystem answers 404 [APP-3]', async () => {
  const response = await serve('/' + 'a'.repeat(300))
  assert.equal(response.status, 404)
})

void test('a directory redirect falls back to the resolved path when the sent target is unparsable [APP-3]', async () => {
  const response = new MockResponse()
  const request = mockRequest('GET', 'http://:bad/')
  await serveStatic(request, asResponse(response), root, '/sub')
  assert.equal(response.status, 301)
  assert.equal(response.headers['Location'], '/sub/')
})

void test('a client leaving mid-download does not crash the server [APP-3]', async () => {
  const response = new MockResponse()
  const request = mockRequest('GET', '/img.png')
  // Destroy the writable before the source finishes, as a closed socket does.
  response.once('pipe', () => {
    response.destroy()
  })
  await serveStatic(request, asResponse(response), root, '/img.png')
  assert.equal(response.status, 200)
})

void test('an unexpected stream failure rejects instead of being swallowed [APP-3]', async () => {
  const failing = new MockResponse()
  failing._write = (
    /** @type {Buffer} */ _chunk,
    /** @type {string} */ _encoding,
    /** @type {(error?: Error) => void} */ callback
  ) => {
    callback(new Error('disk gone'))
  }
  const request = mockRequest('GET', '/img.png')
  await assert.rejects(
    serveStatic(request, asResponse(failing), root, '/img.png'),
    {
      message: 'disk gone'
    }
  )
})

void test('a target that is not valid percent-encoding answers 404 [APP-3]', async () => {
  const response = await serve('/%E0%A4%A')
  assert.equal(response.status, 404)
  assert.equal(response.body.toString(), 'Cannot GET /%E0%A4%A')
})

void test('a target with an encoded NUL answers 404 [APP-3]', async () => {
  assert.equal((await serve('/index%00.html')).status, 404)
})

void test('a target that climbs above the served folder answers 404 [APP-3]', async () => {
  for (const pathname of [
    '/../index.html',
    '/sub/../../index.html',
    '/%2e%2e/index.html'
  ]) {
    assert.equal((await serve(pathname)).status, 404, pathname)
  }
})

void test('a target that climbs and comes back stays inside the served folder [APP-3]', async () => {
  const response = await serve('/sub/../style.css')
  assert.equal(response.status, 200)
  assert.equal(response.body.toString(), files['style.css'])
})

void test('dotfiles and files in dot folders answer 404 [APP-3]', async () => {
  for (const pathname of [
    '/.env',
    '/.hidden/page.html',
    '/sub/../.env',
    '/%2Eenv'
  ]) {
    assert.equal((await serve(pathname)).status, 404, pathname)
  }
})

void test('a file that cannot be opened answers 404, even as root [APP-3]', async (t) => {
  const openSync = t.mock.method(fs, 'openSync', () => {
    throw Object.assign(new Error('EACCES: permission denied'), {
      code: 'EACCES'
    })
  })
  const response = await serve('/style.css')
  assert.equal(openSync.mock.callCount(), 1)
  assert.equal(response.status, 404)
  assert.equal(response.body.toString(), 'Cannot GET /style.css')
})

void test('serverSettings serves dist by default and public for source tests [APP-3]', () => {
  const base = path.join(os.tmpdir(), 'app')
  assert.deepEqual(serverSettings(['node', 'index.js'], {}, base), {
    port: 4000,
    root: path.join(base, 'dist')
  })
  assert.deepEqual(
    serverSettings(
      ['node', 'index.js', '--source-test'],
      { PORT: '8123' },
      base
    ),
    { port: '8123', root: path.join(base, 'public') }
  )
  assert.equal(serverSettings([], { PORT: '' }, base).port, 4000)
})

/**
 * Calls the request handler with a mock pair and waits for it to finish.
 * @param {string} root
 * @param {string | undefined} url
 * @returns {Promise<MockResponse>}
 */
async function handle(root, url) {
  const response = new MockResponse()
  const finished = new Promise((resolve) => {
    response.on('finish', resolve)
  })
  createRequestHandler(root)(
    /** @type {import('node:http').IncomingMessage} */ (
      /** @type {unknown} */ (mockRequest('GET', url))
    ),
    asResponse(response)
  )
  await finished
  return response
}

void test('the request handler serves a parsable target from its folder [APP-3]', async () => {
  const response = await handle(root, '/style.css?v=2')
  assert.equal(response.status, 200)
  assert.equal(response.body.toString(), files['style.css'])
})

void test('the request handler answers 404 with no body for an unparsable target [APP-3]', async () => {
  const response = await handle(root, 'http://:bad/')
  assert.equal(response.status, 404)
  assert.equal(response.body.length, 0)
})

void test('the request handler answers 500 and logs when serving fails before the headers [APP-3]', async (t) => {
  const logged = t.mock.method(console, 'error', () => {})
  t.mock.method(path, 'resolve', () => {
    throw new Error('resolve exploded')
  })
  const response = await handle(root, '/style.css')
  assert.equal(response.status, 500)
  assert.equal(response.body.length, 0)
  assert.equal(logged.mock.callCount(), 1)
  const [call] = logged.mock.calls
  const [logged0] = /** @type {unknown[]} */ (call.arguments)
  assert.ok(logged0 instanceof Error)
  assert.equal(logged0.message, 'resolve exploded')
})

void test('the request handler only ends the response when serving fails after the headers [APP-3]', async (t) => {
  const logged = t.mock.method(console, 'error', () => {})
  const response = new MockResponse()
  response._write = (
    /** @type {Buffer} */ _chunk,
    /** @type {string} */ _encoding,
    /** @type {(error?: Error) => void} */ callback
  ) => {
    callback(new Error('disk gone'))
  }
  let ended = 0
  const end = response.end.bind(response)
  response.end = /** @type {typeof response.end} */ (
    (/** @type {unknown[]} */ ...args) => {
      ended += 1
      return end(.../** @type {[]} */ (args))
    }
  )
  createRequestHandler(root)(
    /** @type {import('node:http').IncomingMessage} */ (
      /** @type {unknown} */ (mockRequest('GET', '/img.png'))
    ),
    asResponse(response)
  )
  await new Promise((resolve) => {
    const wait = () => {
      if (logged.mock.callCount() > 0) resolve(undefined)
      else setImmediate(wait)
    }
    wait()
  })
  assert.equal(response.status, 200)
  assert.equal(ended, 1)
  const [call] = logged.mock.calls
  const [logged0] = /** @type {unknown[]} */ (call.arguments)
  assert.ok(logged0 instanceof Error)
  assert.equal(logged0.message, 'disk gone')
})

void test('a resolved path outside the served folder answers 404, as a backslash climb resolves on Windows [APP-3]', async (t) => {
  // On Windows path.join treats a backslash as a separator, so "\\..\\"
  // passes the "/" checks and only the final folder check refuses it.
  t.mock.method(path, 'join', (/** @type {string[]} */ ...parts) =>
    path.win32.join(...parts).replaceAll('\\', '/')
  )
  // A real file just outside the folder, which the climb would reach.
  const outside = root + '-outside.txt'
  fs.writeFileSync(outside, 'outside')
  t.after(() => {
    fs.rmSync(outside)
  })
  const pathname = '/%5C..%5C' + path.basename(outside)
  const response = await serve(pathname)
  assert.equal(response.status, 404)
  assert.equal(response.body.toString(), 'Cannot GET ' + pathname)
})

void test('If-Modified-Since answers 304 for the exact Last-Modified time [APP-3]', async (t) => {
  const base = await startServer(t)
  const first = await fetch(base + '/app.js')
  const lastModified = String(first.headers.get('last-modified'))
  await first.arrayBuffer()
  const response = await fetch(base + '/app.js', {
    headers: { 'if-modified-since': lastModified }
  })
  assert.equal(response.status, 304)
  await response.arrayBuffer()
})

void test('a 304 answer repeats the validators and caching headers [APP-3]', async () => {
  const first = await serve('/app.js')
  const etag = String(first.headers['ETag'])
  const response = new MockResponse()
  await serveStatic(
    mockRequest('GET', '/app.js', { 'if-none-match': etag }),
    asResponse(response),
    root,
    '/app.js'
  )
  assert.equal(response.status, 304)
  assert.deepEqual(response.headers, {
    ETag: etag,
    'Last-Modified': first.headers['Last-Modified'],
    'Cache-Control': 'public, max-age=0'
  })
  assert.equal(response.body.length, 0)
})

void test('a 404 answer is plain text with its length [APP-3]', async () => {
  const response = await serve('/missing.js')
  assert.equal(response.status, 404)
  assert.deepEqual(response.headers, {
    'Content-Type': 'text/plain; charset=UTF-8',
    'Content-Length': Buffer.byteLength('Cannot GET /missing.js')
  })
})

void test('HEAD and zero-byte files answer without opening the file [APP-3]', async (t) => {
  const openSync = t.mock.method(fs, 'openSync')
  const head = new MockResponse()
  await serveStatic(
    mockRequest('HEAD', '/style.css'),
    asResponse(head),
    root,
    '/style.css'
  )
  assert.equal(head.status, 200)
  assert.equal(head.headers['Content-Length'], files['style.css'].length)
  assert.equal(head.body.length, 0)
  const empty = await serve('/empty.txt')
  assert.equal(empty.status, 200)
  assert.equal(empty.body.length, 0)
  assert.equal(openSync.mock.callCount(), 0)
  assert.equal((await serve('/style.css')).status, 200)
  assert.equal(openSync.mock.callCount(), 1)
})

void test('a file that grows while it is sent gives only the announced bytes [APP-3]', async (t) => {
  const growing = path.join(root, 'growing.txt')
  fs.writeFileSync(growing, 'before')
  t.after(() => {
    fs.rmSync(growing)
  })
  const openSync = fs.openSync
  t.mock.method(
    fs,
    'openSync',
    (/** @type {Parameters<typeof fs.openSync>} */ ...args) => {
      const fd = openSync(...args)
      fs.appendFileSync(growing, ' and after')
      return fd
    }
  )
  const response = await serve('/growing.txt')
  assert.equal(response.status, 200)
  assert.equal(response.headers['Content-Length'], 'before'.length)
  assert.equal(response.body.toString(), 'before')
})

void test('a response that is already closed resolves without sending [APP-3]', async () => {
  const response = new MockResponse()
  response.destroy()
  await serveStatic(
    mockRequest('GET', '/img.png'),
    asResponse(response),
    root,
    '/img.png'
  )
  assert.equal(response.status, 200)
  assert.equal(response.body.length, 0)
})

void test('a stat failure that is not a file system error rejects [APP-3]', async (t) => {
  t.mock.method(fs, 'statSync', () => {
    throw new TypeError('bad stat argument')
  })
  await assert.rejects(serve('/style.css'), { message: 'bad stat argument' })
})

void test('a directory redirect collapses only leading repeated slashes [APP-3]', async () => {
  const cases = [
    ['//sub', '/sub/'],
    ['///sub', '/sub/'],
    ['/sub//inner', '/sub//inner/']
  ]
  for (const [sent, location] of cases) {
    const response = new MockResponse()
    await serveStatic(
      mockRequest('GET', sent),
      asResponse(response),
      root,
      sent
    )
    assert.equal(response.status, 301, sent)
    assert.equal(response.headers['Location'], location, sent)
  }
})

void test('a response that cannot be piped to resolves without sending [APP-3]', async (t) => {
  // Some Node versions report a closed response this way instead of as a
  // premature close; both mean the client is gone.
  t.mock.method(streamPromises, 'pipeline', () =>
    Promise.reject(
      Object.assign(new Error('Cannot pipe to a closed stream'), {
        code: 'ERR_STREAM_UNABLE_TO_PIPE'
      })
    )
  )
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  const response = await serve('/img.png')
  assert.equal(response.status, 200)
  assert.equal(response.body.length, 0)
})
