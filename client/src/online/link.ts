import { normaliseRoomId } from '../../../shared/src/index.ts';

const ROOM = 'room';

/** The address that takes someone from anywhere straight into a room. `page` is where the game is. */
export function roomLink(page: string, room: string): string {
  const url = new URL(page);
  url.hash = '';
  url.search = new URLSearchParams({ [ROOM]: room }).toString();
  return url.href;
}

/** The room that a link leads to, or null for an ordinary visit. */
export const invitedTo = (page: string): string | null => normaliseRoomId(new URL(page).searchParams.get(ROOM) ?? '') || null;
