import { describe, expect, it } from "vitest";

import {
  extendsActions,
  gamePointLabels,
  gameTarget,
  isReachableGameScore,
  type MatchAction,
  type MatchSetup,
  type MatchState,
  parseMatchActions,
  pointLabel,
  replayMatch,
  sameActions,
  type Side,
} from "./scoring";

describe("pointLabel", () => {
  it.each([
    [0, "0"],
    [1, "15"],
    [2, "30"],
    [3, "40"],
  ])("labels %i points as %s", (points, label) => {
    expect(pointLabel(points)).toBe(label);
  });

  it.each([4, -1, 1.5])("throws RangeError for %s", (points) => {
    expect(() => pointLabel(points)).toThrow(RangeError);
    expect(() => pointLabel(points)).toThrow(String(points));
  });
});

const setup: MatchSetup = { format: "best_of_3_sets", withAdvantage: true, firstServer: "player" };
const noAdvantage: MatchSetup = { ...setup, withAdvantage: false };

function points(winner: Side, count: number): MatchAction[] {
  return Array.from({ length: count }, () => ({ type: "point", winner }));
}

function games(winner: Side, count: number): MatchAction[] {
  return Array.from({ length: count }, () => points(winner, 4)).flat();
}

// Alternating games starting with the player, so neither side breaks away.
function evenGames(pairs: number): MatchAction[] {
  return Array.from({ length: pairs }, () => [...games("player", 1), ...games("opponent", 1)]).flat();
}

// 3:3 in points, i.e. deuce in a game with advantage.
const deuce: MatchAction[] = [...points("player", 3), ...points("opponent", 3)];
const switchServer: MatchAction = { type: "switch_server" };

function replay(actions: MatchAction[], matchSetup: MatchSetup = setup): MatchState {
  const result = replayMatch(matchSetup, actions);
  if (!result.ok) {
    throw new Error(`Replay failed at action ${result.index}`);
  }
  return result.state;
}

describe("replayMatch: game", () => {
  it("ends the game at 4:0", () => {
    const state = replay(points("player", 4));
    expect(state.games).toEqual({ player: 1, opponent: 0 });
    expect(state.points).toEqual({ player: 0, opponent: 0 });
  });

  it("needs a 2-point lead after deuce with advantage", () => {
    expect(replay([...deuce, ...points("player", 1)]).points).toEqual({ player: 4, opponent: 3 });
    const backToDeuce = [...deuce, ...points("player", 1), ...points("opponent", 1)];
    expect(replay(backToDeuce).points).toEqual({ player: 4, opponent: 4 });
    expect(replay(backToDeuce).games).toEqual({ player: 0, opponent: 0 });
    expect(replay([...backToDeuce, ...points("opponent", 2)]).games).toEqual({ player: 0, opponent: 1 });
  });

  it("ends the game on the point after 3:3 without advantage", () => {
    const state = replay([...deuce, ...points("opponent", 1)], noAdvantage);
    expect(state.games).toEqual({ player: 0, opponent: 1 });
    expect(state.points).toEqual({ player: 0, opponent: 0 });
  });
});

describe("gamePointLabels", () => {
  it.each([
    [0, "0"],
    [1, "15"],
    [2, "30"],
    [3, "40"],
  ])("labels %i points as %s", (count, label) => {
    expect(gamePointLabels(replay(points("player", count)), true)).toEqual({ player: label, opponent: "0" });
  });

  it("shows 40:40 at deuce and after advantage is lost", () => {
    expect(gamePointLabels(replay(deuce), true)).toEqual({ player: "40", opponent: "40" });
    const backToDeuce = [...deuce, ...points("player", 1), ...points("opponent", 1)];
    expect(gamePointLabels(replay(backToDeuce), true)).toEqual({ player: "40", opponent: "40" });
  });

  it("shows AD for the side with advantage", () => {
    expect(gamePointLabels(replay([...deuce, ...points("player", 1)]), true)).toEqual({
      player: "AD",
      opponent: "40",
    });
    expect(gamePointLabels(replay([...deuce, ...points("opponent", 1)]), true)).toEqual({
      player: "40",
      opponent: "AD",
    });
  });

  it("shows 40:40 at 3:3 without advantage", () => {
    expect(gamePointLabels(replay(deuce, noAdvantage), false)).toEqual({ player: "40", opponent: "40" });
  });

  it("shows plain numbers in a tie-break", () => {
    const state = replay([...evenGames(6), ...points("player", 5), ...points("opponent", 4)]);
    expect(state.inTiebreak).toBe(true);
    expect(gamePointLabels(state, true)).toEqual({ player: "5", opponent: "4" });
  });
});

