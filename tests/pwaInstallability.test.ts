import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import express from 'express';

const root = process.cwd();
const publicDir = path.join(root, 'public');
const distDir = path.join(root, 'dist');

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.length >= 24, `${filePath} is too small to be a valid PNG`);
  assert.ok(buf.subarray(0, 8).equals(pngMagic), `${filePath} does not have a valid PNG signature`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

function httpGet(port: number, urlPath: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: urlPath }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

async function run() {
  // 1. Validate manifest structure and required installability fields
  const manifestPath = path.join(publicDir, 'manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath), 'public/manifest.webmanifest must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.id, '/');
  assert.equal(manifest.name, 'PROTIVA');
  assert.equal(manifest.short_name, 'PROTIVA');
  assert.ok(manifest.short_name.length <= 12);
  assert.equal(manifest.description, 'Business Management & POS');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'any');
  assert.equal(manifest.theme_color, '#101B3F');
  assert.equal(manifest.background_color, '#F3F7FD');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 4);

  const requiredPurposes = [
    { size: '192x192', purpose: 'any' },
    { size: '512x512', purpose: 'any' },
    { size: '192x192', purpose: 'maskable' },
    { size: '512x512', purpose: 'maskable' },
  ];

  for (const reqIcon of requiredPurposes) {
    const match = manifest.icons.find(
      (i: { sizes?: string; purpose?: string; type?: string; src?: string }) =>
        i.sizes === reqIcon.size && i.purpose === reqIcon.purpose && i.type === 'image/png'
    );
    assert.ok(match, `Missing required icon ${reqIcon.size} (${reqIcon.purpose})`);
    assert.ok(!match.purpose.includes(' '), `Icon purpose must not combine tokens: ${match.purpose}`);
  }

  for (const icon of manifest.icons) {
    const rel = icon.src.replace(/^\//, '');
    const pubFile = path.join(publicDir, rel);
    assert.ok(fs.existsSync(pubFile), `Manifest icon missing in public/: ${icon.src}`);
    const dims = readPngDimensions(pubFile);
    assert.equal(`${dims.width}x${dims.height}`, icon.sizes, `Icon dimension mismatch for ${icon.src}`);
  }

  // 2. Validate index.html references
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('rel="manifest" href="/manifest.webmanifest"'));
  assert.ok(html.includes('rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"'));
  assert.ok(html.includes('name="theme-color" content="#101B3F"'));
  assert.ok(html.includes('name="apple-mobile-web-app-title" content="PROTIVA"'));
  const appleIconDims = readPngDimensions(path.join(publicDir, 'apple-touch-icon.png'));
  assert.deepEqual(appleIconDims, { width: 180, height: 180 });

  // 3. Validate sw.js syntax and critical safety rules
  const swPath = path.join(publicDir, 'sw.js');
  const swSource = fs.readFileSync(swPath, 'utf8');
  new vm.Script(swSource, { filename: 'sw.js' });
  for (const prefix of ['/api/', '/auth/', '/rest/v1/', '/functions/v1/', '/storage/v1/', '/realtime/v1/']) {
    assert.ok(swSource.includes(prefix), `sw.js must bypass ${prefix}`);
  }
  assert.ok(swSource.includes("Authorization"), 'sw.js must bypass Authorization-bearing requests');
  assert.ok(swSource.includes("startsWith(CACHE_PREFIX)"), 'sw.js must only delete its own versioned caches');

  // 4. Validate _headers rules
  const headersText = fs.readFileSync(path.join(publicDir, '_headers'), 'utf8');
  assert.ok(headersText.includes('/manifest.webmanifest'));
  assert.ok(headersText.includes('application/manifest+json'));
  assert.ok(headersText.includes('/sw.js'));
  assert.ok(headersText.includes('Service-Worker-Allowed: /'));

  // 5. Verify built dist/ output over HTTP with exact production static headers
  if (fs.existsSync(distDir)) {
    assert.ok(fs.existsSync(path.join(distDir, 'manifest.webmanifest')), 'dist/manifest.webmanifest missing');
    assert.ok(fs.existsSync(path.join(distDir, 'sw.js')), 'dist/sw.js missing');
    assert.ok(fs.existsSync(path.join(distDir, '_headers')), 'dist/_headers missing');

    const app = express();
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (filePath.endsWith('sw.js')) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Service-Worker-Allowed', '/');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
          res.setHeader('X-Content-Type-Options', 'nosniff');
        },
      })
    );

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const port = addr.port;

    try {
      const mRes = await httpGet(port, '/manifest.webmanifest');
      assert.equal(mRes.status, 200);
      assert.ok(String(mRes.headers['content-type']).includes('application/manifest+json'));
      const parsedDistManifest = JSON.parse(mRes.body.toString('utf8'));
      assert.equal(parsedDistManifest.name, 'PROTIVA');

      const swRes = await httpGet(port, '/sw.js');
      assert.equal(swRes.status, 200);
      assert.ok(String(swRes.headers['content-type']).includes('application/javascript'));
      assert.equal(swRes.headers['service-worker-allowed'], '/');
      assert.ok(String(swRes.headers['cache-control']).includes('no-store'));

      for (const icon of manifest.icons) {
        const iconRes = await httpGet(port, icon.src);
        assert.equal(iconRes.status, 200, `Expected HTTP 200 for ${icon.src}`);
        assert.ok(String(iconRes.headers['content-type']).includes('image/png'), `Expected image/png for ${icon.src}`);
      }

      const appleRes = await httpGet(port, '/apple-touch-icon.png');
      assert.equal(appleRes.status, 200);
      assert.ok(String(appleRes.headers['content-type']).includes('image/png'));
    } finally {
      server.close();
    }
  } else {
    throw new Error('dist/ directory does not exist — run build first.');
  }

  console.log('ALL PWA INSTALLABILITY CHECKS PASSED');
}

run().catch((err) => {
  console.error('PWA CHECK FAILED:', err);
  process.exit(1);
});
