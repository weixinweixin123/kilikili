function getTaskbarTheme(nativeTheme, { platform = process.platform } = {}) {
  if (platform !== 'win32') return 'light';
  return nativeTheme?.shouldUseDarkColorsForSystemIntegratedUI === true ? 'dark' : 'light';
}

function resolvePopupTheme(preference, appTheme, systemTheme) {
  if (preference === 'light' || preference === 'dark') return preference;
  return preference === 'app' ? appTheme : systemTheme;
}

module.exports = { getTaskbarTheme, resolvePopupTheme };
