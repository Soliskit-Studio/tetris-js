import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

// Static file serving on node:http with the semantics the test suites rely
// on, mirroring what express.static provided: GET/HEAD only, index.html for
// directory requests, a redirect when a directory is requested without its
// trailing slash, entity tags with conditional-request handling, and
// traversal outside the served root rejected.

// Values verified against express.static (send 1.2.1, mime-types 3.0.2):
// .svg carries no charset there, .webmanifest does.
const TYPES = new Map([
  ['.html', 'text/html'],
  ['.js', 'text/javascript'],
  ['.css', 'text/css'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webmanifest', 'application/manifest+json']
])

/**
 * @param {string} file file name or path
 * @returns {string} Content-Type value including charset for text types
 */
function contentTypeFor(file) {
  const type = TYPES.get(path.extname(file).toLowerCase())
  if (type === undefined) return 'application/octet-stream'
  return type.startsWith('text/') || type === 'application/manifest+json'
    ? type + '; charset=utf-8'
    : type
}

/**
 * Path of the request target as the client sent it, without the query.
 * Origin-form targets keep their slashes ("//x" stays a path, as in
 * Express); anything unparsable gives null instead of throwing.
 * @param {import('node:http').IncomingMessage} request
 * @returns {string | null}
 */
export function requestPath(request) {
  const target = request.url ?? '/'
  try {
    return new URL(
      target.startsWith('/') ? 'http://localhost' + target : target
    ).pathname
  } catch {
    return null
  }
}

/**
 * Weak entity tag in the same shape express used: length and mtime in hex.
 * @param {fs.Stats} stats
 * @returns {string}
 */
function entityTag(stats) {
  return (
    'W/"' +
    stats.size.toString(16) +
    '-' +
    stats.mtime.getTime().toString(16) + // the rounded value etag/send used
    '"'
  )
}

/**
 * @param {import('node:http').IncomingMessage} request
 * @param {string} etag
 * @param {fs.Stats} stats
 * @returns {boolean} true when a 304 Not Modified answers the request
 */
function isFresh(request, etag, stats) {
  const noneMatch = request.headers['if-none-match']
  if (noneMatch !== undefined) {
    return noneMatch
      .split(',')
      .map((candidate) => candidate.trim())
      .some(
        (candidate) =>
          candidate === '*' || candidate === etag || candidate === etag.slice(2) // strong form of the weak tag
      )
  }
  // A missing or invalid date parses as NaN, which never compares as fresh.
  const since = Date.parse(String(request.headers['if-modified-since']))
  // Compare at the precision Last-Modified was sent with, as fresh() did.
  return Date.parse(stats.mtime.toUTCString()) <= since
}

/**
 * Resolves a request path against the served root.
 * @param {string} root absolute directory to serve
 * @param {string} pathname mount-relative request path starting with '/'
 * @returns {string | null} absolute path inside root, or null when invalid
 */
function resolveInside(root, pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  // Like send: a path that climbs above the root is refused, not clamped.
  if (path.posix.normalize('./' + decoded).split('/')[0] === '..') return null
  const relative = path.posix.normalize(decoded)
  // express.static ignores dotfiles by default; keep that.
  if (relative.split('/').some((segment) => segment.startsWith('.'))) {
    return null
  }
  // The request path starts with "/", so this is root itself or below it.
  const absolute = path.join(root, relative)
  if (!absolute.startsWith(root + path.sep)) return null
  return absolute
}

/**
 * Sends a plain-text response.
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {string} body
 */
function sendText(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=UTF-8',
    'Content-Length': Buffer.byteLength(body)
  })
  response.end(body)
}

/**
 * Serves one request from a directory. Handles GET and HEAD only.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} root absolute directory to serve
 * @param {string} pathname mount-relative request path starting with '/'
 * @returns {Promise<void>}
 */
