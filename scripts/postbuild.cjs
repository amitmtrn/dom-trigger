// dist/esm holds ES modules and dist/cjs CommonJS: tell Node which is which.
const fs = require('fs');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');

fs.writeFileSync(path.join(dist, 'esm', 'package.json'), JSON.stringify({ type: 'module', sideEffects: false }) + '\n');
fs.writeFileSync(path.join(dist, 'cjs', 'package.json'), JSON.stringify({ type: 'commonjs', sideEffects: false }) + '\n');
