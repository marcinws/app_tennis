import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { MatchAction } from "@/lib/services/scoring";
import { createMatchLogStore } from "./match-log-store";

export type { MatchLogSnapshot, MatchLogStatus, MatchLogStatusKind } from "./match-log-store";

export function useMatchLog({
  matchId,
  initialActions,
  initialRevision,
}: {
  matchId: string;
  initialActions: MatchAction[];
  initialRevision: number;
}) {
  // Created once per mount; the server props only seed the first render and the start-up choice.
  const [store] = useState(() => createMatchLogStore(matchId, { actions: initialActions, revision: initialRevision }));
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);

  useEffect(() => {
    store.start();
    return () => {
      store.stop();
    };
  }, [store]);

  const record = useCallback(
    (action: MatchAction) => {
      store.record(action);
    },
    [store],
  );
  const undo = useCallback(() => {
    store.undo();
  }, [store]);
  const keepServer = useCallback(() => {
    store.keepServer();
  }, [store]);
  const keepMine = useCallback(() => {
    store.keepMine();
  }, [store]);

  return { ...snapshot, record, undo, keepServer, keepMine };
}
