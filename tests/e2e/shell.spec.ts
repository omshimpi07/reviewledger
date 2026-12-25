import { test, expect } from '@playwright/test'

for (const width of [1366, 320]) {
  test('production shell at ' + width, async ({ page, request }, info) => {
    await page.setViewportSize({ width, height:768 })
    await page.goto('/projects')
    await expect(page.getByRole('status')).toHaveText('API online')
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path:info.outputPath('shell.png') })
    expect((await request.get('/api/missing')).status()).toBe(404)
    await page.route('**/health', route => route.abort())
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('API unavailable')
    await page.unroute('**/health')
    await page.getByRole('button').click()
    await expect(page.getByRole('status')).toHaveText('API online')
  })
}
