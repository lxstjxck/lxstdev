type Placement = readonly [x: number, y: number, scale: number];

export interface ArtSlot {
  id: string;
  path: string;
  format: 'webp' | 'svg' | 'png';
  width: number;
  height: number;
  purpose: string;
  layer: number;
  fallback?: string;
  desktop?: Placement;
  mobile?: Placement;
  motion?: readonly [duration: number, phase: number, angle: number];
  rotation?: number;
}

function slot(id: string, path: ArtSlot['path'], width: number, height: number, purpose: string, layer: number, options: Partial<ArtSlot> = {}): ArtSlot {
  return { id, path: '/art/' + path, format: 'webp', width, height, purpose, layer, ...options };
}

export const sharedArt = [
  slot('field', 'backgrounds/field.webp', 1920, 1080, 'Collage', -1, { fallback: '/art/underground-field.svg' }),
  ...([
    { desktop: [52, 48, 1.4], mobile: [45, 50, 1.6], motion: [19, 0, 8], rotation: -15 },
    { desktop: [48, 50, 1.4], mobile: [49, 50, 1.5], motion: [23, -7, 12], rotation: 92 },
    { desktop: [50, 51, 1.4], mobile: [47, 51, 1.55], motion: [17, -11, -9], rotation: 177 }
  ] satisfies Partial<ArtSlot>[]).map((placement, index) => slot('rear-wire-' + index, 'backgrounds/rear-wire.webp', 1600, 900, 'Rear wire', 0,
    { ...placement, fallback: '/art/placeholders/rear-wire.svg' }
  )),
  slot('front-wire', 'foreground/front-wire.webp', 1600, 900, 'Foreground wire', 2, {
    fallback: '/art/placeholders/front-wire.svg', desktop: [50, 48, 1.06], mobile: [54, 60, 1.15], motion: [17, -3, 5]
  }),
  slot('print', 'textures/print.webp', 1200, 680, 'Scene and hover texture', 0, { fallback: '/art/grunge.svg' }),
  slot('mark', 'brand/lx-mark.webp', 256, 256, 'LX monogram', 3, { fallback: '/art/lx-mark.svg', motion: [12, -5, 4] })
];

export function sceneArt(id: string) {
  return {
    artwork: slot(id + '-art', 'stages/' + id + '.webp', 1440, 1000, 'Scene artwork', 1),
    title: slot(id + '-title', 'wordmarks/' + id + '.webp', 1200, 450, 'Display title', 2),
    thumbnail: slot(id + '-thumb', 'thumbnails/' + id + '.webp', 440, 180, 'Scene selector', 1)
  };
}
