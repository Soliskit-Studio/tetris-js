import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { requestPath, serveStatic } from './scripts/static-file-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 4000;

// Source testing is explicit and separate from the default built delivery.
const directory = process.argv.includes('--source-test') ? 'public' : 'dist';
const root = path.join(__dirname, directory);

const server = http.createServer((request, response) => {
  const pathname = requestPath(request);
  if (pathname === null) {
    // 404 for an unparsable target. Express matched, except on an
    // absolute-form target with an invalid port, which it served (200).
    response.writeHead(404).end();
    return;
  }
  serveStatic(request, response, root, pathname).catch((error) => {
    console.error(error);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  });
});

server.listen(PORT, () => {
  console.log(`Server is running on port ${String(PORT)}`);
});
