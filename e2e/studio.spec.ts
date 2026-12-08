import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const model = { version: 1, name: 'Browser experiment', inputSize: 2, layers: [
  { weights: [[.2, -.4], [.7, .1], [-.3, .8]], biases: [.1, -.2, .05], activation: 'tanh' },
  { weights: [[.6, -.5, .9]], biases: [.15], activation: 'sigmoid' },
] };
test.beforeEach(async ({ page, request }) => {
  const state = await (await request.get('/api/state')).json();
  expect((await request.put('/api/model', { data: { model, revision: state.revision } })).ok()).toBe(true);
  await page.goto('/?studio=1');
  await expect(page.getByText('Running locally')).toBeVisible();
});

test('chat creation, fractional weights, Enter, real execution, explanation, and JSON round-trip', async ({ page }, info) => {
  const command = page.getByRole('textbox', { name: 'Local command' });
  await command.fill('Create a network with layers 2, 1.');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(page.getByRole('heading', { name: '2 → 1 network' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Weight digits number 1 fractional digits', exact: true }).click();
  await page.keyboard.type('500250');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Apply changes' }).click();
  await expect(page.getByText('In sync', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '▷ Execution' }).click();
  await page.getByRole('textbox', { name: 'Input digits number 1 fractional digits', exact: true }).click();
  await page.keyboard.type('400800');
  await page.keyboard.press('Enter');
  await expect(page.locator('.output-values strong')).toHaveText('0.4');
  let state = await (await page.request.get('/api/state')).json();
  expect(state.model.layers[0].weights).toEqual([[.5, .25]]);
  expect(state.execution.inputs).toEqual([.4, .8]);
  expect(state.execution.outputs).toEqual([.4]);
  await command.fill('Explain how the output was calculated.');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(page.locator('.message-text').last()).toContainText('(0.4 × 0.5) + (0.8 × 0.25)');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '↓ Export JSON' }).click();
  const downloaded = await downloadPromise;
  const exported = info.outputPath('exported-model.json');
  await downloaded.saveAs(exported);
  expect(JSON.parse(await readFile(exported, 'utf8'))).toEqual(state.model);
  await page.getByLabel('Import model JSON file').setInputFiles(exported);
  await expect(page.locator('.empty-execution')).toBeVisible();
  state = await (await page.request.get('/api/state')).json();
  expect(state.execution).toBeNull();
  expect(state.model.layers[0].weights).toEqual([[.5, .25]]);
  await page.screenshot({ path: info.outputPath('studio-desktop.png'), fullPage: true });
});

test('Enter advances to the next layer and large architectures use real dimensions', async ({ page }, info) => {
  await page.getByRole('textbox', { name: 'Weight digits number 1 fractional digits', exact: true }).click();
  await page.keyboard.type('100200300400500600');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: /L2Output/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Apply changes' }).click();
  const command = page.getByRole('textbox', { name: 'Local command' });
  await command.fill('Create a neural network with 65 inputs, 70 hidden neurons, and 1 output.');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(page.locator('.architecture-overview')).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Input count', exact: true })).toHaveValue('65');
  await expect(page.getByRole('spinbutton', { name: 'Layer 1 neuron count', exact: true })).toHaveValue('70');
  const before = await (await page.request.get('/api/state')).json();
  await command.fill('Create a network with layers 1000000000, 1000000000.');
  await page.getByRole('button', { name: 'Send command' }).click();
  await expect(page.getByRole('alert')).toContainText('configured parameter budget');
  const after = await (await page.request.get('/api/state')).json();
  expect(after.model).toEqual(before.model);
  await page.screenshot({ path: info.outputPath('studio-large-model.png'), fullPage: true });
});

test('narrow layout keeps model, chat, and execution accessible without page overflow', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const navigation = page.getByRole('navigation', { name: 'Studio areas' });
  await expect(page.getByRole('heading', { name: 'Inside the network' })).toBeVisible();
  await navigation.getByRole('button', { name: 'chat', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Build with words.' })).toBeVisible();
  await navigation.getByRole('button', { name: 'execution', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Follow the numbers' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('studio-mobile.png'), fullPage: true });
});
