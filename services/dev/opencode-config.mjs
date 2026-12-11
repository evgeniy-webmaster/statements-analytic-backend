#!/usr/bin/env node
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PROVIDER_ID = 'default';
const PROVIDER_NAME = 'LLM Gateway';
const PROVIDER_PACKAGE = '@ai-sdk/openai-compatible';
const API_KEY_ENV = 'AI_DEV_LLM_GATEWAY_API_KEY';
const CONFIG_DIR = join(homedir(), '.config', 'opencode');
const CONFIG_PATH = join(CONFIG_DIR, 'opencode.jsonc');

function log(message) {
  console.log(`[opencode-config] ${message}`);
}

function parseModelNames(raw) {
  const names = raw
    .split(/[\s,]+/)
    .map((name) => name.trim())
    .filter((name) => name.length > 0);

  return [...new Set(names)];
}

async function main() {
  const gatewayUrl = (process.env.AI_DEV_LLM_GATEWAY_URL ?? '').trim();
  const modelNames = parseModelNames(process.env.AI_DEV_LLM_NAMES ?? '');
  const apiKey = (process.env.AI_DEV_LLM_GATEWAY_API_KEY ?? '').trim();

  if (gatewayUrl.length === 0 || modelNames.length === 0) {
    log(
      'AI_DEV_LLM_GATEWAY_URL and AI_DEV_LLM_NAMES are required; provider config was not generated',
    );
    return;
  }

  if (apiKey.length === 0) {
    log(`${API_KEY_ENV} is not set; requests will be sent without a key`);
  }

  const defaultModel = `${PROVIDER_ID}/${modelNames[0]}`;
  const models = Object.fromEntries(
    modelNames.map((name) => [
      name,
      {
        name,
        modalities: {
          input: ['text', 'image'],
          output: ['text'],
        },
      },
    ]),
  );
  const config = {
    $schema: 'https://opencode.ai/config.json',
    model: defaultModel,
    small_model: defaultModel,
    provider: {
      [PROVIDER_ID]: {
        name: PROVIDER_NAME,
        npm: PROVIDER_PACKAGE,
        ...(apiKey.length > 0 ? { env: [API_KEY_ENV] } : {}),
        options: {
          baseURL: gatewayUrl,
        },
        models,
      },
    },
  };

  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });

  const temporaryPath = `${CONFIG_PATH}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, {
    mode: 0o600,
  });
  await rename(temporaryPath, CONFIG_PATH);

  log(`wrote ${CONFIG_PATH} with ${modelNames.length} model(s); default ${defaultModel}`);
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  log(`failed to generate config: ${message}`);
}
