import http from 'node:http';
import { requestPath, serveStatic } from '../scripts/static-file-server.js';

/**
 * Serves a directory on a free port, for tests that need a page they can
 * change. Wraps each request in an error guard so a handler failure answers
 * 500 instead of wedging the test run.
 * @param {string} dir absolute directory to serve
 * @param {(pathname: string) => void} [onRequest] called with each request path
 * @returns {Promise<http.Server>} the listening server
 */
export async function serveDirectory(dir, onRequest) {
  const server = http.createServer((request, response) => {
    // Everything, including URL parsing and onRequest, runs inside the guard.
    (async () => {
      const pathname = requestPath(request);
      if (pathname === null) {
        response.writeHead(404).end();
        return;
      }
      if (onRequest) onRequest(pathname);
      await serveStatic(request, response, dir, pathname);
    })().catch((/** @type {unknown} */ error) => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
      console.error(error);
    });
  });
  server.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  return server;
}
