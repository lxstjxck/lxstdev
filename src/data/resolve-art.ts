import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtSlot } from './art-direction';

export function resolveArt(asset: ArtSlot): string | undefined {
  for (const path of [asset.path, asset.path.replace(/\.webp$/, '.png'), asset.path.replace(/\.webp$/, '.svg')]) {
    if (existsSync(join(process.cwd(), 'public', path))) return path;
  }
  return asset.fallback;
}
