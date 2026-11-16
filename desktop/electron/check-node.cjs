// Runs before the app builds. Old versions of Node, and packages that are
// missing after pulling new code, both fail deep inside the build with
// errors that do not say why. Check up front and say it plainly. Written in
// old-style JavaScript on purpose so it runs on the versions it is meant to catch.
var fs = require('fs');
var path = require('path');

var need = [22, 12];
var have = process.versions.node.split('.').map(Number);
if (have[0] < need[0] || (have[0] === need[0] && have[1] < need[1])) {
  console.error('\nPit Batteries needs Node.js ' + need.join('.') + ' or newer. This computer has ' + process.versions.node + '.');
  console.error('Install the current LTS from https://nodejs.org, open a new terminal, then run:');
  console.error('  npm install');
  console.error('  npm run app\n');
  process.exit(1);
}

var root = path.join(__dirname, '..');
var pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
var wanted = Object.keys(pkg.dependencies || {}).concat(Object.keys(pkg.devDependencies || {}));
var missing = wanted.filter(function (name) {
  return !fs.existsSync(path.join(root, 'node_modules', name, 'package.json'));
});
if (missing.length) {
  console.error('\nSome packages are not installed yet: ' + missing.join(', ') + '.');
  console.error('This usually happens after pulling new code. In the desktop folder, run:');
  console.error('  npm install');
  console.error('then try again.\n');
  process.exit(1);
}
