import { test, expect } from '@playwright/test'

for (const width of [1366,320]) {
  test('project controls with simulated API at '+width, async ({page}, info) => {
    await page.setViewportSize({width,height:768})
    let rows: {id:string;name:string;revision:number}[] = []
    let conflict = true
    await page.route('**/api/v1/**', async route => {
      const req = route.request()
      if (req.url().endsWith('/workspace')) return route.fulfill({json:{data:{csrfToken:'fixture'}}})
      if (req.method()==='GET') return route.fulfill({json:{data:rows}})
      expect(req.headers()['x-csrf-token']).toBe('fixture')
      const body = req.postDataJSON()
      if (req.method()!=='POST') expect(body.expectedRevision).toBe(rows[0]?.revision)
      if (req.method()==='PATCH' && conflict) {
        conflict=false
        return route.fulfill({status:409,json:{}})
      }
      if (req.method()==='DELETE') {
        rows=[]
        return route.fulfill({status:204})
      }
      rows=[{...body,id:'fixture',revision:(body.expectedRevision ?? 0)+1}]
      return route.fulfill({json:{data:rows[0]}})
    })
    await page.goto('/projects')
    const click = (name:string) => page.getByRole('button',{name,exact:true}).click()
    await click('New project')
    const name = page.getByLabel('Project name')
    await name.fill('   ')
    await expect(page.getByText('Save project')).toBeDisabled()
    await name.fill('Payment Gateway')
    await click('Save project')
    await click('Edit Payment Gateway')
    await name.fill('Gateway review')
    await click('Save project')
    await expect(page.getByRole('alert')).toContainText('changed')
    await expect(name).toHaveValue('Gateway review')
    await page.screenshot({path:info.outputPath('conflict.png')})
    await page.keyboard.press('Escape')
    await click('Edit Payment Gateway')
    await name.fill('Gateway review')
    await click('Save project')
    await click('Delete Gateway review')
    await click('Cancel')
    await click('Delete Gateway review')
    await click('Delete project')
    await expect(page.getByText(/Create a project/)).toBeVisible()
    expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
