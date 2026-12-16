'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const electronPath = require('electron');
const res = spawnSync(
  electronPath,
  [path.join(__dirname, 'electron-runner.js'), '--enable-logging'],
  { stdio: 'inherit', env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' } }
);
process.exit(res.status === null ? 1 : res.status);
