import { other, type Score, type Side } from "./scoring";

// Regular game choices as point counts; 4 stands for AD.
export const LOSER_CHOICES = [0, 1, 2, 3] as const;
export const AD = 4;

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
export function chooseProgress(score: Score, side: Side, points: number): Score {
  if (points === AD) {
    return scoreFor(side, AD, 3);
  }
  const rivalPoints = score[other(side)];
  return scoreFor(side, points, rivalPoints === AD ? 3 : rivalPoints);
}

// Score of a game won by `winner` with the loser at `loserPoints`.
// From 40 the loser forces deuce: with advantage the winner needs two more points.
export function wonGameScore(winner: Side, loserPoints: number, withAdvantage: boolean): Score {
  const fromDeuce = loserPoints === 3;
  return scoreFor(winner, fromDeuce && withAdvantage ? 5 : 4, loserPoints);
}
