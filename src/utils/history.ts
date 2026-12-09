export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  maxEntries: number;
}

export function createHistoryState<T>(initial: T, maxEntries = 60): HistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
    maxEntries,
  };
}

export function commitHistory<T>(state: HistoryState<T>, nextPresent: T): HistoryState<T> {
  if (Object.is(state.present, nextPresent)) {
    return state;
  }
  const nextPast = [...state.past, state.present];
  if (nextPast.length > state.maxEntries) {
    nextPast.shift();
  }
  return {
    ...state,
    past: nextPast,
    present: nextPresent,
    future: [],
  };
}

export function replacePresentWithoutHistory<T>(
  state: HistoryState<T>,
  nextPresent: T
): HistoryState<T> {
  return {
    ...state,
    present: nextPresent,
  };
}

export function commitPreDragSnapshot<T>(
  state: HistoryState<T>,
  preDragSnapshot: T
): HistoryState<T> {
  if (JSON.stringify(preDragSnapshot) === JSON.stringify(state.present)) {
    return state;
  }
  const nextPast = [...state.past, preDragSnapshot];
  if (nextPast.length > state.maxEntries) {
    nextPast.shift();
  }
  return {
    ...state,
    past: nextPast,
    future: [],
  };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) {
    return state;
  }
  const previous = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  return {
    ...state,
    past: nextPast,
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) {
    return state;
  }
  const next = state.future[0];
  const nextFuture = state.future.slice(1);
  return {
    ...state,
    past: [...state.past, state.present],
    present: next,
    future: nextFuture,
  };
}
