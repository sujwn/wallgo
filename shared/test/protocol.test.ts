import { describe, expect, test } from 'vitest';
import { isRoomId, normaliseRoomId, readClientMessage } from '../src/index.ts';

describe('room IDs', () => {
  test('capitals, spaces and dashes do not matter', () => {
    expect(normaliseRoomId(' ab1-2CD ')).toBe('AB12CD');
  });
  test.each([['AB12CD', true], ['AB12C', false], ['AB12CDE', false], ['ab12cd', false], ['', false]])('%j valid: %s', (id, valid) => {
    expect(isRoomId(id)).toBe(valid);
  });
});

describe('messages from players', () => {
  test.each([
    { type: 'create', players: 3, size: 7, name: 'Dana' },
    { type: 'create', players: 2, size: 13, name: 'Dana' },
    { type: 'join', room: 'AB12CD', name: 'Dana' },
    { type: 'rejoin', room: 'AB12CD', token: 'x' },
    { type: 'start' }, { type: 'rematch' }, { type: 'lobby' }, { type: 'leave' }, { type: 'ping' },
    { type: 'act', seq: 4, action: { type: 'place', cell: 3 } },
    { type: 'act', seq: 4, action: { type: 'move', stone: 1, to: 3 } },
    { type: 'act', seq: 4, action: { type: 'wall', edge: 3 } },
    { type: 'act', seq: 4, action: { type: 'break', edge: 3 } },
    { type: 'act', seq: 4, action: { type: 'cancelMove' } },
    { type: 'act', seq: 4, action: { type: 'pass' } },
  ])('accepts %j', (message) => {
    expect(readClientMessage(JSON.stringify(message))).toEqual(message);
  });

  test('names are cleaned, and a missing one is empty', () => {
    expect(readClientMessage('{"type":"join","room":"AB12CD","name":"  a\\u202e  b "}')).toMatchObject({ name: 'a b' });
    expect(readClientMessage('{"type":"create","players":2,"size":7,"name":7}')).toEqual({ type: 'create', players: 2, size: 7, name: '' });
  });

  test('drops anything it does not know', () => {
    expect(readClientMessage('{"type":"act","seq":1,"extra":1,"action":{"type":"wall","edge":3,"player":2}}'))
      .toEqual({ type: 'act', seq: 1, action: { type: 'wall', edge: 3 } });
  });

  test.each([
    'nonsense', 'null', '7', '[]', '{}', '{"type":"toString"}', '{"type":"create","players":5,"size":7}', '{"type":"create","players":"2","size":7}',
    '{"type":"create","players":2}', '{"type":"create","players":2,"size":8}', '{"type":"create","players":2,"size":"7"}',
    '{"type":"create","players":"constructor","size":7}', '{"type":"join"}', '{"type":"join","room":7}', '{"type":"rejoin","room":"ab12cd"}',
    '{"type":"act","seq":1}', '{"type":"act","seq":"1","action":{"type":"cancelMove"}}', '{"type":"act","seq":1,"action":{"type":"place","cell":1.5}}',
    '{"type":"act","seq":1,"action":{"type":"wall","edge":"3"}}', '{"type":"act","seq":1,"action":{"type":"win"}}', '{"type":"act","seq":1,"action":null}',
  ])('refuses %s', (text) => {
    expect(readClientMessage(text)).toBeNull();
  });
});