describe("replayMatch: set", () => {
  it("ends the set at 6:4", () => {
    const state = replay([...evenGames(4), ...games("player", 2)]);
    expect(state.sets).toEqual([{ player: 6, opponent: 4, tiebreak: null, superTiebreak: false }]);
    expect(state.games).toEqual({ player: 0, opponent: 0 });
  });

  it("goes on from 5:5 to 7:5", () => {
    expect(replay([...evenGames(5), ...games("player", 1)]).games).toEqual({ player: 6, opponent: 5 });
    const state = replay([...evenGames(5), ...games("player", 2)]);
    expect(state.sets).toEqual([{ player: 7, opponent: 5, tiebreak: null, superTiebreak: false }]);
  });

  it("starts a tie-break at 6:6", () => {
    const state = replay(evenGames(6));
    expect(state.inTiebreak).toBe(true);
    expect(state.games).toEqual({ player: 6, opponent: 6 });
    expect(state.sets).toEqual([]);
  });

  it("records a 7:5 tie-break as a 7:6 set", () => {
    const state = replay([...evenGames(6), ...points("opponent", 5), ...points("player", 7)]);
    expect(state.sets).toEqual([
      { player: 7, opponent: 6, tiebreak: { player: 7, opponent: 5 }, superTiebreak: false },
    ]);
    expect(state.inTiebreak).toBe(false);
    expect(state.games).toEqual({ player: 0, opponent: 0 });
    expect(state.points).toEqual({ player: 0, opponent: 0 });
  });

  it("needs a 2-point lead from 6:6 in a tie-break", () => {
    const sixAll = [...evenGames(6), ...points("player", 6), ...points("opponent", 6)];
    expect(replay([...sixAll, ...points("opponent", 1)]).points).toEqual({ player: 6, opponent: 7 });
    const state = replay([...sixAll, ...points("opponent", 2)]);
    expect(state.sets).toEqual([
      { player: 6, opponent: 7, tiebreak: { player: 6, opponent: 8 }, superTiebreak: false },
    ]);
  });

  it("needs a 2-point lead in a tie-break without advantage in games", () => {
    // The tie-break is always played with advantage, whatever the game format.
    const sixAll = [...evenGames(6), ...points("player", 6), ...points("opponent", 6)];
    const sevenSix = replay([...sixAll, ...points("player", 1)], noAdvantage);
    expect(sevenSix).toMatchObject({ inTiebreak: true, points: { player: 7, opponent: 6 }, sets: [] });
    const state = replay([...sixAll, ...points("player", 2)], noAdvantage);
    expect(state.sets).toEqual([
      { player: 7, opponent: 6, tiebreak: { player: 8, opponent: 6 }, superTiebreak: false },
    ]);
  });

  it("plays a tie-break in the third set", () => {
    // 6:0, 0:6 and 6:6 take 24 games, so the player serves game 25 and starts the tie-break.
    const thirdSet = [...games("player", 6), ...games("opponent", 6), ...evenGames(6)];
    const tiebreak = replay(thirdSet);
    expect(tiebreak).toMatchObject({ inTiebreak: true, superTiebreak: false, tiebreakTo: 7, server: "player" });
    const state = replay([...thirdSet, ...points("player", 7)]);
    expect(state.winner).toBe("player");
    expect(state.sets[2]).toEqual({
      player: 7,
      opponent: 6,
      tiebreak: { player: 7, opponent: 0 },
      superTiebreak: false,
    });
  });
});

describe("replayMatch: match", () => {
  it("has a winner after 2:0 in sets", () => {
    const state = replay(games("opponent", 12));
    expect(state.winner).toBe("opponent");
    expect(state.sets).toEqual([
      { player: 0, opponent: 6, tiebreak: null, superTiebreak: false },
      { player: 0, opponent: 6, tiebreak: null, superTiebreak: false },
    ]);
  });

  it("plays a third set at 1:1", () => {
    const state = replay([...games("player", 6), ...games("opponent", 6), ...games("player", 1)]);
    expect(state.winner).toBeNull();
    expect(state.sets).toHaveLength(2);
    expect(state.games).toEqual({ player: 1, opponent: 0 });
  });

  it.each<[string, MatchAction]>([
    ["a point", { type: "point", winner: "player" }],
    ["switch_server", switchServer],
  ])("rejects %s after the match end with its index", (_name, action) => {
    const actions = [...games("player", 12), action, action];
    expect(replayMatch(setup, actions)).toEqual({ ok: false, error: "action_after_match_end", index: 48 });
  });
});

describe("replayMatch: server", () => {
  it("alternates every game from the first server", () => {
    expect(replay([]).server).toBe("player");
    expect(replay(games("player", 1)).server).toBe("opponent");
    expect(replay(games("opponent", 2)).server).toBe("player");
    expect(replay([], { ...setup, firstServer: "opponent" }).server).toBe("opponent");
  });

  it("serves a tie-break in the order A, B, B, A, A", () => {
    // 12 games served P, O, ..., O, so the player serves the first tie-break point.
    const order = [0, 1, 2, 3, 4].map((count) => replay([...evenGames(6), ...points("player", count)]).server);
    expect(order).toEqual(["player", "opponent", "opponent", "player", "player"]);
  });

  it("gives the first game after a tie-break to the receiver of its first point", () => {
    const state = replay([...evenGames(6), ...points("player", 7)]);
    expect(state.server).toBe("opponent");
  });

  it("flips the current and later games on switch_server", () => {
    expect(replay([switchServer]).server).toBe("opponent");
    expect(replay([switchServer, ...games("player", 1)]).server).toBe("player");
    expect(replay([...games("player", 1), switchServer, ...games("player", 1)]).server).toBe("opponent");
  });

  it("flips the current tie-break point and the rest of the order on switch_server", () => {
    const tiebreak = [...evenGames(6), ...points("player", 1), switchServer];
    const order = [0, 1, 2, 3].map((count) => replay([...tiebreak, ...points("player", count)]).server);
    expect(order).toEqual(["player", "player", "opponent", "opponent"]);
    expect(replay([...tiebreak, ...points("player", 6)]).server).toBe("player");
  });
});

