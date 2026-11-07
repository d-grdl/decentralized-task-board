import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { BoardView } from '../src/model/types'
import { Instance } from './instances'

async function createBoard(page: Page, name: string) {
  await page.getByRole('button', { name: 'Create a board' }).click()
  await page.getByLabel('Board name').fill(name)
  await page.getByLabel('Description').fill('Release checklist, open work, and peer review.')
  await page.getByRole('button', { name: 'Save board' }).click()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
}

async function addTask(page: Page, title: string, column = 'To do', priority = 'Medium') {
  await page
    .getByRole('region', { name: column, exact: true })
    .getByRole('button', { name: 'Add task' })
    .click()
  await page.getByLabel('Title', { exact: true }).fill(title)
  await page.getByRole('combobox', { name: 'Priority', exact: true }).selectOption(priority)
  await page.getByRole('dialog').getByRole('button', { name: 'Add task', exact: true }).click()
  await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible()
}

async function invite(owner: Page, target: string, address: string) {
  await owner.getByRole('button', { name: 'Share', exact: true }).click()
  await owner.getByLabel('Invitee peer ID').fill(target)
  await owner.getByLabel('Your reachable multiaddress').fill(address)
  await owner.getByRole('button', { name: 'Create invitation' }).click()
  const value = await owner.getByRole('textbox', { name: 'Invitation', exact: true }).inputValue()
  await owner.getByRole('button', { name: 'Close dialog' }).click()
  return value
}

async function join(page: Page, value: string) {
  await page.getByRole('button', { name: 'Import invitation', exact: true }).first().click()
  await page.getByLabel('Invitation JSON').fill(value)
  await page.getByRole('button', { name: 'Join board' }).click()
}

async function snapshot(page: Page) {
  await page.getByRole('button', { name: 'Board settings', exact: true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export readable JSON' }).click()
  const download = await pending
  const file = await download.path()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  const { board } = JSON.parse(await readFile(file, 'utf8')) as { board: BoardView }
  return board
}

async function converge(left: Page, right: Page) {
  await expect
    .poll(
      async () => {
        const [a, b] = await Promise.all([snapshot(left), snapshot(right)])
        return JSON.stringify(a) === JSON.stringify(b)
      },
      { timeout: 22_000, intervals: [600, 1000] },
    )
    .toBe(true)
}

async function comment(page: Page, text: string) {
  await page.getByLabel('New comment').fill(text)
  await page.getByRole('button', { name: 'Post comment' }).click()
}

test('three independent instances converge through offline edits, forwarding, and restart', async ({
  browser,
}) => {
  const [a, b, c] = await Promise.all([Instance.create(), Instance.create(), Instance.create()])
  const contexts = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()])
  const [pa, pb, pc] = await Promise.all(contexts.map((context) => context.newPage()))
  const title = 'Release operations'
  const task = 'Review release checklist'
  try {
    await Promise.all([a.start(), b.start(), c.start()])
    await Promise.all([pa.goto(a.url), pb.goto(b.url), pc.goto(c.url)])
    const [sa, sb, sc] = await Promise.all([a.status(), b.status(), c.status()])
    expect(new Set([sa.id, sb.id, sc.id]).size).toBe(3)
    await createBoard(pa, title)
    await addTask(pa, task, 'To do', 'High')
    await pa.getByRole('button', { name: task, exact: true }).click()
    for (const item of ['Check migrations', 'Notify team']) {
      await pa.getByLabel('New checklist item').fill(item)
      await pa.getByRole('button', { name: 'Add checklist item' }).click()
    }
    await pa.getByRole('button', { name: 'Close dialog' }).click()

    const forB = await invite(pa, sb.id, sa.addresses[0])
    await expect(c.api('invitations', 'POST', JSON.parse(forB))).rejects.toThrow(/access denied/i)
    await join(pb, forB)
    await expect(pb.getByRole('heading', { name: title })).toBeVisible()
    await Promise.all([
      pa.getByRole('button', { name: task, exact: true }).click(),
      pb.getByRole('button', { name: task, exact: true }).click(),
    ])
    await Promise.all([
      pa.getByRole('combobox', { name: 'Column', exact: true }).selectOption({ label: 'In progress' }),
      pb.getByRole('combobox', { name: 'Column', exact: true }).selectOption({ label: 'Review' }),
    ])
    await Promise.all([
      (async () => {
        await pa.getByLabel('Title', { exact: true }).fill('Owner title')
        await pa.getByLabel('Description', { exact: true }).fill('Verify the signed release.')
        await pa.getByLabel('Complete Check migrations').check()
      })(),
      (async () => {
        await pb.getByLabel('Title', { exact: true }).fill('Participant title')
        await pb.getByRole('combobox', { name: 'Priority', exact: true }).selectOption('Urgent')
        await pb.getByLabel('Complete Notify team').check()
      })(),
    ])
    await Promise.all([comment(pa, 'Owner review'), comment(pb, 'Participant review')])
    await Promise.all([
      pa.getByRole('button', { name: 'Save task' }).click(),
      pb.getByRole('button', { name: 'Save task' }).click(),
    ])
    await expect.poll(async () => (await snapshot(pa)).tasks[0].comments.length).toBe(2)
    await converge(pa, pb)
    const combined = (await snapshot(pa)).tasks[0]
    expect(combined.checklist.every((item) => item.done)).toBe(true)
    expect(combined.priority).toBe('Urgent')
    expect(combined.description).toBe('Verify the signed release.')
    expect(['Owner title', 'Participant title']).toContain(combined.title)

    await pb.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await b.stop()
    await expect(pb.getByRole('button', { name: 'Local service offline' })).toBeVisible()
    await Promise.all([
      addTask(pa, 'Owner partition change', 'Review'),
      addTask(pb, 'Offline browser edit', 'In progress', 'High'),
    ])
    await expect(pb.getByRole('button', { name: 'Browser ready' })).toBeVisible()
    await pb.reload()
    await expect(pb.getByRole('button', { name: 'Offline browser edit', exact: true })).toBeVisible()
    await b.start()
    expect((await b.status()).id).toBe(sb.id)
    await expect(pa.getByRole('button', { name: 'Offline browser edit', exact: true })).toBeVisible()
    await expect(pb.getByRole('button', { name: 'Owner partition change', exact: true })).toBeVisible()
    await converge(pa, pb)

    const forC = await invite(pa, sc.id, sa.addresses[0])
    await join(pc, forC)
    await expect(pc.getByRole('button', { name: 'Offline browser edit', exact: true })).toBeVisible()
    await converge(pa, pc)
    await c.api('peers', 'PUT', { address: sb.addresses[0], name: 'Peer B' })
    await a.stop()
    await Promise.all([addTask(pb, 'Forwarded by B', 'To do'), addTask(pc, 'Forwarded by C', 'Done', 'Low')])
    await expect(pb.getByRole('button', { name: 'Forwarded by C', exact: true })).toBeVisible()
    await expect(pc.getByRole('button', { name: 'Forwarded by B', exact: true })).toBeVisible()
    await converge(pb, pc)
    await a.start()
    expect((await a.status()).id).toBe(sa.id)
    await expect(pa.getByRole('button', { name: 'Forwarded by C', exact: true })).toBeVisible({
      timeout: 30_000,
    })
    await converge(pa, pb)
    await converge(pa, pc)
    expect((await snapshot(pa)).tasks).toHaveLength(5)
    if (process.env.DTB_SCREENSHOT)
      await pa.screenshot({ path: process.env.DTB_SCREENSHOT, animations: 'disabled' })
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
    await Promise.all([a.destroy(), b.destroy(), c.destroy()])
  }
})

