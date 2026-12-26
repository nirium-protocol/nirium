// Prints, as a Markdown table, the installed packages whose version is not the one in
// package-lock.json, direct dependencies first (#227). Run it in the package's folder.
import { readFileSync } from 'node:fs';

const packages = (file) => JSON.parse(readFileSync(file, 'utf8')).packages;
const locked = packages('package-lock.json');
const installed = packages('node_modules/.package-lock.json');
const { dependencies, devDependencies } = locked[''];

const isDirect = (path) => path.replace('node_modules/', '') in { ...dependencies, ...devDependencies };
const row = (path) =>
  `| ${path.replace('node_modules/', '')} | ${locked[path]?.version ?? 'none'} | ${installed[path].version} | ${isDirect(path) ? 'yes' : ''} |`;
const changed = Object.keys(installed).filter((path) => installed[path].version !== locked[path]?.version);

console.log('| Package | Lockfile | Installed | Direct |\n|---|---|---|---|');
for (const path of changed.filter(isDirect)) console.log(row(path));
for (const path of changed.filter((path) => !isDirect(path))) console.log(row(path));