describe("parseMatchActions", () => {
  it("accepts a valid log", () => {
    const raw = [{ type: "point", winner: "player" }, { type: "switch_server" }, { type: "point", winner: "opponent" }];
    expect(parseMatchActions(raw)).toEqual({ ok: true, actions: raw });
  });

  it("accepts a log of the maximum length", () => {
    expect(parseMatchActions(Array.from({ length: 2000 }, () => ({ type: "switch_server" }))).ok).toBe(true);
  });

  // Literal limit on purpose: it must match the check on matches.events in the migration.
  it("rejects a log of 2001 actions", () => {
    expect(parseMatchActions(Array.from({ length: 2001 }, () => ({ type: "switch_server" })))).toEqual({ ok: false });
  });

  it.each([null, undefined, "[]", 3, { type: "switch_server" }])("rejects non-array %j", (raw) => {
    expect(parseMatchActions(raw)).toEqual({ ok: false });
  });

  it.each([
    ["an unknown type", { type: "bogus" }],
    ["a point without a winner", { type: "point" }],
    ["a point won by both", { type: "point", winner: "both" }],
    ["null", null],
    ["a string", "point"],
  ])("rejects %s", (_name, item) => {
    expect(parseMatchActions([{ type: "switch_server" }, item])).toEqual({ ok: false });
  });

  it("drops extra fields", () => {
    const raw = [
      { type: "point", winner: "player", note: "x" },
      { type: "switch_server", winner: "opponent" },
    ];
    expect(parseMatchActions(raw)).toEqual({
      ok: true,
      actions: [{ type: "point", winner: "player" }, { type: "switch_server" }],
    });
  });
});

describe("sameActions", () => {
  const log: MatchAction[] = [...points("player", 2), switchServer];

  it("matches equal logs", () => {
    expect(sameActions(log, [...points("player", 2), switchServer])).toBe(true);
    expect(sameActions([], [])).toBe(true);
  });

  it("rejects logs of different length", () => {
    expect(sameActions(log, log.slice(0, -1))).toBe(false);
  });

  it("rejects logs with a different point winner", () => {
    expect(sameActions(log, [...points("player", 1), ...points("opponent", 1), switchServer])).toBe(false);
  });

  it("rejects logs with a different action type", () => {
    expect(sameActions(log, [...points("player", 3)])).toBe(false);
  });
});

describe("extendsActions", () => {
  const log: MatchAction[] = [...points("player", 2), switchServer];

  it("accepts equal logs", () => {
    expect(extendsActions(log, [...points("player", 2), switchServer])).toBe(true);
  });

  it("accepts a sent log that extends the stored one", () => {
    expect(extendsActions(log, [...log, ...points("opponent", 1)])).toBe(true);
  });

  it("accepts an empty stored log", () => {
    expect(extendsActions([], log)).toBe(true);
  });

  it("rejects a sent log shorter than the stored one", () => {
    expect(extendsActions(log, log.slice(0, -1))).toBe(false);
  });

  it("rejects a log of the same length with a different action", () => {
    expect(extendsActions(log, [...points("player", 3)])).toBe(false);
  });

  it("rejects a sent log that differs in the middle", () => {
    const sent = [...points("player", 1), ...points("opponent", 1), switchServer, ...points("player", 1)];
    expect(extendsActions(log, sent)).toBe(false);
  });
});

function gameScore(player: number, opponent: number): MatchAction {
  return { type: "game_score", player, opponent };
}

describe("gameTarget", () => {
  it("gives a regular game 4 points with a lead of 2, or 1 without advantage", () => {
    expect(gameTarget(false, 7, true)).toEqual({ target: 4, lead: 2 });
    expect(gameTarget(false, 7, false)).toEqual({ target: 4, lead: 1 });
  });

  it("gives a tie-break its own target with a lead of 2, with or without advantage", () => {
    expect(gameTarget(true, 7, false)).toEqual({ target: 7, lead: 2 });
  });
});

describe("isReachableGameScore", () => {
  it.each<[string, number, 1 | 2, string[], boolean]>([
    ["in progress with advantage", 4, 2, ["3:2", "3:3", "4:3", "4:4", "6:5"], true],
    ["won with advantage", 4, 2, ["4:0", "4:2", "5:3"], true],
    ["past the end with advantage", 4, 2, ["5:0", "5:2", "6:3"], false],
    ["in progress or won without advantage", 4, 1, ["3:3", "4:3"], true],
    ["past the end without advantage", 4, 1, ["4:4", "5:3"], false],
    ["in progress or won in a tie-break", 7, 2, ["6:6", "8:7", "7:5", "9:7"], true],
    ["past the end in a tie-break", 7, 2, ["8:5"], false],
  ])("%s", (_name, target, lead, scores, expected) => {
    for (const [player, opponent] of scores.map((score) => score.split(":").map(Number))) {
      expect(isReachableGameScore({ player, opponent }, target, lead), `${player}:${opponent}`).toBe(expected);
      expect(isReachableGameScore({ player: opponent, opponent: player }, target, lead), `${opponent}:${player}`).toBe(
        expected,
      );
    }
  });

  it.each([
    [-1, 0],
    [1.5, 0],
  ])("rejects %s:%s", (player, opponent) => {
    expect(isReachableGameScore({ player, opponent }, 4, 2)).toBe(false);
  });
});

