const path = require('node:path');

const appRoot = path.resolve(process.env.DAIRYFLOW_MOBILE_APP_ROOT || path.resolve(__dirname, '..'));
const workspaceRoot = path.resolve(appRoot, '../..');
const args = process.argv.slice(2);
const pathFlags = [
  '--entry-file',
  '--bundle-output',
  '--assets-dest',
  '--sourcemap-output',
  '--config',
];

for (let i = 0; i < args.length - 1; i += 1) {
  if (pathFlags.includes(args[i])) {
    args[i + 1] = path.resolve(workspaceRoot, args[i + 1]);
    i += 1;
  }
}

process.argv.splice(2, process.argv.length - 2, ...args);
process.chdir(appRoot);
const expoPackage = require.resolve('expo/package.json', { paths: [appRoot] });
const expoCli = require.resolve('@expo/cli', { paths: [expoPackage] });
require(expoCli);
