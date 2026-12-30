import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import type { Detail } from '../shared.js'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function register(page: Page, name: string) {
  const email = `${randomUUID()}@example.org`
  const password = randomUUID()
  await page.goto('/')
  await button(page, 'Создать аккаунт').first().click()
  await page.getByLabel(/^Имя/).fill(name)
  await page.getByLabel(/^Электронная почта/).fill(email)
  await page.getByLabel(/^Пароль/).fill(password)
  await button(page, 'Зарегистрироваться').click()
  await expect(button(page, 'Профиль')).toBeVisible()
  return { email, password }
}

// Observe the real server response to the form submission, with no requests mocked.
async function submitOperation(page: Page, label: string, kind: 'payments' | 'expenses') {
  const pending = page.waitForResponse(response =>
    response.request().method() === 'POST' && response.url().endsWith('/' + kind))
  await button(page, label).click()
  const response = await pending
  expect(response.ok()).toBe(true)
  return await response.json() as Detail
}

test.describe('Телефон', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })

  test('Минск — перевод закрывает все долги и не увеличивает расходы', async ({ page }) => {
    await page.goto('/')
    await button(page, 'Попробовать демо').first().click()
    const body = page.locator('body')
    await expect(body).toContainText('Минск')
    await expect(body).toContainText(/13\s?500\s?₽/)
    await expect(body).toContainText(/2\s?000\s?₽/)
    for (const title of ['Ужин', 'Билеты', 'Такси']) await expect(body).toContainText(title)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    const mark = button(page, 'Отметить перевод')
    await mark.click()
    const data = await submitOperation(page, 'Подтвердить', 'payments')
    const byName = (name: string) => data.members.find(member => member.name === name)!.id
    expect(data.payments).toMatchObject([{ fromId: byName('Дима'), toId: byName('Петя'), amount: 200_000 }])
    expect(data.ledger.total).toBe(1_350_000)
    expect(data.ledger.balances.map(row => row.net)).toEqual([0, 0, 0])
    expect(data.ledger.transfers).toEqual([])
    await expect(mark).toHaveCount(0)
    await page.reload()
    await expect(body).toContainText(/13\s?500\s?₽/)
    await expect(body).toContainText(/2\s?000\s?₽/)
    await expect(mark).toHaveCount(0)
  })
})

test('Два аккаунта — приглашение, расход с нечётной копейкой, повторный вход', async ({ browser, page, baseURL }) => {
  const owner = await register(page, 'Оля')
  await button(page, 'Создать группу').first().click()
  await page.getByLabel(/^Название группы/).fill('Выходные')
  await button(page, 'Создать').click()
  await button(page, 'Пригласить').click()
  const link = page.locator('input[readonly]')
  await expect(link).toHaveValue(/#join=.+/)
  const invite = await link.inputValue()
  expect(new URL(invite).origin).toBe(baseURL)
  await page.keyboard.press('Escape')

  // Separate contexts ensure no session cookie is shared between the two friends.
  const guest = await browser.newPage({ baseURL, locale: 'ru-RU' })
  try {
    await register(guest, 'Миша')
    await guest.goto(invite)
    await button(guest, 'Вступить в группу').click()
    await expect(guest.locator('body')).toContainText('Выходные')
    await button(guest, 'Добавить расход').first().click()
    await guest.getByLabel(/^Название/).fill('Завтрак')
    await guest.getByLabel(/^Сумма/).fill('101,01')
    await button(guest, 'Еда').click()
    const data = await submitOperation(guest, 'Сохранить', 'expenses')
    expect(data.expenses).toMatchObject([{ title: 'Завтрак', amount: 10_101, mode: 'equal', category: 'Еда' }])
    expect(data.expenses[0].shares.map(s => s.amount)).toEqual([5051, 5050])
    await expect(guest.locator('body')).toContainText('Завтрак')
  } finally {
    await guest.close()
  }

  await page.reload()
  await expect(page.locator('body')).toContainText('Завтрак')
  await expect(page.locator('body')).toContainText(/50,51\s?₽/)
  await button(page, 'Профиль').click()
  await button(page, 'Выйти').click()
  await expect(page.locator('body')).not.toContainText('Завтрак')
  await button(page, 'Войти').first().click()
  await page.getByLabel(/^Электронная почта/).fill(owner.email)
  await page.getByLabel(/^Пароль/).fill(owner.password)
  await page.locator('form').getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.locator('body')).toContainText('Завтрак')
  await expect(button(page, 'Отметить перевод')).toBeVisible()
})
