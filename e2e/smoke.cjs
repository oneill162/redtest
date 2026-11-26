/**
 * Smoke test: opens every route on phone, tablet and desktop sizes and fails on console errors,
 * uncaught exceptions or horizontal page overflow. Screenshots go to .scratch/smoke/.
 *
 *   npm run build && node e2e/smoke.cjs            # serves dist/ with `vite preview`
 *   BASE_URL=http://localhost:5173 node e2e/smoke.cjs
 *   ROUTES="herramientas/subnet,labs" node e2e/smoke.cjs
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const VIEWPORTS = [
  { name: 'phone', width: 360, height: 640, hasTouch: true, isMobile: true },
  { name: 'tablet', width: 768, height: 1024, hasTouch: true, isMobile: false },
  { name: 'desktop', width: 1280, height: 800, hasTouch: false, isMobile: false },
];
const DEFAULT_ROUTES = ['', 'aprender', 'labs', 'sandbox', 'ensamblaje', 'mantenimiento', 'herramientas', 'progreso'];
const routes = process.env.ROUTES ? process.env.ROUTES.split(',').map((r) => r.trim()) : DEFAULT_ROUTES;
const outDir = path.join(__dirname, '..', '.scratch', 'smoke');

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Server did not start at ${url}`);
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  let server = null;
  let baseUrl = process.env.BASE_URL;
  if (!baseUrl) {
    const port = process.env.PORT || '4179';
    server = spawn('npx', ['vite', 'preview', '--port', port, '--strictPort'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
    baseUrl = `http://localhost:${port}`;
    await waitForServer(baseUrl);
  }

  const browser = await chromium.launch();
  const problems = [];
  try {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        hasTouch: vp.hasTouch,
        isMobile: vp.isMobile,
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      let current = '';
      page.on('console', (msg) => {
        if (msg.type() === 'error') problems.push(`[${vp.name}] #/${current} console error: ${msg.text()}`);
      });
      page.on('pageerror', (err) => problems.push(`[${vp.name}] #/${current} uncaught: ${err.message}`));

      for (const route of routes) {
        current = route;
        await page.goto(`${baseUrl}/#/${route}`);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(400);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (overflow > 1) problems.push(`[${vp.name}] #/${route} horizontal overflow of ${overflow}px`);
        const text = await page.evaluate(() => document.body.innerText.trim().length);
        if (text < 20) problems.push(`[${vp.name}] #/${route} looks empty`);
        await page.screenshot({ path: path.join(outDir, `${vp.name}-${route.replace(/\//g, '_') || 'home'}.png`) });
      }
      await context.close();
    }
  } finally {
    await browser.close();
    server?.kill();
  }

  if (problems.length) {
    console.error(`SMOKE FAILED (${problems.length}):\n` + problems.join('\n'));
    process.exit(1);
  }
  console.log(`SMOKE OK: ${routes.length} routes x ${VIEWPORTS.length} viewports. Screenshots in ${outDir}`);
})();
