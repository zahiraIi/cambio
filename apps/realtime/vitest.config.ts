import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          GAME_TOKEN_SECRET: 'test-game-token-secret-0123456789abcdef',
          WEBHOOK_SECRET: 'test-webhook-secret-0123456789abcdef',
          ALLOWED_ORIGINS: 'https://play.example,https://other.example',
          WEB_API_URL: 'https://accounts.example',
        },
      },
    }),
  ],
});
