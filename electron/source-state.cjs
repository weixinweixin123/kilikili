function createSourceStateGate() {
  let previous;
  return {
    changed(state) {
      const keys = Object.keys(state);
      if (previous && keys.length === Object.keys(previous).length &&
          keys.every(key => Object.hasOwn(previous, key) && Object.is(previous[key], state[key]))) return false;
      previous = { ...state };
      return true;
    },
    reset() { previous = undefined; },
  };
}

module.exports = { createSourceStateGate };
