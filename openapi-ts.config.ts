import { defineConfig } from '@hey-api/openapi-ts';

// `pnpm gen:api`: openapi.yaml is the source of truth. One copy, imported by the app and by the Worker
// (the Worker resolves zod from the root install; it only calls safeParse, so the two zod copies never mix).
export default defineConfig({
  input: 'openapi.yaml',
  output: { path: 'src/lib/api/generated', clean: true },
  plugins: [
    '@hey-api/typescript',
    { name: 'zod', compatibilityVersion: 4 },
    { name: '@hey-api/sdk', validator: false },
    '@hey-api/client-fetch',
  ],
});
