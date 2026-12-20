export { translateText, type UiLanguage } from './i18n';

export function generateReceiptNumber(input: {
  date: string;
  deviceId: string;
  sequence: number;
}): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date.replaceAll('-', '') : null;
  const device = input.deviceId.toLowerCase();
  const sequence = input.sequence;

  if (!date) throw new Error('Receipt date must use YYYY-MM-DD');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(device)) {
    throw new Error('Receipt device ID must be a UUID');
  }
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error('Receipt sequence must be a positive safe integer');
  }

  // Device UUID + a locally transactionally allocated sequence makes labels unique offline.
  return `DF-${date}-${device}-${String(sequence).padStart(8, '0')}`;
}

/** Human-facing receipt sequence; stored identifiers stay device-unique for offline sync. */
export function displayReceiptNumber(value: string): string {
  const match = /-(\d{8})$/.exec(value);
  return match ? String(Number(match[1])) : value;
}

export interface BillingRange {
  startsOn: string;
  endsOn: string;
}

export function billingPeriodForDate(isoDate: string): BillingRange {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new Error('Date must use YYYY-MM-DD');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error('Date is invalid');
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const startDay = day <= 10 ? 1 : day <= 20 ? 11 : 21;
  const endDay = day <= 10 ? 10 : day <= 20 ? 20 : lastDay;
  const format = (value: number) =>
    `${year}-${String(month).padStart(2, '0')}-${String(value).padStart(2, '0')}`;
  return { startsOn: format(startDay), endsOn: format(endDay) };
}

export function formatInr(amount: string, locale = 'en-IN'): string {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match) throw new Error('Amount must be a finite decimal with at most two places');
  const sign = match[1] ?? '';
  const whole = match[2];
  const fraction = match[3] ?? '';
  if (whole === undefined)
    throw new Error('Amount must be a finite decimal with at most two places');
  const grouped =
    whole.length <= 3
      ? whole
      : `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${whole.slice(-3)}`;
  const symbol =
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'INR' })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value ?? '₹';
  return `${sign}${symbol}${grouped}.${fraction.padEnd(2, '0')}`;
}

export function dairyLocalDate(date: Date = new Date(), timezone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function dairyLocalTime(
  date: Date = new Date(),
  timezone = 'Asia/Kolkata',
  includeSeconds = false,
): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' as const } : {}),
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  if (!values.hour || !values.minute) throw new Error('Unable to format the dairy local time');
  return `${values.hour}:${values.minute}${includeSeconds && values.second ? `:${values.second}` : ''}`;
}

/** Format the device's local wall clock for date and time inputs. */
export function systemLocalDateTime(date: Date = new Date()): { date: string; time: string } {
  if (!Number.isFinite(date.getTime())) throw new Error('Date and time must be valid');
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

export type CollectionShift = 'MORNING' | 'EVENING';

export function displayTime12(value: string): string {
  const [hourText = '00', minute = '00'] = value.split(':');
  const hour = Number(hourText);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return '';
  return `${String(hour % 12 || 12).padStart(2, '0')}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
}

export function parseTime12(value: string): string | null {
  const match = /^(\d{1,2}):([0-5]\d)\s*(AM|PM)$/i.exec(value.trim());
  if (!match) return null;
  const hour12 = Number(match[1]);
  if (hour12 < 1 || hour12 > 12) return null;
  const hour = (hour12 % 12) + (match[3]?.toUpperCase() === 'PM' ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${match[2]}`;
}

export function shiftForTime(value: string): CollectionShift | null {
  const [hourText = '0', minuteText = '0'] = value.split(':');
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const minuteOfDay = hour * 60 + minute;
  if (minuteOfDay >= 5 * 60 && minuteOfDay <= 13 * 60) return 'MORNING';
  if (minuteOfDay >= 15 * 60) return 'EVENING';
  return null;
}

export function formatDairyDateTime(value: string | Date, timezone = 'Asia/Kolkata'): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Date and time must be valid');
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

export function dairyDateTimeToUtc(date: string, time: string, timezone = 'Asia/Kolkata'): string {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time);
  if (!dateMatch || !timeMatch) throw new Error('Date and time must use ISO local formats');
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] ?? '0');
  const wallClock = Date.UTC(year, month - 1, day, hour, minute, second);
  const roundTrip = new Date(wallClock);
  if (
    roundTrip.getUTCFullYear() !== year ||
    roundTrip.getUTCMonth() !== month - 1 ||
    roundTrip.getUTCDate() !== day
  ) {
    throw new Error('Date is invalid');
  }

  let instant = wallClock;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(instant));
    const partValue = (type: string) => {
      const value = parts.find((part) => part.type === type)?.value;
      if (value === undefined) throw new Error('Unable to resolve the dairy timezone');
      return Number(value);
    };
    const representedWallClock = Date.UTC(
      partValue('year'),
      partValue('month') - 1,
      partValue('day'),
      partValue('hour'),
      partValue('minute'),
      partValue('second'),
    );
    const adjusted = wallClock - (representedWallClock - instant);
    if (adjusted === instant) break;
    instant = adjusted;
  }
  return new Date(instant).toISOString();
}
