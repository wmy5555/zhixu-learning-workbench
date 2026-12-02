// Run against a live parity-preview: node tests/browser/busy-buttons.mjs <playwright> <chrome> <preview.json>
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {previewMetadata} from '../../scripts/preview-context.mjs';

const [playwright, executablePath, metadata] = process.argv.slice(2);
const {candidate} = await previewMetadata(metadata);
const {chromium} = createRequire(import.meta.url)(playwright || 'playwright');
const browser = await chromium.launch({executablePath, headless:true});
try {
  const page = await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
  await page.addInitScript(() => localStorage.setItem('zhixu.guide.welcome-seen','1'));
  await page.goto(candidate + '/#today');
  await page.locator('#main[data-route="today"]').waitFor();
  for (const selector of ['.hero .primary','.task-row .start']) {
    const button = page.locator(selector).first();
    await page.emulateMedia({reducedMotion:'no-preference'});
    const width = await button.evaluate(el => el.getBoundingClientRect().width);
    const label = await button.innerText();
    await button.evaluate(async el => {
      const {busy} = await import('/web/ui.mjs');
      void busy(el, () => new Promise(resolve => el.addEventListener('release-test', resolve, {once:true})));
    });
    const moving = await button.evaluate(el => {
      const ring = getComputedStyle(el,'::after');
      return {
        width:el.getBoundingClientRect().width, ringWidth:parseFloat(ring.width), spin:ring.animationName,
        centerX:parseFloat(ring.left)+parseFloat(ring.marginLeft)+parseFloat(ring.width)/2-el.clientWidth/2,
        centerY:parseFloat(ring.top)+parseFloat(ring.marginTop)+parseFloat(ring.height)/2-el.clientHeight/2,
        ink:ring.borderTopColor, buttonInk:getComputedStyle(el).color, textFill:getComputedStyle(el).webkitTextFillColor,
        iconOpacity:getComputedStyle(el.querySelector('svg')).opacity,
      };
    });
    assert.equal(moving.width,width);
    assert.ok(moving.ringWidth>=12 && moving.ringWidth<=14);
    assert.ok(Math.abs(moving.centerX)<=1 && Math.abs(moving.centerY)<=1);
    assert.notEqual(moving.spin,'none');
    assert.notEqual(moving.ink,'rgba(0, 0, 0, 0)');
    assert.equal(moving.ink,moving.buttonInk);
    assert.equal(moving.textFill,'rgba(0, 0, 0, 0)');
    assert.equal(moving.iconOpacity,'0');
    assert.equal(await page.getByRole('button',{name:label,exact:true}).and(button).count(),1);
    await page.emulateMedia({reducedMotion:'reduce'});
    const still = await button.evaluate(el => {
      const style=getComputedStyle(el);
      return [getComputedStyle(el,'::after').content,style.webkitTextFillColor===style.color,
        getComputedStyle(el.querySelector('svg')).opacity,style.opacity,style.cursor,el.getBoundingClientRect().width];
    });
    assert.deepEqual(still,['none',true,'1','0.7','wait',width]);
    await button.dispatchEvent('release-test');
    assert.equal(await button.evaluate(el => el.getBoundingClientRect().width),width);
    console.log(selector, {width,ringWidth:moving.ringWidth,centerOffset:[moving.centerX,moving.centerY],reduced:still});
  }
  for (const selector of ['.hero .primary','.task-row .start','.hero .text-button']) {
    const button = page.locator(selector).first();
    await page.emulateMedia({reducedMotion:'no-preference'});
    await button.hover();
    await page.mouse.down();
    await page.waitForFunction(sel => new DOMMatrix(getComputedStyle(document.querySelector(sel)).transform).a===0.985, selector);
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await button.evaluate(el => getComputedStyle(el).transform),'none');
    await page.mouse.move(0,0);
    await page.mouse.up();
  }
} finally {
  await browser.close();
}
