// In-process coverage for scripts/static-file-server.js, which
// test/server.test.js cannot reach because it spawns index.js as a child
// process. Covers the ordinary serving behavior: content types, HEAD,
// conditional requests, directory redirects, zero-byte files and open
// failure.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import stream from 'node:stream'
import { requestPath, serveStatic } from '../scripts/static-file-server.js'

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
