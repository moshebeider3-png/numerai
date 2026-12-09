import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('simple entry enforces weights and bias, Enter creates a layer, and local saves persist', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Set up once' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Model name', exact: true }).fill('Simple browser test');
  await expect(page.getByRole('textbox', { name: 'Input numbers', exact: true })).toHaveCount(0);
  const numberSize = page.getByRole('combobox', { name: 'Number size', exact: true });
  await numberSize.selectOption('16');
  await expect(page.locator('.simple-help').first()).toContainText('16 means 4 digits per number');
  await numberSize.selectOption('32');
  await expect(page.locator('.simple-help').first()).toContainText('32 means 5 digits per number');
  await numberSize.selectOption('8');
  await page.getByRole('button', { name: 'Start typing →' }).click();
  await page.getByRole('textbox', { name: 'Weight and bias digits' }).click();
  await page.keyboard.type('500250');
  await expect.poll(async () => await page.evaluate(() => JSON.parse(localStorage.getItem('numerai-unfinished-model-v1') ?? '{}').digits)).toBe('500250');
  await page.reload();
  await expect(page.getByRole('status')).toContainText('Restored your unfinished model');
  await page.getByRole('textbox', { name: 'Weight and bias digits' }).click();
  await expect(page.getByRole('button', { name: 'Save model locally' })).toBeDisabled();
  await expect(page.locator('.simple-position strong')).toContainText('Weight 3 of 4');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('exactly 4 weights');
  await page.keyboard.type('375125');
  await expect(page.locator('.simple-position strong')).toHaveText('Bias');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('bias');
  await page.keyboard.type('100600300200100200100200300400300200300400500400');
  await page.keyboard.press('Enter');
  await expect(page.getByText('LAYER 2', { exact: true })).toBeVisible();
  await page.keyboard.type('600300200100');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('bias');
  await expect(page.getByText('LAYER 2', { exact: true })).toBeVisible();
  await page.keyboard.type('200');
  await page.getByLabel('Layer activation', { exact: true }).selectOption('linear');
  await page.screenshot({ path: 'test-results/simple-number-builder.png', fullPage: true });
  await page.getByRole('button', { name: 'Save model locally' }).click();
  await expect(page.getByRole('status')).toContainText('Saved “Simple browser test” on your computer.', { timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Chat', exact: true })).toHaveClass(/active/);
  const composer = page.getByRole('textbox', { name: 'Message to NumerAI' });
  await composer.fill('Hello!');
  await composer.press('Enter');
  await expect(page.locator('.chat-user')).toContainText('Hello!');
  await expect(page.locator('.chat-response')).toBeVisible();
  const traceDisclosure = page.locator('details.chat-calculation').first();
  await expect(traceDisclosure).not.toHaveAttribute('open', '');
  await traceDisclosure.locator('summary').first().click();
  await expect(traceDisclosure.getByText('Encoded input · 2 token IDs')).toBeVisible();
  await expect(traceDisclosure.getByRole('heading', { name: 'Calculation by layer' })).toBeVisible();
  await expect(traceDisclosure.locator('.trace-table')).toHaveCount(2);
  await expect(traceDisclosure.getByRole('region', { name: 'Message processing steps' })).toBeVisible();
  await expect(traceDisclosure.locator('.learning-layer-guide').first()).toContainText('a = max(0, z)');
  await expect(traceDisclosure.getByLabel('Worked example for layer 1')).toBeVisible();
  await traceDisclosure.locator('.learning-map > summary').click();
  await expect(traceDisclosure.getByRole('img', { name: 'Dense neural network with 4, 4, 1 neurons in successive layers' })).toBeVisible();
  await traceDisclosure.locator('.learning-glossary > summary').click();
  await expect(traceDisclosure.locator('.learning-equation')).toHaveText('z = Σ(wᵢ × xᵢ) + b');
  await composer.fill('How are you?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.chat-turn')).toHaveCount(2);
  const secondTrace = page.locator('details.chat-calculation').nth(1);
  await expect(secondTrace).not.toHaveAttribute('open', '');
  await secondTrace.locator(':scope > summary').click();
  await expect(secondTrace.getByRole('heading', { name: 'Calculation by layer' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.locator('.chat-turn')).toHaveCount(2);
  const state = await (await page.request.get('/api/state')).json();
  expect(state.model.inputSize).toBe(4);
  expect(state.model.layers[0]).toEqual({
    weights: [[.5, .25, .375, .125], [.6, .3, .2, .1], [.1, .2, .3, .4], [.2, .3, .4, .5]],
    biases: [.1, .2, .3, .4], activation: 'relu',
  });
  expect(state.model.layers[1]).toEqual({ weights: [[.6, .3, .2, .1]], biases: [.2], activation: 'linear' });
  expect(state.execution.inputs).toHaveLength(4);
  expect(state.execution.layers).toHaveLength(2);
  await page.screenshot({ path: 'test-results/simple-calculation-trace.png', fullPage: true });
  await page.reload();
  await page.getByRole('button', { name: /^Saved models/ }).click();
  await expect(page.getByRole('region', { name: 'Saved models' }).getByText('Simple browser test', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Load →' }).first().click();
  await expect(page.getByRole('heading', { name: 'Simple browser test' })).toBeVisible();
  await page.screenshot({ path: 'test-results/simple-studio.png', fullPage: true });
});

test('chat keeps standalone text encode and decode tools available', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  const original = 'Hello, world!\nCafé 42 😀';
  await page.locator('details.codec-standalone summary').click();
  await page.getByRole('textbox', { name: 'Text to encode' }).fill(original);
  await page.getByRole('button', { name: /Encode text/ }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export JSON' }).click();
  const download = await downloadPromise;
  const exportPath = await download.path();
  expect(exportPath).not.toBeNull();
  const exported = JSON.parse(await readFile(exportPath!, 'utf8'));
  expect(exported).toMatchObject({ format: 'numerai-token-ids', vocabularyVersion: 1 });
  await page.getByRole('button', { name: 'Decode IDs', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Decoded text' })).toHaveValue(original);
  await page.locator('#codec-ids').fill('1, 2');
  await expect(page.locator('#codec-decoded')).toHaveCount(0);
});

test('chat runs short and long messages through padded model-sized windows', async ({ page }) => {
  await page.goto('/');
  const stateBefore = await (await page.request.get('/api/state')).json();
  const model = stateBefore.model;
  expect(model.inputSize).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Message to NumerAI' });
  await composer.fill('hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const firstTrace = page.locator('details.chat-calculation').first();
  await firstTrace.locator(':scope > summary').click();
  await expect(firstTrace).toContainText(`Processed 1 token IDs in 1 window of ${model.inputSize} inputs.`);
  const paddingCount = model.inputSize - 1;
  await expect(firstTrace).toContainText(`Added ${paddingCount} trailing zero${paddingCount === 1 ? '' : 's'}.`);
  const shortRun = await (await page.request.get('/api/state')).json();
  expect(shortRun.execution.inputs).toHaveLength(model.inputSize);
  expect(shortRun.execution.inputs.at(-1)).toBe(0);

  const longMessage = 'q'.repeat(model.inputSize * 3 + 1);
  await composer.fill(longMessage);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const longTrace = page.locator('details.chat-calculation').nth(1);
  await longTrace.locator(':scope > summary').click();
  const encoded = (await longTrace.getByLabel('Encoded token IDs').textContent() ?? '').split(', ').filter(Boolean).map(Number);
  const expectedChunks = Math.ceil(encoded.length / model.inputSize);
  await expect(longTrace).toContainText(`Processed ${encoded.length} token IDs in ${expectedChunks} windows of ${model.inputSize} inputs.`);
  const windows = longTrace.locator('.chat-window-calculation');
  await expect(windows).toHaveCount(expectedChunks);
  await expect(windows.nth(1).locator('.trace-table:visible')).toHaveCount(model.layers.length);
  const longRun = await (await page.request.get('/api/state')).json();
  expect(longRun.execution.inputs).toHaveLength(model.inputSize);
});

test('chat wraps out-of-range network outputs into valid vocabulary IDs', async ({ page }) => {
  const state = await (await page.request.get('/api/state')).json();
  const applyResponse = await page.request.put('/api/model', { data: {
    revision: state.revision,
    model: { version: 1, name: 'Unknown token output', inputSize: 4, layers: [{ weights: [[0, 0, 0, 0], [0, 0, 0, 0]], biases: [740050, 7], activation: 'linear' }] },
  } });
  expect(applyResponse.ok(), await applyResponse.text()).toBe(true);
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message to NumerAI' }).fill('hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.chat-warning')).toHaveCount(0);
  await page.locator('details.chat-calculation > summary').click();
  await expect(page.locator('.chat-warning').first()).toContainText('1 network value was converted');
  await expect(page.locator('.chat-response')).not.toContainText('⟦740050⟧');
  const allTokenIds = await page.getByLabel('All valid output token IDs').textContent();
  const ids = (allTokenIds ?? '').replace(/^\[|\]$/g, '').split(', ').map(Number);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBeGreaterThanOrEqual(1);
  await expect(page.locator('.chat-warning').first()).toContainText(`740050 → ${ids[0]}`);
  expect(ids[1]).toBe(7);
  await expect(page.getByLabel('Output ID adjustments')).toContainText(`740050 → 740050 → ${ids[0]}`);
  await expect(page.locator('.chat-response')).toContainText('!');
  await expect(page.getByRole('heading', { name: 'Calculation by layer' })).toBeVisible();
});

test('chat lets a failed message retry without duplicating the conversation turn', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  let failOnce = true;
  await page.route('**/api/execute-batch', async route => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary network interruption.' }) });
    } else await route.continue();
  });
  const composer = page.getByRole('textbox', { name: 'Message to NumerAI' });
  await composer.fill('hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const turn = page.locator('.chat-turn');
  await expect(page.getByRole('alert').first()).toContainText('Temporary network interruption.');
  await expect(turn.locator('.chat-error')).toContainText('Temporary network interruption.');
  await turn.getByRole('button', { name: 'Retry with current model' }).click();
  await expect(page.locator('.chat-response')).toBeVisible();
  await expect(page.locator('.chat-turn')).toHaveCount(1);
  await page.unroute('**/api/execute-batch');
});

test('simple builder cannot accept non-digits or finish a partially entered number', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start typing →' }).click();
  await page.getByRole('textbox', { name: 'Weight and bias digits' }).click();
  await page.keyboard.type('12');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('3 digits');
  await page.keyboard.type('x');
  await expect(page.getByRole('alert')).toContainText('digits 0–9');
  await expect(page.getByRole('textbox', { name: 'Weight and bias digits' })).toHaveValue('12');
  await expect(page.getByRole('button', { name: 'Save model locally' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Weight and bias digits' }).fill('');
  await page.keyboard.type('123456789012');
  await expect(page.locator('.simple-position strong')).toHaveText('Bias');
  await page.keyboard.type('3');
  await expect(page.locator('.simple-digit-count')).toHaveText('1/3');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/simple-studio-mobile.png', fullPage: true });
});

test('chat history survives reload, explains independent turns, and clears locally', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.locator('.chat-independence-note')).toContainText('Earlier chat turns are shown for reference, but they are not fed into the network as context.');
  await page.locator('.chat-challenges > summary').click();
  await page.getByRole('button', { name: /Return a greeting/ }).click();
  await expect(page.getByRole('textbox', { name: 'Message to NumerAI' })).toHaveValue('hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.chat-response')).toBeVisible();
  await expect(page.locator('.chat-challenge-outcome')).toContainText('Goal: “hi”');
  await expect(page.locator('.chat-history-notice')).toContainText('Chat is saved on this device');

  await page.reload();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.locator('.chat-turn')).toHaveCount(1);
  await expect(page.locator('.chat-response')).toBeVisible();
  await page.locator('.archived-calculation > summary').click();
  await expect(page.locator('.archived-calculation')).toContainText('Calculation traces are kept only for the current page session');

  await page.getByRole('button', { name: 'Clear chat' }).click();
  await expect(page.locator('.chat-turn')).toHaveCount(0);
  await expect.poll(async () => await page.evaluate(() => JSON.parse(localStorage.getItem('numerai-chat-history-v1') ?? '{}').turns)).toEqual([]);
  await page.reload();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.locator('.chat-turn')).toHaveCount(0);
});

test('model changes keep a local restore point that can be toggled', async ({ page }) => {
  await page.goto('/');
  const original = await (await page.request.get('/api/state')).json();
  await page.getByRole('textbox', { name: 'Model name', exact: true }).fill('Restore point test');
  await page.getByRole('button', { name: /Start typing/ }).click();
  await page.getByRole('textbox', { name: 'Weight and bias digits' }).click();
  await page.keyboard.type('100200300400');
  await expect(page.locator('.simple-position strong')).toHaveText('Bias');
  await page.keyboard.type('500');
  await page.getByRole('button', { name: 'Save model locally' }).click();
  await expect(page.getByRole('heading', { name: 'Restore point test' })).toBeVisible();
  await page.getByRole('button', { name: /Restore/ }).click();
  await expect(page.getByRole('heading', { name: original.model.name })).toBeVisible();
  expect((await (await page.request.get('/api/state')).json()).model).toEqual(original.model);
  await page.getByRole('button', { name: /Restore/ }).click();
  await expect(page.getByRole('heading', { name: 'Restore point test' })).toBeVisible();
});

test('simple builder allows a hidden layer wider than four neurons', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Model name', exact: true }).fill('Wide hidden layer');
  await page.getByRole('button', { name: /Start typing/ }).click();
  await page.getByRole('textbox', { name: 'Weight and bias digits' }).click();
  await page.keyboard.type('100'.repeat(25));
  await expect(page.locator('.simple-completion')).toContainText('5 complete neurons');
  await page.keyboard.press('Enter');
  await expect(page.getByText('LAYER 2', { exact: true })).toBeVisible();
  await expect(page.locator('.simple-position strong')).toHaveText('Weight 1 of 5');
  await expect(page.getByRole('textbox', { name: 'Weight and bias digits' })).toBeFocused();
  await page.keyboard.type('100'.repeat(6));
  await page.getByRole('button', { name: 'Save model locally' }).click();

  const model = (await (await page.request.get('/api/state')).json()).model;
  expect(model.layers[0].weights).toHaveLength(5);
  expect(model.layers[1].weights).toEqual([[.1, .1, .1, .1, .1]]);
});