describe("replayMatch: game_score", () => {
  it("keeps an in-progress game open with the same server", () => {
    const state = replay([...points("player", 1), gameScore(3, 2)]);
    expect(state.points).toEqual({ player: 3, opponent: 2 });
    expect(gamePointLabels(state, true)).toEqual({ player: "40", opponent: "30" });
    expect(state.games).toEqual({ player: 0, opponent: 0 });
    expect(state.server).toBe("player");
  });

  it("closes a won game and changes the server", () => {
    const state = replay([gameScore(4, 2)]);
    expect(state.games).toEqual({ player: 1, opponent: 0 });
    expect(state.points).toEqual({ player: 0, opponent: 0 });
    expect(state.server).toBe("opponent");
  });

  it("labels entered scores past deuce", () => {
    expect(gamePointLabels(replay([gameScore(4, 3)]), true)).toEqual({ player: "AD", opponent: "40" });
    expect(gamePointLabels(replay([gameScore(6, 5)]), true)).toEqual({ player: "AD", opponent: "40" });
    expect(gamePointLabels(replay([gameScore(5, 6)]), true)).toEqual({ player: "40", opponent: "AD" });
  });

  it("follows the format without advantage", () => {
    expect(replay([gameScore(4, 3)], noAdvantage).games).toEqual({ player: 1, opponent: 0 });
    const actions = [...points("player", 1), gameScore(4, 4)];
    expect(replayMatch(noAdvantage, actions)).toEqual({ ok: false, error: "invalid_game_score", index: 1 });
  });

  it("rejects a score the game would have ended before", () => {
    expect(replayMatch(setup, [gameScore(6, 3)])).toEqual({ ok: false, error: "invalid_game_score", index: 0 });
  });

  it("closes the set with a game-ending entry at 5:4", () => {
    const state = replay([...evenGames(4), ...games("player", 1), gameScore(4, 1)]);
    expect(state.sets).toEqual([{ player: 6, opponent: 4, tiebreak: null, superTiebreak: false }]);
    expect(state.games).toEqual({ player: 0, opponent: 0 });
  });

  it("serves a tie-break entry as after the same number of points", () => {
    const entered = replay([...evenGames(6), gameScore(5, 3)]);
    const played = replay([...evenGames(6), ...points("player", 5), ...points("opponent", 3)]);
    expect(entered.inTiebreak).toBe(true);
    expect(entered.server).toBe(played.server);
  });

  it("closes the set 7:6 with a won tie-break entry", () => {
    const state = replay([...evenGames(6), gameScore(7, 5)]);
    expect(state.sets).toEqual([
      { player: 7, opponent: 6, tiebreak: { player: 7, opponent: 5 }, superTiebreak: false },
    ]);
    expect(state.inTiebreak).toBe(false);
    expect(state.server).toBe("opponent");
  });

  it("rejects a tie-break score past its end", () => {
    const actions = [...evenGames(6), gameScore(8, 5)];
    expect(replayMatch(setup, actions)).toEqual({ ok: false, error: "invalid_game_score", index: 48 });
  });

  it("decides the match with an entry ending the deciding set", () => {
    const state = replay([...games("player", 6), ...games("opponent", 6), ...evenGames(6), gameScore(3, 7)]);
    expect(state.winner).toBe("opponent");
    expect(state.sets[2]).toEqual({
      player: 6,
      opponent: 7,
      tiebreak: { player: 3, opponent: 7 },
      superTiebreak: false,
    });
  });

  it("rejects game_score after the match end", () => {
    const actions = [...games("player", 12), gameScore(1, 0)];
    expect(replayMatch(setup, actions)).toEqual({ ok: false, error: "action_after_match_end", index: 48 });
  });
});

describe("replayMatch: history", () => {
  it("starts empty", () => {
    expect(replay([]).history).toEqual([]);
  });

  it("records games won on points", () => {
    const state = replay([...games("player", 1), ...points("player", 2), ...points("opponent", 4)]);
    expect(state.history).toEqual([
      {
        set: 1,
        game: 1,
        server: "player",
        winner: "player",
        points: { player: 4, opponent: 0 },
        tiebreak: false,
        superTiebreak: false,
        manual: false,
        setScore: { player: 1, opponent: 0 },
      },
      {
        set: 1,
        game: 2,
        server: "opponent",
        winner: "opponent",
        points: { player: 2, opponent: 4 },
        tiebreak: false,
        superTiebreak: false,
        manual: false,
        setScore: { player: 1, opponent: 1 },
      },
    ]);
  });

  it("numbers games within each set and keeps the final set score", () => {
    const state = replay([...games("player", 6), ...games("opponent", 1)]);
    expect(state.history).toHaveLength(7);
    expect(state.history[5]).toMatchObject({ set: 1, game: 6, setScore: { player: 6, opponent: 0 } });
    expect(state.history[6]).toMatchObject({ set: 2, game: 1, setScore: { player: 0, opponent: 1 } });
  });

  it("marks a game with an entered score as manual", () => {
    const state = replay([...points("player", 1), gameScore(4, 1), ...games("opponent", 1)]);
    expect(state.history[0]).toMatchObject({ winner: "player", points: { player: 4, opponent: 1 }, manual: true });
    expect(state.history[1]).toMatchObject({ winner: "opponent", manual: false });
  });

  it("records a tie-break with the server of its first point", () => {
    const state = replay([...evenGames(6), ...points("opponent", 5), ...points("player", 7)]);
    expect(state.history.at(-1)).toEqual({
      set: 1,
      game: 13,
      server: "player",
      winner: "player",
      points: { player: 7, opponent: 5 },
      tiebreak: true,
      superTiebreak: false,
      manual: false,
      setScore: { player: 7, opponent: 6 },
    });
  });

  it("records the tie-break starter after switch_server", () => {
    const state = replay([...evenGames(6), ...points("player", 3), switchServer, ...points("player", 4)]);
    expect(state.history.at(-1)).toMatchObject({ tiebreak: true, server: "opponent" });
  });

  it("records the corrected server after switch_server during a game", () => {
    const state = replay([...points("player", 1), switchServer, ...points("player", 3)]);
    expect(state.history[0]).toMatchObject({ server: "opponent", winner: "player" });
    expect(state.server).toBe("player");
  });
});

