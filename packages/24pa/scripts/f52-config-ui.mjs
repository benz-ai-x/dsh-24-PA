// Real isolated dsh client; no production account or 8010 changes.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveUiSession } from './ui-session.mjs';
import { DEFAULT_CONFIG } from '../lib/config.js';

await serveUiSession('pa24-f52-ui', async ({ workspace, start }) => {
  await writeFile(join(workspace, 'AGENTS.md'), '# F52 isolated acceptance\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite', mode: 'demo', ownerOpenId: 'ou_f52_fixture', tts: { ...DEFAULT_CONFIG.tts, engine: 'volcengine', voice: 'zh_female_shuangkuaisisi_moon_bigtts' } }, null, 2) + '\n```\n');
  const host = await start({ PA24_PG_DSN: 'f52-fixture-env', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: 'http://127.0.0.1:9' });
  const ready = await host.waitUntil(s => s.workspace?.config);
  return { url: host.url, binding: ready.workspaceBinding };
}, process.env.PA24_F52_UI_STATE);
