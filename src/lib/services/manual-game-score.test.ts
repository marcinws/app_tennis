import { describe, expect, it } from "vitest";

import {
  AD,
  LOSER_CHOICES,
  chooseProgress,
  clampLoserPoints,
  initialProgress,
  isFromDeuce,
  progressChoices,
  wonGameScore,
} from "./manual-game-score";
import { gameTarget, isReachableGameScore, other, type Score, type Side } from "./scoring";

const SIDES = ["player", "opponent"] as const;

function hasWon(score: Score, side: Side, target: number, lead: number): boolean {
  return score[side] >= target && score[side] - score[other(side)] >= lead;
}

function isWon(score: Score, target: number, lead: number): boolean {
  return SIDES.some((side) => hasWon(score, side, target, lead));
}

// Progress pairs the panel can show: any regular count each, plus AD against 40 with advantage.
function progressStates(withAdvantage: boolean): Score[] {
  const states: Score[] = [];
  for (const player of LOSER_CHOICES) {
    for (const opponent of LOSER_CHOICES) {
      states.push({ player, opponent });
    }
  }
  if (withAdvantage) {
    states.push({ player: AD, opponent: 3 }, { player: 3, opponent: AD });
  }
  return states;
}

describe("initialProgress", () => {
  it.each([
    [
      { player: 5, opponent: 5 },
      { player: 3, opponent: 3 },
    ],
    [
      { player: 6, opponent: 5 },
      { player: 4, opponent: 3 },
    ],
    [
      { player: 4, opponent: 6 },
      { player: 3, opponent: 4 },
    ],
    [
      { player: 2, opponent: 1 },
      { player: 2, opponent: 1 },
    ],
    // Deuce reached exactly, advantage by one point, and 40 against 15.
    [
      { player: 3, opponent: 3 },
      { player: 3, opponent: 3 },
    ],
    [
      { player: 4, opponent: 3 },
      { player: 4, opponent: 3 },
    ],
    [
      { player: 3, opponent: 1 },
      { player: 3, opponent: 1 },
    ],
  ])("folds %j into %j", (points, expected) => {
    expect(initialProgress(points)).toEqual(expected);
  });
});

describe("clampLoserPoints", () => {
  it.each([
    [0, 0],
    [2, 2],
    [3, 3],
    [5, 3],
  ])("caps %i at %i", (points, expected) => {
    expect(clampLoserPoints(points)).toBe(expected);
  });
});

describe("isFromDeuce", () => {
  it("is true only for a loser at 40", () => {
    expect(LOSER_CHOICES.filter((points) => isFromDeuce(points))).toEqual([3]);
  });
});

describe("chooseProgress", () => {
  it("sets AD for the player and the opponent to 40", () => {
    expect(chooseProgress({ player: 0, opponent: 2 }, "player", AD)).toEqual({ player: 4, opponent: 3 });
  });

  it("drops the opponent's AD to 40 when the player picks a regular count", () => {
    expect(chooseProgress({ player: 3, opponent: AD }, "player", 2)).toEqual({ player: 2, opponent: 3 });
  });
});

describe("wonGameScore", () => {
  it("needs two more points from deuce with advantage", () => {
    expect(wonGameScore("player", 3, true)).toEqual({ player: 5, opponent: 3 });
  });

  it("wins on the deciding point at 40:40 without advantage", () => {
    expect(wonGameScore("player", 3, false)).toEqual({ player: 4, opponent: 3 });
  });

  it("gives the opponent four points against the player's count", () => {
    expect(wonGameScore("opponent", 1, true)).toEqual({ player: 1, opponent: 4 });
  });
});

describe.each([true, false])("panel choices with advantage %s", (withAdvantage) => {
  const { target, lead } = gameTarget(false, 7, withAdvantage);
  const choices = progressChoices(withAdvantage);

  it.each(SIDES)("every won game for %s is reachable and won", (winner) => {
    for (const loserPoints of LOSER_CHOICES) {
      const score = wonGameScore(winner, loserPoints, withAdvantage);
      expect(isReachableGameScore(score, target, lead), JSON.stringify(score)).toBe(true);
      expect(hasWon(score, winner, target, lead), JSON.stringify(score)).toBe(true);
    }
  });

  it.each(SIDES)("every progress choice for %s is reachable and not yet won", (side) => {
    for (const start of progressStates(withAdvantage)) {
      for (const points of choices) {
        const score = chooseProgress(start, side, points);
        const context = `${JSON.stringify(start)} + ${side}=${points} -> ${JSON.stringify(score)}`;
        expect(isReachableGameScore(score, target, lead), context).toBe(true);
        expect(isWon(score, target, lead), context).toBe(false);
      }
    }
  });
});
