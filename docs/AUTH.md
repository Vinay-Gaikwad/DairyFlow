# Authentication and offline access

Authentication uses Supabase phone OTP. The dairy code selects a tenant and may resolve to a display name, but membership (`dairy_users`) is checked after OTP verification and every data operation is protected by RLS. Do not trust a locally saved role after reconnecting: refresh membership/device status before processing sync.

For offline use, keep the Supabase session in OS-protected secure storage. Store a bounded device-local authorization grant and optional PIN verifier in platform-secure storage; never store passwords or OTP values. Offline access is only enabled after online verification on that device. On Windows the Electron main process uses OS-backed encryption; on Android/iOS use SecureStore/Keychain/Keystore. Production local business databases should use SQLCipher where native builds support it.

Access tokens and OTPs are excluded from logs. Logout clears session/grant material. Device revocation and role removal take effect when the device reconnects; the client must stop sync and require reauthorization.
