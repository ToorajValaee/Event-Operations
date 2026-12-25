import { toEnglishDigits, jalaliToGregorian, gregorianToJalali } from '../src/utils/shamsi.js';

export function normalizePhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let phone = toEnglishDigits(value).trim();
  if (phone.startsWith('+98')) phone = '0' + phone.slice(3);
  else if (phone.startsWith('0098')) phone = '0' + phone.slice(4);
  else if (phone.startsWith('98')) phone = '0' + phone.slice(2);
  return /^09[0-9]{9}$/.test(phone) ? phone : null;
}

export const textField = (value: unknown, max: number, required = false): boolean =>
  typeof value === 'string' && value.trim().length <= max && (!required || value.trim().length > 0);

export function validUrl(value: unknown, allowEmpty = true): boolean {
  if (typeof value !== 'string') return false;
  const url = value.trim();
  if (!url) return allowEmpty;
  if (url.length > 2048) return false;
  if (/^\/api\/files\/[a-zA-Z0-9._-]+$/.test(url)) return true;
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
}

export function validShamsi(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(toEnglishDigits(value).trim());
  if (!match) return false;
  const [,y,m,d] = match.map(Number);
  if (y < 1200 || y > 1600 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const {gy,gm,gd} = jalaliToGregorian(y,m,d);
  const date = new Date(Date.UTC(gy,gm-1,gd));
  const result = gregorianToJalali(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate());
  return result.jy === y && result.jm === m && result.jd === d;
}

export const REGISTRATION_STATUSES = ['pending','approved','rejected','revision_needed'] as const;
export const SPONSOR_STATUSES = ['pending','approved','rejected'] as const;
export const SPONSOR_TIERS = ['platinum','gold','silver','bronze','supporter'] as const;
export const validList = (value: unknown, max = 100): value is string[] =>
  Array.isArray(value) && value.length <= max && value.every(v => textField(v,255,true));
export const validDocuments = (value: unknown): boolean =>
  Array.isArray(value) && value.length <= 30 && value.every(d =>
    d && textField(d.name,255,true) && ['contract','license','id_card','other'].includes(d.type) &&
      (validUrl(d.url,false) || (typeof d.url === 'string' && /^\/api\/private-files\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(d.url))));

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
