import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const path = (...parts) => resolve(fileURLToPath(new URL('../', import.meta.url)), ...parts);
export const clients = resolve(process.env.LXST_CLIENTS_ROOT || path('../ClientSites'));

export async function json(file) {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
export async function save(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = file + '.' + process.pid + '.tmp';
  await writeFile(temporary, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
  await rename(temporary, file);
}
export async function walk(base) {
  const files = [];
  async function visit(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const file = join(folder, entry.name);
      if (entry.isDirectory()) await visit(file);
      if (entry.isFile()) files.push(relative(base, file).split(sep).join('/'));
      if (entry.isSymbolicLink()) throw new Error('В сборке есть символическая ссылка');
    }
  }
  await visit(base);
  return files.sort();
}
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const hash = files => sha(JSON.stringify(Object.keys(files).sort().map(key => [key, sha(files[key])])));
export const stamp = () => new Date().toISOString();
export const request = (url, options = {}) => fetch(url, { signal: AbortSignal.timeout(14000), redirect: 'error', ...options });
export const demo = value => /демонстрац|неофициальн|\bdemo\b/i.test(value);
export const robots = value => /\bnoindex\b/i.test(value) && /\bnofollow\b/i.test(value);

export function campaign(url, slug, kind) {
  if (!url) return '';
  const parsed = new URL(url);
  const portfolio = kind === 'project_card';
  for (const [key, value] of Object.entries({
    utm_source: portfolio ? 'lxst_dev' : 'whatsapp',
    utm_medium: portfolio ? 'portfolio' : 'outreach',
    utm_campaign: slug,
    utm_content: kind
  })) parsed.searchParams.set(key, value);
  return parsed.href;
}
export async function exportCsv(rows) {
  const grid = [['Проект','Категория','Локальный путь','Источник','Страницы','Сборка','Публикация','Обычная ссылка',
    'Pagey','Прежние ссылки','Первое обращение WhatsApp','Повторное обращение WhatsApp','Переход из портфолио','Скриншоты','Снимков сейчас','Найдено прежних снимков','Технологии','Команда сборки','Каталог сборки','Архивы','Дубли','Ограничения']];
  for (const row of rows) {
    const url = row.verifiedPublicUrl || '';
    grid.push([row.businessName || row.projectId, row.category, row.localPath, row.sourceUrl, row.pageCount, row.buildStatus,
      row.publicationStatus, url, row.pageyUrl, row.previousUrls.join(' | '),
      campaign(url, row.projectId, 'first_contact'), campaign(url, row.projectId, 'followup'),
      campaign(url, row.projectId, 'project_card'), row.screenshotStatus, row.screenshots?.length ?? 0,
      row.previousScreenshotPaths?.length ?? 0, row.technologies.join(' / '), row.buildCommand, row.buildDir,
      row.archivePaths.join(' | '), row.duplicateStatus, row.limitations.join(' | ')]);
  }
  const cell = value => {
    const text = String(value ?? '');
    const safe = /^[=+@\-\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  await save(path('artifacts/projects.csv'), '\ufeff' + grid.map(row => row.map(cell).join(';')).join('\r\n') + '\r\n');
}
