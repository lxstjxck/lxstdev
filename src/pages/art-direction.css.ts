import type { APIRoute } from 'astro';
import { resolveField } from '../data/resolve-art';

export const GET: APIRoute = () => {
  const field = resolveField();
  return new Response(`:root{--art-field:${field ? `url("${field}")` : 'none'}}`, {
    headers: { 'Content-Type': 'text/css; charset=utf-8' }
  });
};
