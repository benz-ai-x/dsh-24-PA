import { vi } from 'vitest';
import { WSClient } from '@larksuiteoapi/node-sdk';
import { SdkFeishuTransport } from '../../lib/feishu.js';

// Capture the same dispatcher the WebSocket client would use, without connecting.
export async function sdkReceiver(onEvent) {
  const transport = new SdkFeishuTransport('cli_test_app', 'fixture-secret');
  const start = vi.spyOn(WSClient.prototype, 'start').mockResolvedValue(undefined);
  try {
    await transport.start(onEvent);
    const { eventDispatcher } = start.mock.calls[0][0];
    return (header, event) => eventDispatcher.invoke({ schema: '2.0', header, event }, { needCheck: false });
  } finally {
    start.mockRestore();
    await transport.close();
  }
}