export async function serveStatic(request, response, root, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendText(response, 404, 'Cannot ' + String(request.method) + ' ' + pathname)
    return
  }
  // Resolved as serve-static did; "dist/" or "a/./b" broke the prefix check.
  let absolute = resolveInside(path.resolve(root), pathname)
  if (absolute === null) {
    sendText(response, 404, 'Cannot GET ' + pathname)
    return
  }
  const stat = (/** @type {string} */ target) => {
    try {
      return fs.statSync(target)
    } catch (error) {
      // ENOENT, ENOTDIR, ENAMETOOLONG: treat as absent, like send does.
      // Anything that is not a file system error is a fault, not a 404.
      if (/** @type {NodeJS.ErrnoException} */ (error).syscall === undefined) {
        throw error
      }
      return undefined
    }
  }
  let stats = stat(absolute)
  if (stats?.isDirectory()) {
    // Redirect on the path the client sent, mount prefix included, as
    // serve-static did; this also redirects a bare mount path ("/nested/app").
    const sent = requestPath(request) ?? pathname
    if (!sent.endsWith('/')) {
      // request.url is set here: without one the sent path is "/".
      const queryIndex = String(request.url).indexOf('?')
      const query =
        queryIndex === -1 ? '' : String(request.url).slice(queryIndex)
      // Collapse leading slashes so the Location is never "//host/...".
      const location = sent.replace(/^\/{2,}/, '/') + '/' + query
      response.writeHead(301, { Location: location })
      response.end()
      return
    }
    absolute = path.join(absolute, 'index.html')
    stats = stat(absolute)
  }
  if (!stats?.isFile()) {
    sendText(response, 404, 'Cannot GET ' + pathname)
    return
  }
  const etag = entityTag(stats)
  const headers = {
    'Content-Type': contentTypeFor(absolute),
    'Content-Length': stats.size,
    ETag: etag,
    'Last-Modified': stats.mtime.toUTCString(),
    'Cache-Control': 'public, max-age=0'
  }
  if (isFresh(request, etag, stats)) {
    response.writeHead(304, {
      ETag: etag,
      'Last-Modified': stats.mtime.toUTCString(),
      'Cache-Control': 'public, max-age=0'
    })
    response.end()
    return
  }
  if (request.method === 'HEAD' || stats.size === 0) {
    response.writeHead(200, headers)
    response.end()
    return
  }
  // Synchronous on purpose: pipeline() must attach in this tick.
  let fd
  try {
    fd = fs.openSync(absolute, 'r')
  } catch {
    sendText(response, 404, 'Cannot GET ' + pathname)
    return
  }
  response.writeHead(200, headers)
  const source = fs.createReadStream(absolute, {
    fd,
    start: 0,
    end: stats.size - 1
  })
  try {
    // Send exactly the bytes Content-Length announced, and close the file
    // when the client goes away; send did both.
    await pipeline(source, response)
  } catch (error) {
    // pipeline() has already destroyed the file stream.
    const code = /** @type {NodeJS.ErrnoException} */ (error).code
    if (
      code !== 'ERR_STREAM_PREMATURE_CLOSE' &&
      code !== 'ERR_STREAM_UNABLE_TO_PIPE'
    )
      throw error
  }
}

/**
 * Port and served directory for the local server.
 * @param {string[]} argv process arguments
 * @param {NodeJS.ProcessEnv} env process environment
 * @param {string} base directory that holds public/ and dist/
 * @returns {{ port: string | number, root: string }}
 */
export function serverSettings(argv, env, base) {
  // Source testing is explicit and separate from the default built delivery.
  const directory = argv.includes('--source-test') ? 'public' : 'dist'
  return { port: env.PORT || 4000, root: path.join(base, directory) }
}

/**
 * Request listener that serves root, for http.createServer.
 * @param {string} root absolute directory to serve
 * @returns {import('node:http').RequestListener}
 */
export function createRequestHandler(root) {
  return (request, response) => {
    const pathname = requestPath(request)
    if (pathname === null) {
      // 404 for an unparsable target. Express matched, except on an
      // absolute-form target with an invalid port, which it served (200).
      response.writeHead(404).end()
      return
    }
    serveStatic(request, response, root, pathname).catch(
      (/** @type {unknown} */ error) => {
        console.error(error)
        if (!response.headersSent) response.writeHead(500)
        response.end()
      }
    )
  }
}
