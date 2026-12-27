import { describe, expect, test } from 'vitest';
import { createGame } from '../../shared/src/index.ts';
import { cancel, confirm, edgeInView, isTrapped, nthStone, NOTHING, pickEdge, tapCell, tapEdge, toggleBreaking, wallChoices } from '../src/game/interaction.ts';
import { hintFor } from '../src/ui/hud.ts';
import { cellAt, edge, fence, play, position, sorted } from '../../shared/test/helpers.ts';

describe('placing a stone', () => {
  const state = createGame(2);

  test('a tap places at once', () => {
    expect(tapCell(state, NOTHING, 0).actions).toEqual([{ type: 'place', cell: 0 }]);
  });

  test('an occupied cell does nothing', () => {
    expect(tapCell(state, NOTHING, cellAt(1, 1))).toEqual({ selection: NOTHING, actions: [] });
  });
});

describe('moving', () => {
  const state = position({ stones: [[[3, 3], [0, 0]], [[6, 6]]], walls: fence(0, 0) });
  const chosen = { ...NOTHING, stone: 0 };

  test('tapping your stone selects it', () => {
    expect(tapCell(state, NOTHING, cellAt(3, 3))).toEqual({ selection: chosen, actions: [] });
  });

  test.each([['an opponent stone', 6, 6], ['a walled-in stone', 0, 0], ['an empty cell', 2, 2]])(
    'tapping %s selects nothing', (_, row, col) => {
      expect(tapCell(state, NOTHING, cellAt(row, col)).selection).toEqual(NOTHING);
    });

  test('a stone that is blocked but has a free side can be chosen, to wall that side', () => {
    const blocked = position({ stones: [[[3, 3], [0, 0]], [[0, 1]]], walls: [edge(0, 0, 'S')] });
    const { selection } = tapCell(blocked, NOTHING, cellAt(0, 0));
    expect(selection).toEqual({ ...NOTHING, stone: 1 });
    expect(wallChoices(blocked, selection)).toEqual([edge(0, 0, 'E')]);
    expect(play(blocked, ...tapEdge(blocked, selection, edge(0, 0, 'E')).actions).walls[edge(0, 0, 'E')]).toBe(0);
    // There is nowhere to go, so the hint does not speak of marked cells.
    expect([hintFor(blocked, selection), hintFor(blocked, chosen)]).toEqual(['hintWall', 'hintMove']);
  });

  test('tapping a legal cell moves there', () => {
    expect(tapCell(state, chosen, cellAt(3, 5)).actions).toEqual([{ type: 'move', stone: 0, to: cellAt(3, 5) }]);
  });

  test('tapping the chosen stone again lets go of it', () => {
    expect(tapCell(state, chosen, cellAt(3, 3))).toEqual({ selection: NOTHING, actions: [] });
  });

  test('tapping a cell out of reach keeps the selection', () => {
    expect(tapCell(state, chosen, cellAt(6, 0))).toEqual({ selection: chosen, actions: [] });
  });

  test('another of your stones can be chosen instead', () => {
    const two = position({ stones: [[[3, 3], [0, 0]], [[6, 6]]] });
    expect(tapCell(two, chosen, 0).selection.stone).toBe(1);
  });

  test('cancelling lets go of the stone', () => {
    expect(cancel(state, chosen)).toEqual({ selection: NOTHING, actions: [] });
  });
});

describe('walling without moving', () => {
  const state = position({ stones: [[[3, 3], [6, 0]], [[6, 6]]], walls: [edge(3, 3, 'N')] });
  const chosen = { ...NOTHING, stone: 0 };
  const east = edge(3, 3, 'E');
  const stayAndWall = [{ type: 'move', stone: 0, to: cellAt(3, 3) }, { type: 'wall', edge: east }];

  test('a chosen stone offers the free edges around it, and no stone offers none', () => {
    expect(sorted(wallChoices(state, chosen))).toEqual(sorted([east, edge(3, 3, 'S'), edge(3, 3, 'W')]));
    expect(wallChoices(state, NOTHING)).toEqual([]);
  });

  test('a tap on an edge keeps the stone in place and walls it', () => {
    const { actions } = tapEdge(state, chosen, east);
    expect(actions).toEqual(stayAndWall);
    expect(play(state, ...actions)).toMatchObject({ phase: 'move', current: 1 });
  });

  test('the keyboard picks the edge first, and confirming does both', () => {
    const { selection, actions } = pickEdge(state, chosen, east);
    expect(actions).toEqual([]);
    expect(confirm(state, selection)).toEqual(stayAndWall);
    expect(cancel(state, selection)).toEqual({ selection: chosen, actions: [] });
  });

  test('after picking an edge you can still move instead, or choose another stone', () => {
    const proposed = { ...chosen, edge: east };
    expect(tapCell(state, proposed, cellAt(3, 4)).actions).toEqual([{ type: 'move', stone: 0, to: cellAt(3, 4) }]);
    expect(tapCell(state, proposed, cellAt(6, 0)).selection).toEqual({ ...NOTHING, stone: 1 });
  });
});

