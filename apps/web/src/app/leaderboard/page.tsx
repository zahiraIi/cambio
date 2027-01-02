import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { Face } from '../../account/Face.tsx';
import { getDb } from '../../server/db.ts';
import { getPublicStandings, getStandings, monthStart } from '../../server/leaderboard.ts';
import { getSignedIn } from '../../server/me.ts';

export const metadata: Metadata = { title: 'Leaderboard · Cambio', description: 'Who has won the most games of Cambio.' };

export default async function Page({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const isAllTime = (await searchParams).show === 'all';
  const since = isAllTime ? null : monthStart();
  const signedIn = await getSignedIn(await headers());
  const db = await getDb();
  const standings = await (signedIn ? getStandings(db, since, signedIn.user.id) : getPublicStandings(db, since));
  const isListed = signedIn && !signedIn.user.isGuest;
  return (
    <main className="account">
      <nav><Link className="logo" href="/">Cambio</Link><Link className="button main" href="/">Play</Link></nav>
      <header className="board-head">
        <h1>Leaderboard</h1>
        <div className="views">
          <Link href="/leaderboard" aria-current={isAllTime ? undefined : 'page'}>This month</Link>
          <Link href="/leaderboard?show=all" aria-current={isAllTime ? 'page' : undefined}>All time</Link>
        </div>
      </header>
      {!isListed && (
        <section className="panel upgrade">
          <p><b>Want your name here?</b> {signedIn ? 'Sign in and the games you’ve played as a guest come with you.' : 'Sign in to have your wins counted.'}</p>
          <Link className="button" href="/sign-in">Sign in</Link>
        </section>
      )}
      {standings.length > 0 ? (
        <table className="panel board">
          <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Wins</th><th scope="col">Games</th></tr></thead>
          <tbody>
            {standings.map(({ rank, username, avatarConfig, wins, games, isMe }) => (
              <tr key={username} className={isMe ? 'me' : ''}>
                <td>{rank}</td>
                <td><span><i className="mini-face"><Face {...avatarConfig} /></i><b>{username}</b>{isMe && <small>You</small>}</span></td>
                <td>{wins}</td>
                <td>{games}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="panel empty">{isAllTime ? 'Nobody has won a game yet.' : 'Nobody has won a game this month.'} Open a table with friends and be the first.</p>}
      <p className="note">Only games between people count. Games with a bot at the table don’t.</p>
    </main>
  );
}
