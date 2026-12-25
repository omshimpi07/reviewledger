import {test,expect} from '@playwright/test'
test('browser Back prompts before discarding an edited decision',async({page})=>{
  await page.goto('/')
  await page.getByText(/Explore Payment/).click()
  await page.locator('.row').nth(1).click()
  await expect(page.getByRole('heading',{name:/Implement payment/})).toBeVisible()
  await page.getByLabel('Rationale').fill('Uncommitted')
  const prompt=page.waitForEvent('dialog')
  await page.evaluate(()=>history.back())
  const dialog=await prompt
  expect(dialog.message()).toContain('Discard')
  await dialog.dismiss()
  await expect(page.getByLabel('Rationale')).toHaveValue('Uncommitted')
  await page.getByRole('button',{name:'Cancel'}).click()
})
