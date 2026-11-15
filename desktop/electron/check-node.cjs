// Old versions of Node fail deep inside the build with an error that does
// not say why. Check up front and say it plainly. Written in old-style
// JavaScript on purpose so it runs on the versions it is meant to catch.
var need = [22, 12];
var have = process.versions.node.split('.').map(Number);
if (have[0] < need[0] || (have[0] === need[0] && have[1] < need[1])) {
  console.error('\nPit Batteries needs Node.js ' + need.join('.') + ' or newer. This computer has ' + process.versions.node + '.');
  console.error('Install the current LTS from https://nodejs.org, open a new terminal, then run:');
  console.error('  npm install');
  console.error('  npm run app\n');
  process.exit(1);
}
