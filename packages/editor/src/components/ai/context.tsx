import { createContext, useContext, useSyncExternalStore } from 'react';
import type { AiSession, AiState } from '../../session/AiSession';

export const AiContext = createContext<AiSession | null>(null);

/** The AI session and its state (re-renders on every AI state change). */
export function useAi(): { ai: AiSession; state: AiState } | null {
  const ai = useContext(AiContext);
  const state = useSyncExternalStore(ai?.subscribe ?? noopSubscribe, ai?.getState ?? nullState);
  return ai && state ? { ai, state } : null;
}

const noopSubscribe = () => () => {};
const nullState = () => null;
