# NumerAI

A browser-based studio for building, inspecting, and executing dense neural networks by typing numbers. Enter each neuron's weights, then its bias, and press Enter for a new layer. The Chat view sends English messages through the selected network and decodes its real numerical outputs. Expand any reply to inspect the complete calculation. This is a chat-style interface, not an LLM: it does not understand language or use conversation history. A separate inspector provides supported commands, parameter editing, and every intermediate calculation. MIT licensed.

The local version requires no account, hosting, external AI service, or internet access at runtime. An optional Cloudflare Pages build lets mobile users open the studio in a browser; its calculations still run on their device. The text codec is deterministic and lossless; it does not understand or generate language. Random weights are not trained intelligence.

## Run from source

Install Node.js **22.12+ (22 or 24 LTS recommended)**, clone this repository, then run:

```bash
cd numerai
npm install
npm run dev
```

The server binds to your computer's loopback interface and automatically opens **http://localhost:4310** in your default browser. Press **Ctrl+C** in the terminal to close the server and release the port. If the port is occupied, NumerAI exits with a helpful message; it does not silently change ports.

```bash
npm run dev -- --port 4311
npm run dev -- --no-open
```

Use `NUMERAI_PORT` to set a default port. `--port` overrides it. `--help` lists the launcher options.

## Free hosted version for mobile browsers

