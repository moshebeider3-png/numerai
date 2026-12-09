import { expect, test } from '@playwright/test';

test('hosted mobile page calculates in-browser and saves models on that device', async ({ page }) => {
  const apiRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?studio=1');
  await expect(page.getByText('Running in this browser')).toBeVisible();

  await page.getByRole('navigation', { name: 'Studio areas' }).getByRole('button', { name: 'chat' }).click();
  const command = page.getByRole('textbox', { name: 'Local command' });
  await command.fill('Run the model with inputs 0.5 and 0.8');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(page.locator('.message.assistant .message-text').last()).toContainText('Computed through 2 dense layers');

  const download = page.waitForEvent('download');
  await command.fill('Save this model');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(page.locator('.message.assistant .message-text').last()).toContainText('Saved this model in this browser');
  await download;

  await page.goto('/');
  await page.getByRole('button', { name: 'Saved models' }).click();
  await expect(page.getByRole('heading', { name: 'Saved on this device' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Saved models' }).getByText('First experiment', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(apiRequests).toEqual([]);
});
