const LOGIN_ITEM_NAME = 'local.shengban.karaoke';

function createLoginStartup(app, supported) {
  const loginItem = () => app.getLoginItemSettings().launchItems.find(item =>
    item.scope === 'user' && item.name === LOGIN_ITEM_NAME && item.args.length === 0);

  function status() {
    return supported ? loginItem()?.enabled === true : null;
  }

  function set(enabled) {
    if (!supported || typeof enabled !== 'boolean') throw new Error('无法更改开机自动启动设置');
    app.setLoginItemSettings({ name: LOGIN_ITEM_NAME, openAtLogin: enabled, enabled });
    const item = loginItem();
    if (enabled ? item?.enabled !== true : item !== undefined) {
      throw new Error('Windows 未能保存开机自动启动设置，请重试');
    }
    return enabled;
  }

  return { status, set };
}

module.exports = { LOGIN_ITEM_NAME, createLoginStartup };
