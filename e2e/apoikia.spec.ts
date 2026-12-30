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
