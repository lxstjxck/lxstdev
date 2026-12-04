import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const draft = {
  policyName: '[ФИО ОПЕРАТОРА]',
  policyLocation: 'Адрес — [АДРЕС ОПЕРАТОРА]',
  consentName: '[ФИО ОПЕРАТОРА]',
  consentLocation: 'адрес — [АДРЕС ОПЕРАТОРА]',
};
const local = resolve('src/data/operator.local.json');
const fields = Object.keys(draft) as (keyof typeof draft)[];

function readOperator(): typeof draft | undefined {
  if (!existsSync(local)) return undefined;
  try {
    const data = JSON.parse(readFileSync(local, 'utf8')) as Record<string, unknown>;
    if (fields.every(key => typeof data[key] === 'string' && data[key].trim())) {
      return Object.fromEntries(fields.map(key => [key, data[key]])) as typeof draft;
    }
  } catch {
    // Keep details from malformed local files out of build output.
  }
  throw new Error('Проверьте четыре поля в src/data/operator.local.json.');
}

const configured = readOperator();
export const operator = configured ?? draft;
export const hasOperatorDetails = Boolean(configured);
