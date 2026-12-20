# Gayatri Dudh Sankalen frontend

This package contains the supplied Gayatri dairy workflow. The source HTML and JavaScript are bundled with Tailwind, Font Awesome, and Inter so the desktop and Android apps can run offline.

Build the single-file asset with `pnpm --filter @dairyflow/gayatri-frontend build`. Its localStorage data is scoped to the app's browser origin and stays on that device; this frontend does not sync with the former Supabase-backed DairyFlow database.

The page's old inline event attributes are converted to delegated handlers. Keep `script-src-attr 'none'` in both the HTML meta policy and the Electron response policy when changing the page.
