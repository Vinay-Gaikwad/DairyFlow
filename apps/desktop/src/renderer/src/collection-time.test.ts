import { describe, expect, it } from 'vitest';
import { displayTime12, parseTime12, shiftForTime } from './collection-time.js';

describe('collection clock helpers', () => {
  it('formats midnight and noon as 12-hour time and parses them back', () => {
    expect(displayTime12('00:00')).toBe('12:00 AM');
    expect(displayTime12('12:00')).toBe('12:00 PM');
    expect(parseTime12('12:00 AM')).toBe('00:00');
    expect(parseTime12('12:00 PM')).toBe('12:00');
    expect(parseTime12('5:07 pm')).toBe('17:07');
  });

  it('selects only the specified morning and evening windows', () => {
    expect(shiftForTime('04:59')).toBeNull();
    expect(shiftForTime('05:00')).toBe('MORNING');
    expect(shiftForTime('13:00')).toBe('MORNING');
    expect(shiftForTime('13:01')).toBeNull();
    expect(shiftForTime('14:59')).toBeNull();
    expect(shiftForTime('15:00')).toBe('EVENING');
    expect(shiftForTime('23:59')).toBe('EVENING');
  });

  it('rejects malformed manual clock values', () => {
    expect(parseTime12('13:00 PM')).toBeNull();
    expect(parseTime12('12:60 AM')).toBeNull();
    expect(shiftForTime('25:00')).toBeNull();
  });
});