describe("parseMatchActions: game_score", () => {
  it("accepts a valid game_score", () => {
    const raw = [gameScore(0, 99), gameScore(4, 2)];
    expect(parseMatchActions(raw)).toEqual({ ok: true, actions: raw });
  });

  it.each([
    ["a negative count", { type: "game_score", player: -1, opponent: 0 }],
    ["a fractional count", { type: "game_score", player: 1.5, opponent: 0 }],
    ["a count above 99", { type: "game_score", player: 100, opponent: 0 }],
    ["a missing count", { type: "game_score", player: 3 }],
    ["a string count", { type: "game_score", player: "3", opponent: 0 }],
  ])("rejects %s", (_name, item) => {
    expect(parseMatchActions([item])).toEqual({ ok: false });
  });

  it("drops extra fields", () => {
    const raw = [{ type: "game_score", player: 3, opponent: 2, winner: "player" }];
    expect(parseMatchActions(raw)).toEqual({ ok: true, actions: [gameScore(3, 2)] });
  });
});

describe("sameActions and extendsActions: game_score", () => {
  it("compares both counts", () => {
    expect(sameActions([gameScore(3, 2)], [gameScore(3, 2)])).toBe(true);
    expect(sameActions([gameScore(3, 2)], [gameScore(2, 3)])).toBe(false);
    expect(sameActions([gameScore(3, 2)], [gameScore(3, 1)])).toBe(false);
    expect(extendsActions([gameScore(3, 2)], [gameScore(3, 2), switchServer])).toBe(true);
    expect(extendsActions([gameScore(3, 2)], [gameScore(4, 2), switchServer])).toBe(false);
  });
});

const shortSets: MatchSetup = { ...setup, format: "short_sets" };
const superTiebreak: MatchSetup = { ...setup, format: "two_sets_super_tiebreak" };
// 1:1 in sets after 12 games, so the player serves next.
const setAll: MatchAction[] = [...games("player", 6), ...games("opponent", 6)];

describe("replayMatch: short sets", () => {
  it("ends the set at 4:0", () => {
    const state = replay(games("player", 4), shortSets);
    expect(state.sets).toEqual([{ player: 4, opponent: 0, tiebreak: null, superTiebreak: false }]);
  });

  it("goes on from 4:3 and ends the set at 5:3", () => {
    expect(replay([...evenGames(3), ...games("player", 1)], shortSets).sets).toEqual([]);
    const state = replay([...evenGames(3), ...games("player", 2)], shortSets);
    expect(state.sets).toEqual([{ player: 5, opponent: 3, tiebreak: null, superTiebreak: false }]);
  });

  it("starts a tie-break to 7 at 4:4", () => {
    const state = replay(evenGames(4), shortSets);
    expect(state).toMatchObject({ inTiebreak: true, tiebreakTo: 7, superTiebreak: false });
    const won = replay([...evenGames(4), ...points("player", 7)], shortSets);
    expect(won.sets).toEqual([{ player: 5, opponent: 4, tiebreak: { player: 7, opponent: 0 }, superTiebreak: false }]);
  });

  it("ends the match after 2 sets", () => {
    const state = replay(games("player", 8), shortSets);
    expect(state.winner).toBe("player");
    expect(state.sets).toHaveLength(2);
  });

  it("ends the game on the point after 3:3 without advantage", () => {
    const state = replay([...deuce, ...points("player", 1)], { ...shortSets, withAdvantage: false });
    expect(state.games).toEqual({ player: 1, opponent: 0 });
  });

  it("serves the tie-break at 4:4 in the order A, B, B, A, A", () => {
    // 8 games served P, O, ..., O, so the player serves game 9 and starts the tie-break.
    const order = [0, 1, 2, 3, 4].map(
      (count) => replay([...evenGames(4), ...points("player", count)], shortSets).server,
    );
    expect(order).toEqual(["player", "opponent", "opponent", "player", "player"]);
    // The receiver of the first tie-break point serves the next game.
    expect(replay([...evenGames(4), ...points("player", 7)], shortSets).server).toBe("opponent");
  });

  it("plays a full third set at 1:1 in sets, not a super tie-break", () => {
    // 4:0 and 0:4 take 8 games, so the player serves game 9.
    const state = replay([...games("player", 4), ...games("opponent", 4)], shortSets);
    expect(state).toMatchObject({
      winner: null,
      inTiebreak: false,
      superTiebreak: false,
      games: { player: 0, opponent: 0 },
      server: "player",
    });
    expect(state.sets).toEqual([
      { player: 4, opponent: 0, tiebreak: null, superTiebreak: false },
      { player: 0, opponent: 4, tiebreak: null, superTiebreak: false },
    ]);
    const won = replay([...games("player", 4), ...games("opponent", 4), ...games("player", 4)], shortSets);
    expect(won.winner).toBe("player");
    expect(won.sets).toHaveLength(3);
  });

  it("validates a tie-break game_score at 4:4 against a target of 7", () => {
    const state = replay([...evenGames(4), gameScore(7, 5)], shortSets);
    expect(state.sets).toEqual([
      { player: 5, opponent: 4, tiebreak: { player: 7, opponent: 5 }, superTiebreak: false },
    ]);
    // 8 games of 4 points each come before the entry.
    expect(replayMatch(shortSets, [...evenGames(4), gameScore(8, 5)])).toEqual({
      ok: false,
      error: "invalid_game_score",
      index: 32,
    });
  });

  it("needs a 2-point lead in the tie-break without advantage in games", () => {
    const noAdvantageShort: MatchSetup = { ...shortSets, withAdvantage: false };
    const sixAll = [...evenGames(4), ...points("player", 6), ...points("opponent", 6)];
    const sevenSix = replay([...sixAll, ...points("player", 1)], noAdvantageShort);
    expect(sevenSix).toMatchObject({ inTiebreak: true, points: { player: 7, opponent: 6 }, sets: [] });
    const state = replay([...sixAll, ...points("player", 2)], noAdvantageShort);
    expect(state.sets).toEqual([
      { player: 5, opponent: 4, tiebreak: { player: 8, opponent: 6 }, superTiebreak: false },
    ]);
  });
});

