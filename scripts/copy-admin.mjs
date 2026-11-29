import { cp } from 'node:fs/promises';

await cp(
  new URL('../apps/admin-web/dist/', import.meta.url),
  new URL('../dist/admin-web/', import.meta.url),
  { recursive: true },
);
