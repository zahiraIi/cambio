# Cambio v2: sounds and voice chat

Approved 22 December 2026. Built in two steps: sounds first, then voice, which gets its own plan.

**Why:** playing with friends should feel like sitting at the same table, without a separate call.
**Not doing:** recording or transcribing voice, music, text chat, video, or voice with strangers.
**Must not happen:** a surprise bill, a microphone turning on by itself, or voice trouble interrupting a game.

## Sounds

- Card noises for dealing, drawing, swapping and discarding. A slap for a snap, a buzz for a wrong card, a soft chime when
  your turn starts, and sounds for Cambio being called and for the result.
- On by default. A speaker button at the table turns them off, and the browser remembers.
- Sounds follow the public move history, so they never reveal anything a player could not already see.
- Browsers block sound until the first tap. Sounds missed before then are dropped, not played late.
- **Approaches:** recorded card sounds with generated chimes (chosen); generating everything, which makes cards sound
  artificial; or a sound library, which adds weight for little gain. Recordings: Kenney's Casino Audio, CC0.

## Voice

- A **Join voice** button at tables with friends, including the waiting room. No microphone is used until it is tapped.
- Open microphone with a mute button. Any other player can be muted for yourself alone.
- Whoever is talking gets a glow around their avatar. Voice carries on into a rematch.
- If voice fails or drops, the game is unaffected.
- Audio is relayed through Cloudflare so players never learn each other's IP address. Nothing is recorded. The privacy
  page says so before voice goes live.
- Cloudflare includes 1,000 GB a month, then charges $0.05 per GB. A monthly limit turns voice off before that point.
- **Approaches:** browsers connected to each other only through Cloudflare's relay (chosen: small, no media server to
  manage); direct connections, which are free but reveal IP addresses; or Cloudflare's media server, which suits larger
  groups than six.
- **To settle first:** whether the account needs a payment card for the free allowance.
