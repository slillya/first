const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const dir = __dirname;
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1056, height: 816 } });
  await p.goto('file://' + path.join(dir, 'architecture.html'));
  await p.pdf({ path: path.join(dir, 'design-reviewer-architecture.pdf'), width: '11in', height: '8.5in', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  if (process.argv[2]) {
    const els = await p.$$('.page');
    for (let i = 0; i < els.length; i++) await els[i].screenshot({ path: `${process.argv[2]}/p${i + 1}.png` });
    const o = await p.evaluate(() => [...document.querySelectorAll('.page')].map(e => [e.scrollHeight, e.clientHeight]));
    console.log(JSON.stringify(o));
  }
  await b.close();
})();
