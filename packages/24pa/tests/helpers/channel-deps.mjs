// Common channel test defaults. Tests that perform writes provide the ledger service.

export const makeBaseDeps = (over = {}) => ({
  repos: () => { throw new Error('not needed'); },
  config: () => { throw new Error('not needed'); },
  cli: () => ({ bin: 'missing-cli-bin', timeoutMs: 2000, source: 'config' }),
  notifyOwner: async () => {},
  external: { perform: (_id, invoke) => invoke() },
  ...over,
});
