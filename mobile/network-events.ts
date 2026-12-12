export function onNetworkRecovery(listener: () => void) {
  const event = window.KilikiliAndroid?.hasNetworkRecoveryEvents?.() ? 'kilikilinetworkrestored' : 'online';
  window.addEventListener(event, listener);
  return () => window.removeEventListener(event, listener);
}
