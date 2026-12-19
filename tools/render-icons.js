// Renders assets/icon.svg and assets/tray.svg to the PNG sizes the app uses (dev tool; needs Playwright).
//   node tools/render-icons.js <path-to-playwright>
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.argv[2] || 'playwright');
const A = path.join(__dirname, '..', 'assets');
(async () => {
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const page = await b.newPage();
  const out = [['icon.svg', 'icon.png', 256], ['icon.svg', 'icon-512.png', 512], ['icon.svg', 'icon-1024.png', 1024], ['tray.svg', 'tray.png', 32], ['tray.svg', 'tray@2x.png', 64],
    ...[16, 24, 32, 48, 64, 128].map((s) => [s <= 32 ? 'tray.svg' : 'icon.svg', `ico-${s}.png`, s])];
  for (const [src, name, size] of out) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${fs.readFileSync(path.join(A, src), 'utf8').replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    await page.screenshot({ path: path.join(A, name), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  }
  await b.close();
})();
