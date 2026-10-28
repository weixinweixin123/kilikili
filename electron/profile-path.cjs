const path = require('node:path');

function getProfilePath(appData, { smoke = false, devUrl, testDataPath } = {}) {
  if (smoke && testDataPath && path.isAbsolute(testDataPath)) return testDataPath;
  return path.join(appData, smoke ? 'shengban-smoke-test' : devUrl ? 'shengban-development' : 'shengban');
}

module.exports = { getProfilePath };
