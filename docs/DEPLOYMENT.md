# Deployment

Keep development, staging, and production Supabase projects and Cloudflare environments separate. GitHub Actions runs lint, typecheck, tests, and build checks; it does not deploy production. Store signing keys and any deployment credentials in repository/environment secrets with least privilege. Require a reviewed release workflow and an explicit production environment approval before publishing installers or changing Worker/database production state.

Windows release artifacts are built with the Electron installer configuration. Android release builds use Expo/EAS or a configured local Android SDK and signed application credentials. Keep signing credentials outside Git and rotate them through the platform's supported process.
