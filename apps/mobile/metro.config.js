const path = require('node:path');
const fs = require('node:fs');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = process.env.DAIRYFLOW_MOBILE_APP_ROOT || __dirname;
const workspaceRoot = process.env.DAIRYFLOW_MOBILE_WORKSPACE_ROOT || path.resolve(projectRoot, '../..');
const externalNodeModulesRoot = process.env.DAIRYFLOW_MOBILE_NODE_MODULE_ROOT;
const config = getDefaultConfig(projectRoot);
const shortPnpmStore = externalNodeModulesRoot || path.resolve(workspaceRoot, '../p');
const pnpmStore = fs.existsSync(shortPnpmStore)
  ? shortPnpmStore
  : path.join(workspaceRoot, 'node_modules', '.pnpm');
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
const packageCandidates = [];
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
      packageCandidates.push({ packageName, packagePath: resolvedPath });
      const relativeWorkspacePath = path.relative(workspacePath, resolvedPath);
      extraNodeModules[packageName] = relativeWorkspacePath === '..' || relativeWorkspacePath.startsWith(`..${path.sep}`)
        ? resolvedPath
        : path.resolve(workspaceAliasPath, relativeWorkspacePath);
    } catch {
      // Some optional or platform-specific dependencies are not installed here.
    }
  }
}
const visitedPackages = new Set();
function registerPnpmDependencies(packageName, packagePath) {
  let resolvedPath;
  try {
    resolvedPath = fs.realpathSync(packagePath);
  } catch {
    return;
  }
  if (visitedPackages.has(resolvedPath)) return;
  visitedPackages.add(resolvedPath);

  if (!extraNodeModules[packageName]) extraNodeModules[packageName] = resolvedPath;
  const nodeModulesMarker = `${path.sep}node_modules${path.sep}`;
  const markerIndex = resolvedPath.lastIndexOf(nodeModulesMarker);
  if (markerIndex < 0) return;
  const packageNodeModulesRoot = resolvedPath.slice(
    0,
    markerIndex + path.sep.length + 'node_modules'.length,
  );
  let packageJson;
  try {
    packageJson = JSON.parse(fs.readFileSync(path.join(resolvedPath, 'package.json'), 'utf8'));
  } catch {
    return;
  }
  const dependencies = {
    ...packageJson.dependencies,
    ...packageJson.optionalDependencies,
    ...packageJson.peerDependencies,
  };
  for (const dependencyName of Object.keys(dependencies)) {
    registerPnpmDependencies(
      dependencyName,
      path.join(packageNodeModulesRoot, ...dependencyName.split('/')),
    );
  }
}
for (const candidate of packageCandidates) {
  registerPnpmDependencies(candidate.packageName, candidate.packagePath);
}
config.resolver.extraNodeModules = extraNodeModules;
config.resolver.assetExts.push('sql', 'html');

module.exports = config;