describe("replayMatch: super tie-break", () => {
  it("starts instead of a third set at 1:1", () => {
    const state = replay(setAll, superTiebreak);
    expect(state).toMatchObject({ inTiebreak: true, superTiebreak: true, tiebreakTo: 10, winner: null });
    expect(state.games).toEqual({ player: 0, opponent: 0 });
    expect(state.server).toBe("player");
  });

  it("is served first by the next server in the rotation", () => {
    // 7:5 and 3:6 take 21 games served P, O, ..., P, so the opponent serves next.
    const actions = [...evenGames(5), ...games("player", 2), ...evenGames(3), ...games("opponent", 3)];
    const order = [0, 1, 2, 3].map((count) => replay([...actions, ...points("player", count)], superTiebreak).server);
    expect(order).toEqual(["opponent", "player", "player", "opponent"]);
  });

  it("follows a second set decided in a tie-break", () => {
    // The set tie-break is started by the player, so the opponent serves the super tie-break first.
    const state = replay([...games("player", 6), ...evenGames(6), ...points("opponent", 7)], superTiebreak);
    expect(state).toMatchObject({ inTiebreak: true, superTiebreak: true, server: "opponent" });
  });

  it("goes on at 9:9 and 10:9", () => {
    const nineAll = [...setAll, ...points("player", 9), ...points("opponent", 9)];
    expect(replay(nineAll, superTiebreak).winner).toBeNull();
    const state = replay([...nineAll, ...points("player", 1)], superTiebreak);
    expect(state.winner).toBeNull();
    expect(state.points).toEqual({ player: 10, opponent: 9 });
  });

  it("needs a 2-point lead without advantage in games", () => {
    const nineAll = [...setAll, ...points("player", 9), ...points("opponent", 9)];
    const state = replay([...nineAll, ...points("player", 1)], { ...superTiebreak, withAdvantage: false });
    expect(state).toMatchObject({ winner: null, inTiebreak: true, points: { player: 10, opponent: 9 } });
  });

  it.each([
    [10, 8],
    [11, 9],
  ])("ends the match at %i:%i", (won, lost) => {
    const state = replay(
      [...setAll, ...points("player", lost), ...points("opponent", lost), ...points("player", won - lost)],
      superTiebreak,
    );
    expect(state.winner).toBe("player");
    expect(state.inTiebreak).toBe(false);
    expect(state.superTiebreak).toBe(false);
    expect(state.sets[2]).toEqual({
      player: 1,
      opponent: 0,
      tiebreak: { player: won, opponent: lost },
      superTiebreak: true,
    });
  });

  it("rejects an action after it ends the match", () => {
    const actions = [...setAll, ...points("opponent", 10), ...points("player", 1)];
    expect(replayMatch(superTiebreak, actions)).toEqual({ ok: false, error: "action_after_match_end", index: 58 });
  });

  it("is not played at 2:0 in sets", () => {
    const state = replay(games("player", 12), superTiebreak);
    expect(state.winner).toBe("player");
    expect(state.sets).toHaveLength(2);
    expect(state.superTiebreak).toBe(false);
  });

  it("is not played in a format with a full deciding set", () => {
    const state = replay(setAll);
    expect(state).toMatchObject({ inTiebreak: false, superTiebreak: false, tiebreakTo: 7 });
  });

  it("validates game_score against a target of 10", () => {
    const inProgress = replay([...setAll, gameScore(7, 5)], superTiebreak);
    expect(inProgress).toMatchObject({ winner: null, inTiebreak: true, points: { player: 7, opponent: 5 } });
    expect(replay([...setAll, gameScore(10, 8)], superTiebreak).winner).toBe("player");
    expect(replayMatch(superTiebreak, [...setAll, gameScore(11, 8)])).toEqual({
      ok: false,
      error: "invalid_game_score",
      index: 48,
    });
  });

  it("flips the starter on switch_server and records it in history", () => {
    expect(replay([...setAll, switchServer], superTiebreak).server).toBe("opponent");
    const state = replay([...setAll, switchServer, ...points("opponent", 10)], superTiebreak);
    expect(state.history.at(-1)).toEqual({
      set: 3,
      game: 1,
      server: "opponent",
      winner: "opponent",
      points: { player: 0, opponent: 10 },
      tiebreak: true,
      superTiebreak: true,
      manual: false,
      setScore: { player: 0, opponent: 1 },
    });
  });
});