test('pointer drag, keyboard drag, search, archive, and portable copy work in the browser', async ({
  browser,
}) => {
  const password = randomUUID()
  const instance = await Instance.create(password)
  const context = await browser.newContext({
    httpCredentials: { username: 'admin', password },
    viewport: { width: 1520, height: 960 },
  })
  const page = await context.newPage()
  try {
    await instance.start()
    expect((await fetch(instance.url + '/api/session')).status).toBe(401)
    await page.goto(instance.url)
    await createBoard(page, 'Drag and recovery')
    await expect(page.getByRole('button', { name: 'Local service online', exact: true })).toBeVisible()
    await addTask(page, 'Drag this task', 'To do', 'High')
    await addTask(page, 'Keep this task', 'To do', 'Low')
    const grip = page.getByRole('button', { name: 'Move Drag this task' })
    const target = page.getByRole('region', { name: 'In progress', exact: true })
    const start = await grip.boundingBox()
    const end = await target.boundingBox()
    expect(start).toBeTruthy()
    expect(end).toBeTruthy()
    await page.mouse.move(start!.x + 7, start!.y + 7)
    await page.mouse.down()
    await page.mouse.move(end!.x + 70, end!.y + 85, { steps: 14 })
    await page.mouse.up()
    await expect(target.getByRole('button', { name: 'Drag this task', exact: true })).toBeVisible()

    const columnHandle = page.getByRole('button', { name: 'Reorder To do', exact: true })
    await columnHandle.focus()
    await page.keyboard.press('Space')
    await expect(columnHandle).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Space')
    await expect
      .poll(async () => (await snapshot(page)).columns.slice(0, 2).map((column) => column.title))
      .toEqual(['In progress', 'To do'])
    for (const [key, destination] of [
      ['ArrowRight', 'To do'],
      ['ArrowLeft', 'In progress'],
    ]) {
      const taskHandle = page.getByRole('button', { name: 'Move Drag this task', exact: true })
      await taskHandle.focus()
      await page.keyboard.press('Space')
      await expect(taskHandle).toHaveAttribute('aria-pressed', 'true')
      await page.keyboard.press(key)
      await page.keyboard.press('Space')
      await expect(
        page
          .getByRole('region', { name: destination, exact: true })
          .getByRole('button', { name: 'Drag this task', exact: true }),
      ).toBeVisible()
    }
    await page.getByLabel('Search tasks').fill('Keep')
    await expect(target.getByRole('button', { name: 'Drag this task', exact: true })).toHaveCount(0)
    await page.getByLabel('Search tasks').clear()
    await target.getByRole('button', { name: 'Drag this task', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click()
    await expect(target.getByRole('button', { name: 'Drag this task', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Archive', exact: true }).click()
    await expect(target.getByRole('button', { name: 'Drag this task', exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Board settings' }).click()
    const file = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export portable copy' }).click()
    const copy = await (await file).path()
    await page.getByRole('button', { name: 'Close dialog' }).click()
    await page.getByRole('button', { name: 'Import board copy', exact: true }).click()
    await page.getByLabel('Board copy file').setInputFiles(copy)
    await page.getByRole('dialog').getByRole('button', { name: 'Import board copy', exact: true }).click()
    await expect.poll(async () => (await instance.status()).boards.length).toBe(2)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const restored = await snapshot(page)
    expect(restored.tasks).toHaveLength(2)
    expect(restored.tasks.find((task) => task.title === 'Drag this task')?.archived).toBe(true)
  } finally {
    await context.close()
    await instance.destroy()
  }
})
