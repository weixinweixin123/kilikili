function getTaskbarTheme(nativeTheme, { platform = process.platform } = {}) {
  if (platform !== 'win32') return 'light';
  return nativeTheme?.shouldUseDarkColorsForSystemIntegratedUI === true ? 'dark' : 'light';
}

module.exports = { getTaskbarTheme };
