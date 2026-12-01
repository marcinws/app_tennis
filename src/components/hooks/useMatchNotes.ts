import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { MatchNote, MatchObservation } from "@/types";
import { createMatchNotesStore } from "./match-notes-store";

export type { MatchNotesSnapshot, MatchNotesStatus, MatchNotesStatusKind } from "./match-notes-store";

export function useMatchNotes({
  matchId,
  initialObservations,
  initialNotes,
}: {
  matchId: string;
  initialObservations: MatchObservation[];
  initialNotes: MatchNote[];
}) {
  // Created once per mount; the server props only seed the confirmed state.
  const [store] = useState(() =>
    createMatchNotesStore(matchId, { observations: initialObservations, notes: initialNotes }),
  );
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);

  useEffect(() => {
    store.start();
    return () => {
      store.stop();
    };
  }, [store]);

  const addObservation = useCallback(
    (goalId: string) => {
      store.addObservation(goalId);
    },
    [store],
  );
  const removeObservation = useCallback(
    (id: string) => {
      store.removeObservation(id);
    },
    [store],
  );
  const dismissRejected = useCallback(() => {
    store.dismissRejected();
  }, [store]);
  const addNote = useCallback(
    (text: string) => {
      store.addNote(text);
    },
    [store],
  );
  const removeNote = useCallback(
    (id: string) => {
      store.removeNote(id);
    },
    [store],
  );

  return { ...snapshot, addObservation, removeObservation, addNote, removeNote, dismissRejected };
}