describe('placing the wall', () => {
  const state = play(position({ stones: [[[3, 3]], [[6, 6]]] }), { type: 'move', stone: 0, to: cellAt(3, 4) });
  const moved = { ...NOTHING, stone: 0 };
  const east = edge(3, 4, 'E');

  test('a tap places at once', () => {
    expect(tapEdge(state, moved, east).actions).toEqual([{ type: 'wall', edge: east }]);
  });

  test('the keyboard picks the edge first, and confirming places the wall', () => {
    const { selection, actions } = pickEdge(state, moved, east);
    expect(actions).toEqual([]);
    expect(confirm(state, selection)).toEqual([{ type: 'wall', edge: east }]);
  });

  test('an edge elsewhere does nothing', () => {
    expect(tapEdge(state, moved, edge(0, 0, 'E'))).toEqual({ selection: moved, actions: [] });
    expect(pickEdge(state, moved, edge(0, 0, 'E'))).toEqual({ selection: moved, actions: [] });
  });

  test('cancelling first drops the edge, then takes the move back with the stone still chosen', () => {
    const withEdge = { ...moved, edge: east };
    expect(cancel(state, withEdge)).toEqual({ selection: moved, actions: [] });
    expect(cancel(state, moved)).toEqual({ selection: moved, actions: [{ type: 'cancelMove' }] });
  });

  test('there is nothing to confirm until an edge is chosen', () => {
    expect(confirm(state, moved)).toEqual([]);
  });
});

describe('breaking a wall', () => {
  const near = edge(3, 3, 'E');
  const alsoNear = edge(0, 0, 'E');
  const far = edge(5, 5, 'E');
  const state = position({ stones: [[[3, 3], [0, 0]], [[3, 5]], [[6, 0]]], walls: [near, alsoNear, far] });
  const breaking = toggleBreaking(state, NOTHING);

  test('turning it on offers every wall next to your stones, and turning it off stops', () => {
    expect(breaking.breaking).toBe(true);
    expect(sorted(wallChoices(state, breaking))).toEqual(sorted([near, alsoNear]));
    expect(toggleBreaking(state, breaking)).toEqual(NOTHING);
  });

  test('it stays off when there is no wall to break', () => {
    expect(toggleBreaking(position({ stones: [[[3, 3]], [[0, 0]], [[6, 6]]] }), NOTHING)).toEqual(NOTHING);
    expect(toggleBreaking(position({ stones: [[[3, 3]], [[0, 0]]], walls: [near] }), NOTHING)).toEqual(NOTHING);
  });

  test('a tap on a wall breaks it at once, and the keyboard picks it first', () => {
    expect(tapEdge(state, breaking, near).actions).toEqual([{ type: 'break', edge: near }]);
    const { selection, actions } = pickEdge(state, breaking, near);
    expect(actions).toEqual([]);
    expect(confirm(state, selection)).toEqual([{ type: 'break', edge: near }]);
    expect(cancel(state, selection)).toEqual({ selection: breaking, actions: [] });
  });

  test('choosing a stone narrows it down to the walls around that stone', () => {
    const { selection } = tapCell(state, breaking, cellAt(3, 3));
    expect(selection).toEqual({ ...breaking, stone: 0 });
    expect(wallChoices(state, selection)).toEqual([near]);
  });

  test('no stone can be moved until it is done or cancelled', () => {
    expect(tapCell(state, { ...breaking, stone: 0 }, cellAt(3, 2)).actions).toEqual([]);
    expect(cancel(state, breaking)).toEqual({ selection: NOTHING, actions: [] });
  });

  test('an edge pointed at before does not show as a wall to break', () => {
    const chosen = { ...NOTHING, stone: 0 };
    const free = wallChoices(state, chosen)[0]!;
    expect(edgeInView(state, chosen, free)).toBe(free);
    expect(edgeInView(state, breaking, free)).toBe(null);
    expect(edgeInView(state, breaking, near)).toBe(near);
  });
});

describe('keyboard shortcuts', () => {
  const state = position({ stones: [[[3, 3], [0, 0]], [[6, 6], [6, 0]]], walls: fence(0, 0), current: 1 });

  test('a number means the stone of whoever is playing, in the order they were placed', () => {
    const cells = [1, 2, 3].map((n) => state.stones[nthStone(state, n) ?? -1]?.cell);
    expect(cells).toEqual([cellAt(6, 6), cellAt(6, 0), undefined]);
  });

  test('a turn can only be skipped when no stone can move', () => {
    expect(isTrapped(state)).toBe(false);
    expect(isTrapped(position({ stones: [[[0, 0]], [[6, 6]]], walls: fence(0, 0) }))).toBe(true);
    expect(isTrapped(createGame(2))).toBe(false);
  });
});
