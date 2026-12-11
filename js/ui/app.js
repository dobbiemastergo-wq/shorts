// Shared registry so UI modules can call each other without import cycles.
export const app = {
  open: (tab) => {},          // open a panel tab (panels.js)
  close: () => {},
  playItem: (item) => {},     // play something from the library next (viewer.js)
  startFeed: () => {},        // leave onboarding and start (main.js)
  setup: (step) => {},        // open onboarding at a step (onboarding.js)
  refreshChrome: () => {},    // sidebar footer, steer chip (main.js)
  paused: false,
};
