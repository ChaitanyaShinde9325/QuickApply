'use strict';

const http = require('http');

/**
 * Start a local HTTP server on 127.0.0.1:<port>.
 * The Chrome extension posts to /apply; the popup pings /ping.
 *
 * @param {number} port
 * @param {(request: object) => Promise<void>} onApply
 * @returns {Promise<http.Server>}
 */
function startServer(port, onApply) {
  const server = http.createServer((req, res) => {
    // CORS — allow the Chrome extension (chrome-extension://) to call us
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, name: 'quick-apply' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/apply') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', async () => {
        try {
          const data = JSON.parse(body);
          if (!Array.isArray(data.operations)) {
            throw new Error('Missing or invalid "operations" array');
          }
          // Don't await — let VS Code handle the UI async; respond immediately so
          // the browser doesn't spin waiting for the user to click "Accept".
          onApply(data).catch(console.error);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      req.on('error', (err) => {
        res.writeHead(500);
        res.end(err.message);
      });
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.listen(port, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
}

/**
 * Gracefully stop the server.
 * @param {http.Server} server
 */
function stopServer(server) {
  server.close();
}

module.exports = { startServer, stopServer };
