import { expect, test } from '@playwright/test'

test('sign up, ask, see the steps, approve, see the order', async ({ page }) => {
  const problems: string[] = []
  page.on('console', m => { if (m.type() === 'error' && !/40[14]/.test(m.text())) problems.push(m.text()) })
  const shot = (name: string) => page.screenshot({ path: `test-results/shots/${name}.png` })

  await page.goto('/')
  await shot('1-signup')
  await page.getByLabel('Email').fill('asha@example.com')
  await page.getByLabel(/^Password/).fill('correct horse')
  await page.getByLabel('City').selectOption('Pune')
  await page.getByLabel('Peanut').check()
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'What do you feel like eating?' })).toBeVisible()
  await shot('2-empty')

  await page.getByLabel('Message to Genie').fill('something spicy, no soy')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/^Found \d+ restaurants/)).toBeVisible()
  await expect(page.getByText('Shall I place this order?')).toBeVisible()
  await expect(page.getByLabel('Your bill')).toContainText('no soy')
  await shot('3-preview')

  await page.getByText(/^Found \d+ restaurants/).click()
  await expect(page.getByText('"min_spice": 3')).toBeVisible()

  await page.getByRole('button', { name: 'Yes, order' }).click()
  await expect(page.getByText('Ordered', { exact: true })).toBeVisible()
  await expect(page.getByText('Done! Your food')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Yes, order' })).toHaveCount(0)
  await shot('4-ordered')

  await expect(page.getByText('Accepted by the restaurant')).toBeVisible({ timeout: 25_000 }) // live, without a reload

  await page.reload()
  await expect(page.getByText('Ordered', { exact: true })).toBeVisible() // the chat survives a reload

  await page.getByRole('button', { name: 'Orders' }).click()
  await expect(page.getByRole('button', { name: 'Cancel order' })).toBeVisible()
  await shot('5-orders')
  await page.getByRole('button', { name: 'Cancel order' }).click()
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel order' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByLabel('Name of the app').fill('Cursor')
  await page.getByRole('button', { name: 'Create token' }).click()
  await expect(page.getByText('It is shown only once.')).toBeVisible()
  await shot('6-profile')

  await page.setViewportSize({ width: 375, height: 700 })
  await page.getByRole('button', { name: 'Chat' }).click()
  await page.getByRole('button', { name: /Show bill/ }).click()
  await shot('7-phone')
  const bill = await page.getByLabel('Empty bill').boundingBox()
  expect(bill!.x + bill!.width).toBeLessThanOrEqual(375)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  expect(problems).toEqual([])
})

test('a spoken sentence is sent once, when the speaker is done', async ({ page }) => {
  await page.addInitScript(() => {
    // Like Chrome: the guess so far arrives again and again, then the end.
    (window as any).SpeechRecognition = (window as any).webkitSpeechRecognition = class {
      onresult?: (e: object) => void
      onend?: () => void
      timers: number[] = []
      start() {
        [['I'], ['I want', ' to shower'], ['I want', 'I want a shawarma'], ['I want', ' a shawarma']].forEach((pieces, i) => this.timers.push(window.setTimeout(() => this.onresult?.({ results: pieces.map(transcript => [{ transcript }]) }), 300 * (i + 1))))
        this.timers.push(window.setTimeout(() => this.onend?.(), 1800))
      }
      stop() { this.timers.forEach(clearTimeout); this.onend?.() }
      abort() { this.stop() }
    }
  })
  await page.goto('/')
  await page.getByLabel('Email').fill('voice@example.com')
  await page.getByLabel(/^Password/).fill('correct horse')
  await page.getByLabel('City').selectOption('Pune')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('button', { name: 'Speak' }).click()
  await expect(page.getByLabel('Message to Genie')).toHaveValue('I want a shawarma') // the words show while speaking
  await expect(page.getByLabel('You', { exact: true })).toHaveText(['I want a shawarma'])
  await expect(page.getByLabel('Genie', { exact: true })).toHaveCount(1)
  await expect(page.getByLabel('You', { exact: true })).toHaveCount(1)
})
