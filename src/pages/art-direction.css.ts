import type { APIRoute } from 'astro';
import { sharedArt } from '../data/art-direction';
import { resolveArt } from '../data/resolve-art';

export const GET: APIRoute = () => {
  const styles = sharedArt.map(asset => {
    const [x, y, scale] = asset.desktop ?? [50, 50, 1];
    const [mx, my, mobileScale] = asset.mobile ?? [x, y, scale];
    const [duration, phase, angle] = asset.motion ?? [20, 0, 0];
    const rear = asset.id.match(/^rear-wire-(\d+)$/);
    const id = rear ? '--rear' : '--art-' + asset.id;
    const imageProperty = rear ? '--rear-image' : id;
    const properties = [
      `${imageProperty}:url("${resolveArt(asset)}")`, `${id}-depth:${asset.layer}`,
      `${id}-x:${x}%`, `${id}-y:${y}%`, `${id}-scale:${scale}`,
      `${id}-mx:${mx}%`, `${id}-my:${my}%`, `${id}-mobile-scale:${mobileScale}`,
      `${id}-duration:${duration}s`, `${id}-phase:${phase}s`, `${id}-angle:${angle}deg`
    ];
    if (asset.rotation !== undefined) properties.push(`${id}-rotation:${asset.rotation}deg`);
    const selector = rear ? '.lx-g59 .lx-cable-' + rear[1] : ':root';
    return `${selector}{${properties.join(';')}}`;
  });
  return new Response(styles.join('\n'), { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
};
