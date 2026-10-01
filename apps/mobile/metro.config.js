const path = require('node:path');
const fs = require('node:fs');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = process.env.DAIRYFLOW_MOBILE_APP_ROOT || __dirname;
const workspaceRoot = process.env.DAIRYFLOW_MOBILE_WORKSPACE_ROOT || path.resolve(projectRoot, '../..');
const externalNodeModulesRoot = process.env.DAIRYFLOW_MOBILE_NODE_MODULE_ROOT;
const config = getDefaultConfig(projectRoot);
const pnpmStore = path.join(workspaceRoot, 'node_modules', '.pnpm');
const resolvedPnpmStore = fs.existsSync(pnpmStore) ? fs.realpathSync(pnpmStore) : null;
config.watchFolders = [...new Set([
  ...(config.watchFolders || []),
  workspaceRoot,
  ...(resolvedPnpmStore ? [resolvedPnpmStore] : []),
  ...(externalNodeModulesRoot ? [externalNodeModulesRoot] : []),
])];
const workspacePath = fs.realpathSync(workspaceRoot);
const workspaceAliasPath = path.resolve(projectRoot, '../..');
const extraNodeModules = { ...config.resolver.extraNodeModules };
const workspacePackages = [projectRoot];
for (const group of ['apps', 'packages']) {
  const groupPath = path.join(workspaceAliasPath, group);
  for (const item of fs.readdirSync(groupPath, { withFileTypes: true })) {
    if (item.isDirectory() && fs.existsSync(path.join(groupPath, item.name, 'package.json'))) {
      workspacePackages.push(path.join(groupPath, item.name));
    }
  }
}
const cloudflareWorker = path.join(workspaceAliasPath, 'cloudflare', 'worker');
if (fs.existsSync(path.join(cloudflareWorker, 'package.json'))) {
  workspacePackages.push(cloudflareWorker);
}
for (const packageDir of workspacePackages) {
  const packageJson = require(path.join(packageDir, 'package.json'));
  const dependencies = {
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
  };
  for (const packageName of Object.keys(dependencies)) {
    if (extraNodeModules[packageName]) continue;
    const packagePath = path.join(packageDir, 'node_modules', ...packageName.split('/'));
    try {
      const resolvedPath = fs.realpathSync(packagePath);
      const relativeWorkspacePath = path.relative(workspacePath, resolvedPath);
      extraNodeModules[packageName] = relativeWorkspacePath === '..' || relativeWorkspacePath.startsWith(`..${path.sep}`)
        ? resolvedPath
        : path.resolve(workspaceAliasPath, relativeWorkspacePath);
    } catch {
      // Some optional or platform-specific dependencies are not installed here.
    }
  }
}
config.resolver.extraNodeModules = extraNodeModules;
config.resolver.assetExts.push('sql');

module.exports = config;
