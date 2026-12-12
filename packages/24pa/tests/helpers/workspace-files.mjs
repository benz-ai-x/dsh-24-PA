import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileOperation, fileOperations } from '@deepseek-ai/dsh-util-file-operations';

// The same guarded operations as DSH's local provider. Tests use fresh directories
// and the runtime's serial gate. The real provider and sandbox run in Loader tests.
export function workspaceFiles(hooks = {}) {
  const cwd = process.cwd();
  return fileOperations(
    (request, signal) => fileOperation(request, { fs, path, platform: process.platform, cwd, hooks, signal }),
    { keyOf: real => real, pathOf: target => target.targetKey, cwd, basisMaxBytes: 0 },
  );
}
