import { other, type Score, type Side } from "./scoring";

// Regular game choices as point counts; 4 stands for AD.
export const LOSER_CHOICES = [0, 1, 2, 3] as const;
export const AD = 4;

// Points of the side that lost a regular game: 0, 15, 30 or 40.
export type LoserPoints = (typeof LOSER_CHOICES)[number];
// A choice for one side of an in-progress game: a regular count or AD.
export type ProgressChoice = LoserPoints | typeof AD;

// Choices offered for one side of an in-progress game; AD only with advantage.
export function progressChoices(withAdvantage: boolean): readonly ProgressChoice[] {
  return withAdvantage ? [...LOSER_CHOICES, AD] : LOSER_CHOICES;
}

// Score with `side` at `points` and the other side at `rivalPoints`.
function scoreFor(side: Side, points: number, rivalPoints: number): Score {
  return side === "player" ? { player: points, opponent: rivalPoints } : { player: rivalPoints, opponent: points };
}

// In-progress counts from the current score; deuce and advantage fold into 3:3, 4:3 or 3:4.
export function initialProgress(points: Score): Score {
  const { player, opponent } = points;
  if (player >= 3 && opponent >= 3) {
    if (player === opponent) {
      return { player: 3, opponent: 3 };
    }
    return player > opponent ? { player: AD, opponent: 3 } : { player: 3, opponent: AD };
  }
  return { player: Math.min(player, 3), opponent: Math.min(opponent, 3) };
}

// AD needs the other side at 40, so choosing either keeps the pair valid.
export function chooseProgress(score: Score, side: Side, points: ProgressChoice): Score {
  if (points === AD) {
    return scoreFor(side, AD, 3);
  }
  const rivalPoints = score[other(side)];
  return scoreFor(side, points, rivalPoints === AD ? 3 : rivalPoints);
}

// The loser's points in the current game, capped at 40.
export function clampLoserPoints(points: number): LoserPoints {
  return LOSER_CHOICES[Math.min(Math.max(points, 0), 3)];
}

// A game lost from 40 went through 40:40.
export function isFromDeuce(loserPoints: LoserPoints): boolean {
  return loserPoints === 3;
}

// Score of a game won by `winner` with the loser at `loserPoints`.
// From 40 the loser forces deuce: with advantage the winner needs two more points.
export function wonGameScore(winner: Side, loserPoints: LoserPoints, withAdvantage: boolean): Score {
  return scoreFor(winner, isFromDeuce(loserPoints) && withAdvantage ? 5 : 4, loserPoints);
}
