import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Privacy · Cambio' };

export default function Page() {
  return (
    <main className="account">
      <nav><Link className="logo" href="/">Cambio</Link></nav>
      <article className="panel privacy">
        <h1>Privacy</h1>
        <p>Cambio is a free card game. It keeps what it needs to run the game and remember your results. It has no ads and no tracking, and your information is not sold.</p>

        <h2>What is kept</h2>
        <ul>
          <li><b>If you sign in with Google:</b> your email address, your first name, and the sign-in record Google sends, which also contains your full name and a link to your Google photo. Cambio only asks Google who you are. It can’t read your mail, files or contacts, and it doesn’t show other players your email, full name or photo.</li>
          <li><b>If you play as a guest:</b> a guest account with no email address.</li>
          <li><b>For everyone:</b> the name and avatar you pick, your table colours, and the games you finish with their scores.</li>
          <li><b>For each sign-in:</b> your IP address and browser type, used for security. The hosting service also keeps short-lived request logs.</li>
        </ul>

        <h2>What other players see</h2>
        <p>The name and avatar you pick, how you play, and your score.</p>
        <p>The leaderboard is public. If you’ve signed in, picked a name and won a game against other people, it shows your name, avatar, wins and games played. Guests aren’t listed.</p>

        <h2>Cookies</h2>
        <p>One set of cookies keeps you signed in. Your browser also remembers your game settings.</p>

        <h2>Who handles it</h2>
        <p>The site runs on Cloudflare and its database is hosted by Neon. Google handles Google sign-in. They process this information only to provide those services.</p>

        <h2>Deleting your information</h2>
        <p>It is kept until you ask for it to be deleted. To ask, or for any privacy question, <a href="https://github.com/zahiraIi/cambio/issues">open an issue on GitHub</a> with the name you play under. Issues are public, so leave out your email address. You can also remove Cambio’s access in your Google account settings.</p>

        <p className="note">Last updated 1 January 2027.</p>
      </article>
    </main>
  );
}
