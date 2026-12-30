import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config';

const slowMoMs = Number(process.env.VIDEO_DEMO_SLOW_MO ?? 650);

export default defineConfig({
  ...baseConfig,
  timeout: 90_000,
  retries: 0,
  use: {
    ...baseConfig.use,
    headless: false,
  },
  projects: (baseConfig.projects ?? []).map((project) => ({
    ...project,
    use: {
      ...project.use,
      headless: false,
      launchOptions: {
        ...project.use?.launchOptions,
        slowMo: slowMoMs,
      },
    },
  })),
});
