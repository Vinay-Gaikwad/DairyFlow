import { describe, expect, it } from 'vitest';
import { useDairySession } from './index.js';

describe('session context', () => {
  it('clears tenant state on logout', () => {
    useDairySession.getState().setSession({
      dairyId: '00000000-0000-4000-8000-000000000001',
      dairyName: 'Demo Dairy',
      dairyCode: 'DEMO-001',
      userId: '00000000-0000-4000-8000-000000000002',
      role: 'OWNER',
    });
    useDairySession.getState().clearSession();
    expect(useDairySession.getState().session).toBeNull();
  });
});
