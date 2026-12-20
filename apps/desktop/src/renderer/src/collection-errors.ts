export function collectionQuoteErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const remoteMatch = message.match(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?([\s\S]*)$/);
  const cause = (remoteMatch?.[1] ?? message).split(/\r?\n\s*at\s/)[0]?.trim() ?? '';
  const missingChart = cause.match(/^No active rate chart is available for (COW|BUFFALO) milk using (FAT|SNF|FAT_SNF)$/);
  if (missingChart) {
    const milkType = missingChart[1] === 'COW' ? 'Cow' : 'Buffalo';
    const basis = missingChart[2]?.replace('_', ' + ');
    return `No active ${milkType} · ${basis} rate chart is published. Open Rate charts, set up that exact slot, and publish its rates. Cow and Buffalo charts are separate.`;
  }
  if (cause.includes('No active rate chart is available')) {
    return 'No active rate chart is published for this milk type and selected basis. Open Rate charts, set up that exact slot, and publish its rates.';
  }
  if (cause.includes('No rate is configured for this FAT/SNF value')) {
    return 'The active rate table has no price for this FAT/SNF reading. Check the reading or add a matching row to the published rate chart.';
  }
  if (cause.includes('values are required by the selected rate chart')) {
    return 'This rate chart needs both FAT and SNF readings. Enter the missing value to calculate the collection.';
  }
  if (cause.includes('Collection context does not match this authorized session')) {
    return 'Your local session is out of date. Sign out and sign in again before calculating a collection.';
  }
  if (cause.includes('Select an active customer')) {
    return 'Select an active customer from the dairy list before calculating this collection.';
  }
  if (cause.includes('Milk type does not match this customer')) {
    return 'The selected milk type does not match this customer. Select the customer again to load their milk type.';
  }
  if (/SQLITE|database|no such column/i.test(cause)) {
    return 'The local dairy data is out of date or unavailable. Refresh dairy data and restart DairyFlow if the problem continues.';
  }
  if (remoteMatch && /ZodError|invalid_type|invalid_format|unrecognized_keys/i.test(cause)) {
    return 'The local collection service rejected these details. Restart DairyFlow to load the matching app components, then try again.';
  }
  if (remoteMatch) return cause.slice(0, 240) || 'The local collection service could not calculate this entry.';
  return message || 'Unable to calculate this collection. Check the rate table and entered values.';
}
