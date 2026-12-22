const { defineConfig, devices } = require('@playwright/test');

// Start the app first. See "Test" in the README.
module.exports = defineConfig({
  testDir: '.',
  forbidOnly: Boolean(process.env.CI),
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.BASE_URL || 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
});