describe("replayMatch: mixed sequences", () => {
  it("records the switched server of a game ended by game_score", () => {
    // switch_server gives game 1 to the opponent; the entry ends it, so the player serves game 2.
    const state = replay([switchServer, gameScore(4, 0)]);
    expect(state.history[0]).toMatchObject({ server: "opponent", winner: "player", manual: true });
    expect(state.server).toBe("player");
  });

  it("makes the opponent start the tie-break on switch_server before its first point", () => {
    const tiebreak = [...evenGames(6), switchServer];
    const order = [0, 1, 2, 3].map((count) => replay([...tiebreak, ...points("player", count)]).server);
    expect(order).toEqual(["opponent", "player", "player", "opponent"]);
    const state = replay([...tiebreak, ...points("player", 7)]);
    expect(state.history.at(-1)).toMatchObject({ tiebreak: true, server: "opponent", winner: "player" });
  });
});

// Fields of the state that undo must restore, with history reduced to its length.
type UndoView = Omit<MatchState, "history"> & { historyLength: number };

function undoView(state: MatchState): UndoView {
  const { history, ...rest } = state;
  return { ...rest, historyLength: history.length };
}

const zero = { player: 0, opponent: 0 };
const sixLove = { player: 6, opponent: 0, tiebreak: null, superTiebreak: false };