NumerAI is deployed as a static site on [Cloudflare Pages](https://numerai-studio.pages.dev). The hosted build runs the same network engine and supported command interpreter inside each visitor's browser; it does not send messages or model calculations to a hosted API. Saved models use that browser's IndexedDB and stay on that device. Export a model as JSON to move it to another device. The regular local Node server and its disk-based model storage remain available.

The hosted version is currently deployed by direct upload. To publish updates, install the dependencies, authenticate Wrangler once, then run:

```bash
npx wrangler login
npm run deploy:pages
```

The deployment updates the `main` production branch at `numerai-studio.pages.dev`. GitHub pushes do not deploy automatically yet. Automatic deployment requires a separate Git-connected Pages project and granting Cloudflare access to the GitHub repository. The `pages` build mode selects browser-local execution and storage; `npm run dev` and `npm run build` continue to use the local Node server. CI builds and tests both versions.

## Production CLI and npm packaging

Build once, then start the same local studio:

```bash
npm run build
npm start
```

To use the requested `npx numerai` command against your **local checkout** before an npm release:

```bash
npm run build
npm link
npx numerai
```

`npm link` registers this checkout's CLI. Use `npm unlink --global numerai` to remove that link. To test the distributable without a global link:

```bash
npm pack
npm exec --yes --package ./numerai-0.1.0.tgz -- numerai
```

The package includes the compiled engine, server, browser interface, and example models. Production requires only runtime dependencies, not Vite, TypeScript, or Vitest. An unqualified `npx numerai` on another computer requires publication of the package to npm; preparing this repository does not publish it.

## Simple number builder

The default interface keeps model creation, Chat, and locally saved models in three views.

1. Enter a model name and choose the number size **before typing**. The mapping is **2 → 1 digit, 4 → 2 digits, 8 → 3 digits, 16 → 4 digits, 32 → 5 digits, 64 → 6 digits**. Size selects the number of decimal digits after `0.`; it does not claim to change the engine's floating-point storage type. There is no separate input-count setting.
2. Click **Start typing**. The simple builder starts with **4 inputs**. Enter four weights for the first neuron; the builder switches to bias automatically as soon as weight four is complete, then enter the bias. At size 8, type `500250375125` for weights `0.500`, `0.250`, `0.375`, and `0.125`, then type `100` for a `0.100` bias. Later neurons take one weight for each input from the previous layer, followed by their bias. Layer sizes grow as you enter neurons and are limited by the configured resource budget, not a fixed neuron count. Longer text runs in four-token windows. The advanced model editor and numerical engine remain dynamically sized.
3. Type only digits, without writing `0.`. Each complete group advances to the next number. Choose ReLU, sigmoid, tanh, or linear from the activation dropdown for the current layer. **Enter** starts a new layer only when every entered neuron has all its weights and a complete bias. Empty layers, incomplete numbers, and neurons missing a bias cannot advance.
4. Click **Save model locally** when the current layer is complete. If you have just started an empty next layer, **Save completed layers** explicitly saves the finished layers. A partially entered layer is never discarded by saving. The model becomes the real active engine model and is written to a local JSON file.
5. Open **Chat** and send an English message with **Enter** or **Send**. NumerAI encodes it, splits the token IDs into model-sized windows, runs each window through the network, rounds each output to the nearest integer, then converts it to a valid vocabulary ID. IDs below 1 become 1; IDs above the vocabulary limit wrap around to the start. For example, with a limit of 500, 501 becomes 1 and 1203 becomes 203. A short message is padded with trailing zeros. A long message runs through successive windows; only the final incomplete window is padded. No input token IDs are dropped. Each reply stays beside its prompt. Expand that reply to inspect the encoded input, each window, raw outputs, valid IDs, any ID adjustments, and every layer calculation. The expansion also contains a visual processing map, the model's actual network diagram, a worked neuron example for each visible layer, activation formulas, and a plain-language glossary. Messages are independent; previous chat turns are not added to the model input. Standalone encode/decode tools, plus copy and JSON export, are under a disclosure below the chat.

Chat text is stored in this browser so it survives reloads, and the latest 40 turns are retained. Calculation traces stay in page memory; expand a reloaded message for the explanation, then retry it to rebuild the trace with the current model. Interrupted sends can be retried. **Clear chat** removes the local transcript. Browser storage failures are shown in the chat.

Each chat turn is an independent model run. Earlier prompts are shown as a transcript only; they are not included as context. **Try a guided challenge** loads a short input and a target reply. The starter challenges use one token in and one token out, so use a model with a single output neuron. After each run, NumerAI compares the decoded output with the target exactly. A restore point keeps the model from before the latest model change in this browser; the restore button swaps between the current and previous model. Saved model files remain separate.

**Saved models** lists models stored in `~/.numerai/models`. They persist across browser reloads and server shutdowns. Use `--data-dir <directory>` or `NUMERAI_DATA_DIR` to choose another folder. The save location is visible in the Saved models view. Saved files wrap an ordinary version-1 model with its name, timestamp, identifier, and entry-size preference; the neural network model itself remains compatible with existing JSON imports and exports. Saving uses a temporary file followed by an atomic rename.

Unfinished builder drafts are stored in this browser's local storage and restored after reload, including partial numbers and missing biases. Recovery validates the draft against the active resource budgets. Storage failures show a notice; complete-model saves still use local files. The interface includes a recovery screen for unexpected render failures, clear connection errors, stale-request protection, and save/run guards. Draft recovery depends on browser storage being available and is separate from durable saved model files.

Each chat message runs the selected model. `chunkInputSequence` divides token IDs into fixed-width windows and zero-pads only incomplete windows. The model and its weights stay unchanged; every original token is included in one window. Windows execute independently, so the dense model does not carry context between windows or chat turns. Network outputs are rounded to the nearest integer. Output IDs below 1 are clamped to 1; IDs above the vocabulary size wrap with a 1-based counter, so `limit + 1` becomes 1. The reply therefore always decodes using vocabulary tokens. An adjustment notice and the expanded trace show the raw output, rounded ID, and final valid ID. The visual map shows text-to-token-to-network-to-reply stages, while the network diagram, worked examples, activation formulas, and glossary explain how the numbers flow through the model. This numeric normalization does not give the network language understanding. Standalone codec decoding remains strict and rejects unknown IDs. The **Execution** tab in the inspector remains available for entering an exact numerical vector.

### Vocabulary and text codec format

The codec is standalone TypeScript: `TextEncoder.encode(text)` returns token IDs and `TextDecoder.decode(ids)` reconstructs the exact original JavaScript string. The tokenizer groups letter/number words, whitespace runs, and punctuation. It preserves spelling and does not lowercase, trim, or normalize text. Empty text encodes to an empty sequence.

Vocabulary IDs are stable within version 1. The fixed `TEXT_VOCABULARY` list assigns IDs from 1 in list order; ID 0 is reserved. Unknown words and characters use a lossless fallback: each UTF-16 code unit maps to `0x110000 + codeUnit`. This covers punctuation, numbers, symbols, emoji, and all Unicode strings, including unpaired surrogate code units. Invalid IDs are rejected instead of guessed.

NumerAI exports IDs in this JSON format:

```json
{
  "format": "numerai-token-ids",
  "vocabularyVersion": 1,
  "ids": [42, 1, 109]
}
```

Token IDs are integer labels, not learned embeddings. The optional `lookupTokenEmbeddings` helper uses a caller-supplied ID-to-vector table; NumerAI does not train embeddings. The text interface executes variable-length ID sequences in model-sized windows, padding only an incomplete final window and preserving every token in order. The full text flow rounds network outputs to the nearest integer token IDs and shows known tokens around any unrecognized IDs, marking those values inline. Standalone decoding stays strict and accepts only exact valid IDs.

## Inspector and chat

Click **Open inspector & chat** to access the fuller studio at `/?studio=1`.

1. **Chat** interprets the supported commands below and updates the actual server model. Create a network, generate weights, run it, inspect its parameters, or request an explanation.
2. **Model** shows the current architecture and lets you edit the name, input count, layer sizes, activation functions, weights, and biases. Changes are drafts until you click **Apply changes**. Validation errors appear immediately. Apply or discard drafts before using chat, importing, loading examples, or running the model.
3. **Execution** accepts numerical input vectors and displays the final outputs, each multiplication, weighted sum, bias, pre-activation value, and activation result. The diagram shows the actual network and the most recent execution values. Hover connections for their weights. Large models use an explicitly labeled grouped architecture view and paginated editors and traces; all parameters and results remain intact and accessible. **Export full trace JSON** saves every intermediate calculation.
4. **Import JSON** loads a validated model file. **Export JSON** and the chat command **Save this model** download the current applied model with exact numerical parameters.

The local server stores one active model in memory, shared by browser tabs. Reloading the page reconnects to that model. Locally saved models persist on disk; the active session clears when the server stops. Concurrent requests carry revision numbers so stale writes fail explicitly. Parameter changes clear the previous execution trace. The inspector's Import/Export controls use the plain version-1 model format.

### Digits after `0.`

Select **Digits after 0.** in either the weight editor or Execution. Choose **1–12 digits per number** (default: 3), then type only the fractional digits. The cursor advances to the next number after each complete group. You can also paste a continuous digit stream into a field.

For example, with a group size of 3:

```text
123005800 → 0.123, 0.005, 0.800
```

Weights fill across a neuron row, then the next row in the selected layer. Press **Enter** to fill the completed layer and move to the next layer. On the final layer, Enter fills its weights. **Fill weights** fills without advancing. Click **Apply changes** to commit your edits to the server. Input digits run the network with **Enter** or **Run model**. Incomplete groups, non-digit input, and overflowing pastes cannot be submitted or advanced. Changing the group size starts a fresh entry. Use **Any number** for signed values or values outside `[0, 1)`. Biases use the ordinary numerical editor.

### Supported chat commands

Commands are case-insensitive and tolerate a final period. Type `help` in the studio for the command list. The interpreter recognizes these patterns; it does not understand arbitrary conversation.

```text
Create a neural network with 2 inputs, 3 hidden neurons, and 1 output.
Create a network with layers 2, 4, 3, 1.
Generate random weights.
Show me the weights.
Show me the biases.
Show me the architecture.
Change the activation function to ReLU.
Change layer 2 activation to sigmoid.
Run the model with inputs 0.5 and 0.8.
Explain how the output was calculated.
Add another hidden layer.
Add a hidden layer with 4 neurons.
Remove layer 2.
Save this model.
```

Replace the numerical values with your own. Inputs accept commas, spaces, or `and`, including negative and scientific notation. Layer numbers begin at **1**. An activation change without a layer number applies to **all layers**, including the output. New networks have zero parameters, tanh hidden layers, and a linear output. Random initialization uses uniform Xavier weights and zero biases. Adding a hidden layer inserts it before the output with tanh activation and zero parameters. Structural edits preserve overlapping weights and zero-fill new connections; they change the calculation.

### Dynamic architectures and resource safeguards

There are **no hardcoded architectural maximums** for input dimensions, layer count, neurons, or weights and biases. Dimensions are positive safe integers, and a network must have at least one output layer. Models can grow within the configured budgets and available system resources. Resource budgets are runtime policy, separate from the portable model file, and can be raised or lowered.

| Resource safeguard | Default | CLI option | Environment variable |
| --- | --- | --- | --- |
| Estimated model and trace memory | 128 MiB | `--max-memory-mb` | `NUMERAI_MAX_MEMORY_MB` |
| Weights plus biases | 1,000,000 | `--max-parameters` | `NUMERAI_MAX_PARAMETERS` |
| Forward execution deadline | 2,000 ms | `--execution-timeout-ms` | `NUMERAI_EXECUTION_TIMEOUT_MS` |
| Absolute numerical magnitude | Largest finite JS number | `--max-abs-value` | `NUMERAI_MAX_ABS_VALUE` |
| Model upload / API body | Smaller of 32 MiB or one-quarter of memory budget | `--max-request-mb` | `NUMERAI_MAX_REQUEST_MB` |

For example:

```bash
npm run dev -- --max-memory-mb 512 --max-parameters 4000000 --execution-timeout-ms 5000 --max-request-mb 64
npx numerai --max-memory-mb 256 --max-parameters 2000000 --max-abs-value 1e100
```

Before construction, import cloning, structural edits, or execution, the engine estimates parameter count and memory from the complete architecture. The estimate reserves 96 bytes per parameter, 256 bytes per input/neuron, and 1,024 bytes per layer to conservatively account for JS arrays/objects, cloned parameters, and product traces. This is an estimate, not an exact heap measurement. The local server also bounds the effective allocation budget to half of currently free system memory. Errors report the requirements and active budget; models are never silently truncated or changed to fit. Explicit user-requested resize operations retain overlapping parameters and zero-fill new connections.

Execution is one forward pass on your CPU, using finite JavaScript double-precision numbers. Deadline checks occur between layers and periodically during multiplication. A timeout or numerical error returns no partial trace. `NaN`, infinities, and arithmetic overflow are always rejected; `maxAbsValue` can impose a stricter bound on model parameters, inputs, and intermediate values. Increasing budgets does not guarantee that the host can allocate a model; JS runtime and available-memory constraints still apply. The application rejects an oversized API request before retaining its full body. Chat commands remain bounded to 2,000 characters, and fractional entry uses 1–12 digits per number.

Displayed values are rounded for readability; the engine and JSON retain their JavaScript values. Floats have the usual binary rounding behavior. There is no training loop, GPU, distributed computing, transformer implementation, cloud hosting, or mandatory API integration.

## Model format

The **version-1 format remains backward compatible** with all existing NumerAI examples. No resource-policy field is required or stored in a model, so imports cannot override your runtime budgets. [`model.schema.json`](model.schema.json) documents the dynamically sized format without architectural maximums. Each dense layer has one **weight row per destination neuron**, one **column per input to that layer**, and one bias per neuron. The engine additionally checks matching matrix dimensions, finite values, and resource requirements. The supported activations are `relu`, `sigmoid`, `tanh`, and `linear`.

```json
{
  "version": 1,
  "name": "Linear calculation: 2x + 3y + 1",
  "inputSize": 2,
  "layers": [
    {
      "weights": [[2, 3]],
      "biases": [1],
      "activation": "linear"
    }
  ]
}
```

Inputs `[0.5, 0.8]` produce `[4.4]`. The trace shows `2 × 0.5 + 3 × 0.8 = 3.4`, then `3.4 + 1 = 4.4`, followed by the linear activation.

Examples in [`examples/`](examples/): a 2 → 3 → 1 first experiment, the linear calculation above, and a hand-specified approximate XOR network. The studio's example selector loads the same files.

## Independent engine and optional adapters

The engine has no React, server, or browser dependencies:

```ts
import { createNetwork, forward } from 'numerai';

const model = createNetwork([2, 1]);
model.layers[0].weights = [[2, 3]];
model.layers[0].biases = [1];
const trace = forward(model, [0.5, 0.8]);
console.log(trace.outputs); // [4.4]
```

Pass a resource budget to the independent engine when needed:

```ts
import { createNetwork, forward, estimateArchitecture } from 'numerai';
const budget = { memoryBytes: 512 * 1024 * 1024, maxParameters: 4_000_000, executionTimeMs: 5000, maxAbsValue: 1e100 };
console.log(estimateArchitecture([128, 256, 128, 1]));
const model = createNetwork([128, 256, 128, 1], 'Larger experiment', budget);
const trace = forward(model, Array(128).fill(0.5), budget);
```

`parseModel`, validation, and structural editing functions also accept resource options. Omitted resource fields use defaults. `preflightArchitecture` returns an estimate or throws a clear budget error without allocating weights.

`src/commands/interpreter.ts` defines `CommandAdapter`, `CommandContext`, and `CommandResult`. `createStudio({ adapter })` accepts an optional alternative interpreter, synchronously or asynchronously. An LLM adapter can be implemented later behind this contract. No LLM provider is included or needed in this release. Model changes from an adapter still pass engine validation.

```text
src/engine/     model types, validation, forward pass, structural edits, digit entry, lossless text codec, and input chunking
src/commands/   supported local command interpreter and adapter contract
src/server/     loopback HTTP server, API state, browser-opening CLI
src/web/        React studio and architecture / execution visualization
tests/         numerical, text-codec, interpreter, API, launcher, and digit-entry UI tests
bin/           npm executable
examples/      portable JSON models
```

The server rejects foreign origins and hostnames, requires JSON for mutations, bounds request sizes, and serves all production assets locally. NumerAI does not listen on your LAN or send model parameters to external services.

## Tests and contributions

```bash
npm run check
npm run test:watch
```

Browser integration tests run against the compiled local server:

```bash
npm run build
npx playwright install chromium
npm run test:browser
```

On a computer with Microsoft Edge already installed, set `NUMERAI_BROWSER_CHANNEL=msedge` to use it instead of downloading Chromium. Browser tests verify real chat and numerical state, digit grouping and Enter navigation, JSON downloads/imports, resource rejection, and responsive layouts.

`check` runs TypeScript checks, builds production assets, and runs Vitest. GitHub Actions runs the same checks on Windows and Ubuntu using Node 22 and 24, plus npm packaging. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for development and contribution instructions.

Release maintainers should run `npm run check`, `npm audit`, and `npm pack`, publish the source to a public repository, add its URL to the package metadata, and then publish the npm package using their own authenticated npm account. No publishing credentials are bundled.
