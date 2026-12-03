import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { field } from './art-direction';

export function resolveField() {
  return existsSync(join(process.cwd(), 'public', field.path)) ? field.path : undefined;
}
