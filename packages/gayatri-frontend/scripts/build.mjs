import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const sourceDir = join(packageRoot, 'src');
const vendorDir = join(sourceDir, 'vendor');
const outputDir = join(packageRoot, 'assets');
const chromeTarget = process.env.GAYATRI_CHROME_TARGET || 'chrome120';
const [template, javascript, tailwindCss, fontAwesomeCss, rootEnv, brandLogo] = await Promise.all([
  readFile(join(sourceDir, 'gayatri.html'), 'utf8'),
  readFile(join(sourceDir, 'gayatri.js'), 'utf8'),
  readFile(join(sourceDir, 'tailwind.generated.css'), 'utf8'),
  readFile(join(vendorDir, 'fontawesome-6.4.0.css'), 'utf8'),
  readFile(join(packageRoot, '..', '..', '.env'), 'utf8'),
  readFile(join(packageRoot, 'assets', 'brand-logo-mobile.jpg')),
]);

const environment = Object.fromEntries(rootEnv.split(/\r?\n/)
  .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
  .filter(Boolean)
  .map(([, name, value]) => [name, value.replace(/^(['"])(.*)\1$/, '$2')]));
const supabaseUrl = environment.VITE_SUPABASE_URL;
const supabaseAnonKey = environment.VITE_SUPABASE_ANON_KEY;
if (!supabaseUrl || !supabaseAnonKey) throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the root .env before packaging.');

async function fontData(name) {
  return (await readFile(join(vendorDir, name))).toString('base64');
}

const [solidFont, regularFont, interFont] = await Promise.all([
  fontData('fa-solid-900.woff2'),
  fontData('fa-regular-400.woff2'),
  fontData('inter-latin.woff2'),
]);

let compactFontAwesome = fontAwesomeCss.replace(/@font-face\{[^}]+\}/g, (rule) => {
  const family = rule.match(/font-family:([^;]+)/)?.[1]?.replaceAll('"', '') ?? '';
  const weight = rule.match(/font-weight:([^;]+)/)?.[1] ?? '';
  if (family !== 'Font Awesome 6 Free' || !['400', '900'].includes(weight)) return '';
  const font = weight === '900' ? solidFont : regularFont;
  return rule.replace(/src:[^;}]+;?/, `src:url(data:font/woff2;base64,${font}) format("woff2");`);
});

const typography = `@font-face{font-family:Inter;font-style:normal;font-weight:300 800;font-display:swap;src:url(data:font/woff2;base64,${interFont}) format("woff2");}`;
const brandLogoDataUri = `data:image/jpeg;base64,${brandLogo.toString('base64')}`;
const styles = `<style>${tailwindCss}\n${typography}\n${compactFontAwesome}</style>`;
const checkedFrontendScript = await transform(javascript, { loader: 'js', target: chromeTarget });
const scriptData = Buffer.from(checkedFrontendScript.code, 'utf8').toString('base64');
const script = `<script src="data:application/javascript;base64,${scriptData}" defer></script>`;
const cloudBundle = await build({
  entryPoints: [join(sourceDir, 'gayatri-cloud.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: [chromeTarget],
  write: false,
});
const cloudScript = `<script src="data:application/javascript;base64,${Buffer.from(cloudBundle.outputFiles[0].contents).toString('base64')}" defer></script>`;
const configSource = `window.GAYATRI_SUPABASE_CONFIG=${JSON.stringify({ url: supabaseUrl, anonKey: supabaseAnonKey })};window.GAYATRI_BRAND_LOGO=${JSON.stringify(brandLogoDataUri)};document.querySelectorAll('[data-gayatri-brand-logo]').forEach((image)=>{image.src=window.GAYATRI_BRAND_LOGO;});document.querySelector('[data-gayatri-brand-icon]')?.setAttribute('href',window.GAYATRI_BRAND_LOGO);`;
const configScript = `<script src="data:application/javascript;base64,${Buffer.from(configSource).toString('base64')}" defer></script>`;
const output = template
  .replace('<!-- GAYATRI_STYLES -->', styles)
  .replace('<!-- GAYATRI_SCRIPT -->', `${configScript}\n${cloudScript}\n${script}`)
  .replace("connect-src 'self';", `connect-src 'self' ${new URL(supabaseUrl).origin} wss://${new URL(supabaseUrl).hostname};`);

if (output.includes('<!-- GAYATRI_STYLES -->') || output.includes('<!-- GAYATRI_SCRIPT -->')) {
  throw new Error('Frontend template is missing an embedding marker');
}
if (output.includes('__GAYATRI_BRAND_LOGO__')
  || (output.match(/data-gayatri-brand-logo/g) || []).length !== 4
  || (configSource.match(/data:image\/jpeg;base64,/g) || []).length !== 1) {
  throw new Error('The dairy logo must be embedded once in every branded screen in the offline frontend bundle');
}
if (/url\((?:\.\.\/webfonts|\.\.\\webfonts)\//i.test(compactFontAwesome)) {
  throw new Error('Font Awesome font files must be embedded in the offline frontend bundle');
}
const outputWithoutComments = output.replace(/<!--[^]*?-->|\/\*[^]*?\*\//g, '');
if (/<(?:script|link)[^>]+https?:\/\//i.test(outputWithoutComments)) {
  throw new Error('External JavaScript or stylesheet URLs should not be present in the bundled frontend');
}
if (/\son(?:click|change|submit|input|keyup)=/i.test(output)) {
  throw new Error('Inline event attributes should not be present in the frontend bundle');
}

await mkdir(outputDir, { recursive: true });
await writeFile(join(outputDir, 'gayatri.html'), output, 'utf8');
