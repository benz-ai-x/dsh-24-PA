import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/eval/*.eval.mjs'], fileParallelism: false },
});
