import { test, expect, type Page } from '@playwright/test';

/** screen position of a tile, `dx`/`dz` tiles from the lander's post */
const spot = (page: Page, dx: number, dz: number) =>
  page.evaluate(([x, z]) => {
    const g = window.apoikia, v = g.view!;
    const t = g.colony.s.posts[g.colony.lander.post].t + x + z * 72;
    for (let py = 60; py < innerHeight - 90; py += 6)
      for (let px = 300; px < innerWidth - 10; px += 6) if (v.pick(px, py) === t) return { x: px, y: py };
    throw new Error(`tile ${x},${z} is not in view`);
  }, [dx, dz]);

test('build with a road, set priorities, terraform and come back to the save', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/?seed=3');
  await expect(page.getByRole('heading', { name: 'Cut the first stalks' })).toBeVisible();
  // let the opening camera move settle, so tiles stay where they are found
  await page.waitForTimeout(3000);

  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await page.getByRole('button', { name: /^Panel press/ }).click();
  await page.keyboard.press('KeyR');
  const at = await spot(page, 3, 1);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('.panel h2')).toHaveText('Panel press');
  await page.getByRole('button', { name: 'Rotate' }).click();
  await page.getByRole('button', { name: 'High', exact: true }).click();
  expect(await page.evaluate(() => {
    const c = window.apoikia.colony;
    const b = c.buildings.find((x) => x.type === 'mill')!;
    return [c.connected(b), b.prio, b.rot];
  })).toEqual([true, 2, 2]);
  await page.screenshot({ path: 'test-results/build.png' });

  await page.keyboard.press('Digit3');
  await expect.poll(() => page.evaluate(() => window.apoikia.colony.has('mill')), { timeout: 60_000 }).toBe(true);
  await page.keyboard.press('Space');

  await page.keyboard.press('KeyF');
  await page.getByRole('button', { name: 'Lower' }).click();
  const dig = await spot(page, -5, 2);
  await page.mouse.click(dig.x, dig.y);
  expect(await page.evaluate(() => Object.keys(window.apoikia.colony.s.goals).length)).toBeGreaterThan(0);

  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyG');
  await page.getByRole('button', { name: 'Haul Stone earlier' }).click();
  await page.getByRole('button', { name: 'Raise stone target' }).click();
  expect(await page.evaluate(() => [window.apoikia.colony.s.order[2], window.apoikia.colony.s.target.stone])).toEqual(['stone', 40]);
  await page.screenshot({ path: 'test-results/goods.png' });

  await page.reload();
  await expect.poll(() => page.evaluate(() => window.apoikia?.colony.has('mill'))).toBe(true);
  expect(errors).toEqual([]);
});

test('turn the guide off, then start a sandbox and build at once', async ({ page }) => {
  await page.goto('/?seed=3');
  await page.getByRole('button', { name: 'Turn guide off' }).click();
  await expect(page.locator('.goal')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Build', exact: true })).toBeVisible();
  await expect(page.locator('.goal')).toHaveCount(0);

  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByLabel(/^Sandbox/).check();
  await page.screenshot({ path: 'test-results/menu.png' });
  await page.locator('#seed').fill('7');
  await page.getByRole('button', { name: 'Land on a new shard' }).click();
  await page.getByRole('button', { name: 'Leave this colony' }).click();
  await expect(page.locator('.stats')).toContainText('Sandbox');
  await page.waitForTimeout(3000);

  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await page.getByRole('button', { name: /^Panel press/ }).click();
  const at = await spot(page, 3, 1);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => page.evaluate(() => window.apoikia.colony.has('mill'))).toBe(true);
  await page.keyboard.press('KeyG');
  await page.getByRole('button', { name: 'Add 50 of everything' }).click();
  await page.screenshot({ path: 'test-results/sandbox.png' });
});

test('drag a building out of the menu, by mouse and by touch, and drag a road', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, hasTouch: true });
  const page = await context.newPage();
  await page.goto('/?seed=3');
  await expect(page.getByRole('button', { name: 'Build', exact: true })).toBeVisible();
  await page.waitForTimeout(3000);
  const count = (type: string) => page.evaluate((t) => window.apoikia.colony.buildings.filter((b) => b.type === t).length, type);
  const card = async (name: RegExp) => {
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    const box = (await page.getByRole('button', { name }).boundingBox())!;
    return { x: box.x + 40, y: box.y + 20 };
  };

  const to = await spot(page, 4, 2);
  const mill = await card(/^Panel press/);
  await page.mouse.move(mill.x, mill.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y - 40, { steps: 4 });
  await page.screenshot({ path: 'test-results/drag.png' });
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  expect(await count('mill')).toBe(1);
  await expect(page.locator('.sheet')).toHaveCount(0);

  await page.keyboard.press('Escape');
  const there = await spot(page, -7, 2);
  const nursery = await card(/^Stalk nursery/);
  const touch = await context.newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  await send('touchStart', nursery);
  // the building floats above the finger
  for (const k of [0.3, 0.6, 1]) await send('touchMove', { x: nursery.x + (there.x - nursery.x) * k, y: nursery.y + (there.y + 56 - nursery.y) * k });
  await send('touchEnd');
  await expect.poll(() => count('nursery')).toBe(1);

  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyR');
  const before = await page.evaluate(() => Object.keys(window.apoikia.colony.s.segs).length);
  const a = await spot(page, -3, 5), b = await spot(page, 1, 6);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => Object.keys(window.apoikia.colony.s.segs).length)).toBeGreaterThan(before);
  await context.close();
});

for (const [name, width, height] of [['upright', 360, 640], ['sideways', 740, 360]] as const)
  test(`phone ${name}: everything fits and most of the screen is map`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto('/?seed=3');
    const button = (label: string) => page.getByRole('button', { name: label, exact: true });
    await expect(button('Build')).toBeVisible();
    /** share of the screen under the interface, and buttons that stick out of it */
    const layout = () => page.evaluate(() => {
      const boxes = [...document.querySelectorAll('.top > *, .goal, .dock > div, .panel')].map((e) => e.getBoundingClientRect());
      const out = [...document.querySelectorAll('.tools button, .options button, .sheet button, .speed button, .panel .close')]
        .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth || r.bottom > innerHeight); });
      return { covered: boxes.reduce((a, r) => a + r.width * r.height, 0) / (innerWidth * innerHeight), out: out.map((e) => e.textContent) };
    });
    const idle = await layout();
    expect(idle.out).toEqual([]);
    expect(idle.covered).toBeLessThan(0.2);

    await button('Build').tap();
    expect((await layout()).out).toEqual([]);
    await button('Terraform').tap();
    expect((await layout()).out).toEqual([]);
    await button('Change speed').tap();
    expect(await page.evaluate(() => window.apoikia.speed)).toBe(2);
    await button('Show goal').tap();
    await expect(page.locator('.goal p')).toBeVisible();
    await button('Menu').tap();
    await expect(page.locator('.panel')).toBeVisible();
    expect((await layout()).out).toEqual([]);
    await context.close();
  });

test('without WebGL it says why and leaves the save alone', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('apoikia.save', 'kept');
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('needs WebGL');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeInViewport();
  await page.screenshot({ path: 'test-results/noview.png' });
  expect(await page.evaluate(() => localStorage.getItem('apoikia.save'))).toBe('kept');
});
