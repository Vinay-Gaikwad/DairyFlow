import { describe, expect, it } from 'vitest';
import { collectionQuoteErrorMessage } from './collection-errors.js';

describe('collection quote error messages', () => {
  it('identifies the exact missing milk type and basis from Electron IPC errors', () => {
    expect(collectionQuoteErrorMessage(new Error(
      "Error invoking remote method 'dairyflow:local:collections:quote': Error: No active rate chart is available for BUFFALO milk using FAT",
    ))).toContain('No active Buffalo · FAT rate chart is published');
  });

  it('explains when the active chart has no row for the entered reading', () => {
    expect(collectionQuoteErrorMessage(new Error(
      "Error invoking remote method 'dairyflow:local:collections:quote': Error: No rate is configured for this FAT/SNF value",
    ))).toContain('no price for this FAT/SNF reading');
  });

  it('recommends restarting when IPC validation reports mismatched app code', () => {
    expect(collectionQuoteErrorMessage(new Error(
      "Error invoking remote method 'dairyflow:local:collections:quote': ZodError: invalid_type",
    ))).toContain('Restart DairyFlow');
  });
});
