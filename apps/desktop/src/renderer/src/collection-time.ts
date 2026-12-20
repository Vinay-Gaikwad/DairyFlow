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
