declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import('./index.ts');
  }
  interface Env {
    ROOMS: DurableObjectNamespace<import('./room.ts').CambioRoom>;
    /** How often one player may open a room. */
    NEW_ROOMS: RateLimit;
    /** Comma-separated browser origins. */
    ALLOWED_ORIGINS: string;
    /** Base URL of the accounts service. Empty skips result delivery. */
    WEB_API_URL: string;
    /** Multiplies bot thinking time only. */
    BOT_DELAY_SCALE: string;
    GAME_TOKEN_SECRET: string;
    WEBHOOK_SECRET: string;
  }
}
interface Env extends Cloudflare.Env {}
