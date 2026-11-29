import { expect, test, type Locator } from '@playwright/test'

const fixture = '/e2e-fixtures/mention-groups-fixture.html?richMentions=0'
const firstPaste = 'a'.repeat(5001)
const secondPaste = 'b'.repeat(5001)

async function paste(input: Locator, text: string) {
    await input.evaluate((element, value) => {
        const clipboard = new DataTransfer()
        clipboard.setData('text/plain', value)
        element.dispatchEvent(new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: clipboard,
        }))
    }, text)
}

test('undoes and redoes long pastes alongside typing in the textarea', async ({ page }) => {
    await page.goto(fixture)
    const input = page.getByRole('textbox')
    const dialog = page.getByRole('dialog', { name: 'Long paste' })
    await input.fill('restored draft')
    await input.selectText()

    for (const text of [firstPaste, secondPaste]) {
        await paste(input, text)
        await dialog.getByRole('button', { name: 'Paste as text' }).click()
        await expect(input).toBeFocused()
        await expect(input).toHaveValue(text === firstPaste ? firstPaste : firstPaste + secondPaste)
    }

    await input.pressSequentially('xy')
    await expect(input).toHaveValue(firstPaste + secondPaste + 'xy')
    await input.press('Control+z')
    await expect(input).toHaveValue(firstPaste + secondPaste)
    await input.press('Control+z')
    await expect(input).toHaveValue(firstPaste)
    await input.press('Control+z')
    await expect(input).toHaveValue('restored draft')
    await input.press('Control+Shift+z')
    await expect(input).toHaveValue(firstPaste)
    await input.press('Control+Shift+z')
    await expect(input).toHaveValue(firstPaste + secondPaste)
    await input.press('Control+Shift+z')
    await expect(input).toHaveValue(firstPaste + secondPaste + 'xy')
})

test.describe('expanded touch composer', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

    test('shows the long-paste choices above the editor and can dismiss or confirm them', async ({ page }) => {
        await page.goto(fixture)
        await page.getByRole('button', { name: 'Expand message editor' }).tap()
        const input = page.getByRole('textbox')
        const dialog = page.getByRole('dialog', { name: 'Long paste' })
        await input.tap()
        await paste(input, firstPaste)

        await dialog.getByRole('button', { name: 'Close' }).tap()
        await expect(dialog).toBeHidden()
        await expect(input).toHaveValue('')

        await paste(input, firstPaste)
        await dialog.getByRole('button', { name: 'Paste as text' }).tap()
        await expect(dialog).toBeHidden()
        await expect(input).toHaveValue(firstPaste)
        await expect(page.getByRole('button', { name: 'Collapse message editor' })).toBeVisible()
    })
})
