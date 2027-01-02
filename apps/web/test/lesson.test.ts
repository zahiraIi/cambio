import type { SeatView } from '@cambio/engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomAvatar } from '../src/cosmetics.ts';
import type { Handlers } from '../src/game/connection.ts';
import { BEATS, type Coach, Lesson } from '../src/game/lesson.ts';
import { buttonsFor, clickOn, type Move } from '../src/game/rules.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const begin = () => {
  const now = {} as { view: SeatView; coach: Coach };
  const handlers = {
    onView: (view) => { now.view = view; }, onCoach: (coach) => { now.coach = coach; }, onPeek: () => {},
  } as Partial<Handlers> as Handlers;
  const lesson = new Lesson(handlers, { username: 'Ana', avatarConfig: randomAvatar(), cardBackTheme: 'red', feltTheme: 'green', isGuest: true });
  vi.advanceTimersByTime(0);
  /** Everything on the table that could be pressed now. */
  const moves = (): Move[] => {
    const slots = now.view.seats.flatMap(({ seatId, slots }) => slots.map((_, slotIndex) => ({ kind: 'slot' as const, seatId, slotIndex })));
    const clicks = [{ kind: 'deck' as const }, { kind: 'discard' as const }, ...slots].map((target) => clickOn(now.view, target, null));
    return [...clicks.flatMap((click) => (click?.kind === 'move' ? [click.move] : [])), ...buttonsFor(now.view).map(({ move }) => move)];
  };
  return { now, lesson, moves };
};

it('can be played to a win by doing only what it says', () => {
  const { now, lesson, moves } = begin();
  for (let i = 0; i < BEATS.length && now.view.phase !== 'SHOWDOWN'; i++) {
    if (now.coach.next) now.coach.next.go();
    else if (now.coach.say) {
      const allowed = moves().filter(now.coach.allows);
      expect(allowed.length, now.coach.say).toBe(i === 0 ? 2 : 1);
      lesson.send(allowed[0]!);
    } else vi.advanceTimersByTime(5000);
  }
  expect(now.view.phase).toBe('SHOWDOWN');
  expect(now.view.result).toMatchObject({ winners: ['you'], scores: { you: 7, 'bot-1': 17 } });
});

it('ignores any other move', () => {
  const { now, lesson } = begin();
  const { seq } = now.view;
  lesson.send({ type: 'PEEK_INITIAL', slotIndex: 3 });
  lesson.send({ type: 'DRAW_DECK' });
  expect(now.view.seq).toBe(seq);
});

it('waits for the player, however long they take', () => {
  const { now } = begin();
  vi.advanceTimersByTime(30 * 60_000);
  expect(now.view.phase).toBe('INIT_PEEK');
});

it('stops when it is left', () => {
  const { now, lesson } = begin();
  lesson.close();
  expect(vi.getTimerCount()).toBe(0);
  expect(now.view.phase).toBe('INIT_PEEK');
});
