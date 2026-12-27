import { describe, expect, test } from 'vitest';
import { invitedTo, roomLink } from '../src/online/link.ts';

describe('links to a room', () => {
  test('lead back to the page, with the room in them', () => {
    expect(roomLink('https://wallgo.example/', 'AB12CD')).toBe('https://wallgo.example/?room=AB12CD');
    expect(roomLink('https://example.com/games/?room=OLD123&x=1#top', 'AB12CD')).toBe('https://example.com/games/?room=AB12CD');
    expect(invitedTo(roomLink('https://wallgo.example/', 'AB12CD'))).toBe('AB12CD');
  });

  test('are read as kindly as a typed ID, and other pages invite nobody', () => {
    expect(invitedTo('https://wallgo.example/?room=ab1-2cd')).toBe('AB12CD');
    for (const page of ['https://wallgo.example/', 'https://wallgo.example/?room=', 'https://wallgo.example/?x=AB12CD']) expect(invitedTo(page)).toBeNull();
  });
});
