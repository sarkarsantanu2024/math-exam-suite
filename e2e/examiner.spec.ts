import { expect, test } from '@playwright/test'; import { signIn } from './helpers';
test.use({ permissions: ['camera'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });
test('an examiner scans, checks and looks up results on a small phone', async ({ page }) => {
  test.skip(test.info().project.name !== 'phone'); await page.setViewportSize({ width: 375, height: 667 }); const bad: string[] = []; page.on('pageerror', (e) => bad.push(e.message)); await signIn(page, 'examiner1');
  const shot = (n: string) => page.screenshot({ path: `.data/shots/ex-${n}.png` }), bar = page.locator('.bottom'), wide = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await expect(bar.getByRole('link')).toHaveText(['Dashboard', 'Marks', 'Scan', 'Results', 'Reports']); await wide(); await shot('home');
  // one tap to the camera, one tap per page, and the answer comes back in the camera
  await bar.getByRole('link', { name: 'Scan' }).click(); const cam = page.getByRole('dialog', { name: 'Camera' }); await expect(cam).toBeVisible(); await page.waitForTimeout(1500); await expect(cam).toBeVisible(); await expect(page).toHaveURL(/mathscan\/scan$/); await shot('camera');
  await cam.getByRole('button', { name: 'Take picture' }).click(); await expect(cam.getByText('1 taken')).toBeVisible(); await expect(cam.getByText(/Take this page again|Not a sheet from this portal/)).toBeVisible({ timeout: 30000 }); await shot('camera-told'); await cam.getByRole('button', { name: 'Done' }).click(); await expect(cam).toHaveCount(0); await expect(page).toHaveURL(/mathscan\/scan$/); await wide(); await shot('scan');
  await page.getByText('Fix', { exact: true }).first().click(); await page.getByRole('button', { name: 'Throw away' }).click(); await page.locator('.x-ask').getByRole('button', { name: 'Throw away' }).click(); await expect(page.locator('.x-sheet')).toHaveCount(0);
  await bar.getByRole('link', { name: 'Scan' }).click(); await expect(cam).toBeVisible(); await page.goBack(); await expect(cam).toHaveCount(0); await expect(page).toHaveURL(/mathscan\/scan$/); // again from the same page, closed with Back
  await page.getByRole('link', { name: /^Check/ }).click(); const ans = page.getByLabel('What did the student write?'); await expect(ans).toBeVisible(); await page.waitForTimeout(600); await wide(); await shot('check'); await expect(ans).toHaveAttribute('inputmode', 'none');
  const save = (await page.getByRole('button', { name: 'Save, next' }).boundingBox())!; expect(await page.evaluate(() => scrollY)).toBe(0); expect(save.y + save.height).toBeLessThan((await bar.boundingBox())!.y - 14); // everything fits before any scrolling
  const pad = page.getByRole('group', { name: 'Number pad' }); for (const k of ['4', '2', '0', 'Delete', 'Minus']) await pad.getByRole('button', { name: k, exact: true }).click(); await expect(ans).toHaveValue('-42');
  for (const [l, n] of [['Marks', 'marks'], ['Results', 'results'], ['Reports', 'reports']] as const) { await bar.getByRole('link', { name: l }).click(); await expect(page).toHaveURL(new RegExp(n)); await expect(page.locator('.x-bar')).toHaveCount(0); await page.waitForTimeout(400); await wide(); await shot(n); }
  expect(bad).toEqual([]);
});