// Expected values come from the rules, not from replayMatch: with the player serving first,
// odd games (counted across sets) are served by the player and even games by the opponent;
// a tie-break is started by the server of its game and served A, B, B, A, A, ...
// Undo drops the last action and replays the rest, so the state after undo is replay(before).
// The guarantee is therefore the two independent literals: before matches the rules, and the
// action changes it exactly as the rules say. Comparing replay(before) with itself proves nothing.
describe("replayMatch: undo", () => {
  it.each<{
    name: string;
    matchSetup?: MatchSetup;
    before: MatchAction[];
    action: MatchAction;
    expectedBefore: UndoView;
    expectedAfter: UndoView;
    // The game the action closed: its server, winner and whether its score was entered.
    lastGame?: { server: Side; winner: Side; manual: boolean };
  }>([
    {
      // 40:0 in game 1, served by the player; the point ends it and game 2 goes to the opponent.
      name: "a: a point ending the game",
      before: points("player", 3),
      action: { type: "point", winner: "player" },
      expectedBefore: {
        sets: [],
        games: zero,
        points: { player: 3, opponent: 0 },
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "player",
        winner: null,
        historyLength: 0,
      },
      expectedAfter: {
        sets: [],
        games: { player: 1, opponent: 0 },
        points: zero,
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "opponent",
        winner: null,
        historyLength: 1,
      },
      lastGame: { server: "player", winner: "player", manual: false },
    },
    {
      // 5 games played, so the opponent serves game 6; winning it closes the set 6:0 and game 7 is the player's.
      name: "b: a point ending the set",
      before: [...games("player", 5), ...points("player", 3)],
      action: { type: "point", winner: "player" },
      expectedBefore: {
        sets: [],
        games: { player: 5, opponent: 0 },
        points: { player: 3, opponent: 0 },
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "opponent",
        winner: null,
        historyLength: 5,
      },
      expectedAfter: {
        sets: [sixLove],
        games: zero,
        points: zero,
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "player",
        winner: null,
        historyLength: 6,
      },
      lastGame: { server: "opponent", winner: "player", manual: false },
    },
    {
      // 12 games played, so the player starts the tie-break (game 13). Point 12 at 6:5 is served
      // A, B, B, A, A, B, B, A, A, B, B, A -> player. The tie-break counts as game 13, so game 14 is the opponent's.
      name: "c: a point ending the set tie-break",
      before: [...evenGames(6), ...points("player", 6), ...points("opponent", 5)],
      action: { type: "point", winner: "player" },
      expectedBefore: {
        sets: [],
        games: { player: 6, opponent: 6 },
        points: { player: 6, opponent: 5 },
        inTiebreak: true,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "player",
        winner: null,
        historyLength: 12,
      },
      expectedAfter: {
        sets: [{ player: 7, opponent: 6, tiebreak: { player: 7, opponent: 5 }, superTiebreak: false }],
        games: zero,
        points: zero,
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "opponent",
        winner: null,
        historyLength: 13,
      },
      lastGame: { server: "player", winner: "player", manual: false },
    },
    {
      // 11 games played, so the opponent serves game 12 at 6:5; winning it gives 6:6 and a tie-break
      // started by the player, who serves game 13.
      name: "d: a point opening the tie-break",
      before: [...evenGames(5), ...games("player", 1), ...points("opponent", 3)],
      action: { type: "point", winner: "opponent" },
      expectedBefore: {
        sets: [],
        games: { player: 6, opponent: 5 },
        points: { player: 0, opponent: 3 },
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "opponent",
        winner: null,
        historyLength: 11,
      },
      expectedAfter: {
        sets: [],
        games: { player: 6, opponent: 6 },
        points: zero,
        inTiebreak: true,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "player",
        winner: null,
        historyLength: 12,
      },
      lastGame: { server: "opponent", winner: "opponent", manual: false },
    },
    {
      // 11 games played (6:0, 5:0), so the opponent serves game 12; winning it ends the match 2:0 in sets.
      // The server still alternates after the last game, so the player would serve game 13.
      name: "e: a point ending the match",
      before: [...games("player", 11), ...points("player", 3)],
      action: { type: "point", winner: "player" },
      expectedBefore: {
        sets: [sixLove],
        games: { player: 5, opponent: 0 },
        points: { player: 3, opponent: 0 },
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "opponent",
        winner: null,
        historyLength: 11,
      },
      expectedAfter: {
        sets: [sixLove, sixLove],
        games: zero,
        points: zero,
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "player",
        winner: "player",
        historyLength: 12,
      },
      lastGame: { server: "opponent", winner: "player", manual: false },
    },
    {
      // The player starts the tie-break, so point 2 is the opponent's; switch_server makes the opponent
      // the starter, so point 2 becomes the player's.
      name: "f: switch_server in a tie-break",
      before: [...evenGames(6), ...points("player", 1)],
      action: switchServer,
      expectedBefore: {
        sets: [],
        games: { player: 6, opponent: 6 },
        points: { player: 1, opponent: 0 },
        inTiebreak: true,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "opponent",
        winner: null,
        historyLength: 12,
      },
      expectedAfter: {
        sets: [],
        games: { player: 6, opponent: 6 },
        points: { player: 1, opponent: 0 },
        inTiebreak: true,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "player",
        winner: null,
        historyLength: 12,
      },
    },
    {
      // Game 2 is served by the opponent; the entry 2:4 ends it for the opponent, so game 3 is the player's.
      name: "g: game_score ending the game",
      before: [...games("player", 1), ...points("opponent", 1)],
      action: gameScore(2, 4),
      expectedBefore: {
        sets: [],
        games: { player: 1, opponent: 0 },
        points: { player: 0, opponent: 1 },
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "opponent",
        winner: null,
        historyLength: 1,
      },
      expectedAfter: {
        sets: [],
        games: { player: 1, opponent: 1 },
        points: zero,
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "player",
        winner: null,
        historyLength: 2,
      },
      lastGame: { server: "opponent", winner: "opponent", manual: true },
    },
    {
      // 11 games played (6:0, 0:5), so the opponent serves game 12; winning it makes 1:1 in sets and
      // opens the super tie-break to 10, started by the player as the next server.
      name: "h: a point opening the super tie-break",
      matchSetup: superTiebreak,
      before: [...games("player", 6), ...games("opponent", 5), ...points("opponent", 3)],
      action: { type: "point", winner: "opponent" },
      expectedBefore: {
        sets: [sixLove],
        games: { player: 0, opponent: 5 },
        points: { player: 0, opponent: 3 },
        inTiebreak: false,
        tiebreakTo: 7,
        superTiebreak: false,
        server: "opponent",
        winner: null,
        historyLength: 11,
      },
      expectedAfter: {
        sets: [sixLove, { player: 0, opponent: 6, tiebreak: null, superTiebreak: false }],
        games: zero,
        points: zero,
        inTiebreak: true,
        tiebreakTo: 10,
        superTiebreak: true,
        server: "player",
        winner: null,
        historyLength: 12,
      },
      lastGame: { server: "opponent", winner: "opponent", manual: false },
    },
  ])("$name", ({ matchSetup = setup, before, action, expectedBefore, expectedAfter, lastGame }) => {
    expect(expectedAfter).not.toEqual(expectedBefore);

    expect(undoView(replay(before, matchSetup))).toEqual(expectedBefore);

    const after = replay([...before, action], matchSetup);
    expect(undoView(after)).toEqual(expectedAfter);
    if (lastGame !== undefined) {
      expect(after.history.at(-1)).toMatchObject(lastGame);
    }
  });

  it("leaves an earlier result unchanged after replaying a longer log", () => {
    // Points, switch_server and game_score in regular games, a tie-break with switch_server and
    // game_score, then a few games of the next set.
    const log: MatchAction[] = [
      ...points("player", 2),
      switchServer,
      ...points("opponent", 1),
      gameScore(4, 2),
      ...points("opponent", 4),
      ...evenGames(5),
      ...points("player", 3),
      switchServer,
      ...points("opponent", 2),
      gameScore(6, 6),
      ...points("player", 2),
      ...games("opponent", 2),
      ...points("player", 1),
      gameScore(3, 3),
    ];
    // 1:1 after two games, 6:6 after evenGames(5), tie-break 8:6 after the entry 6:6 and two points.
    expect(replay(log).sets).toEqual([
      { player: 7, opponent: 6, tiebreak: { player: 8, opponent: 6 }, superTiebreak: false },
    ]);

    for (let length = 0; length <= log.length; length++) {
      const prefix = replay(log.slice(0, length));
      const snapshot = structuredClone(prefix);
      const full = replay(log);
      expect(prefix, `prefix of ${length}`).toEqual(snapshot);
      expect(full.history.slice(0, prefix.history.length), `prefix of ${length}`).toEqual(prefix.history);
    }
  });
});
