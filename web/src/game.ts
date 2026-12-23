import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { Rewards, SignIn, User } from '../../shared/schemas.ts';

interface Game {
  user: User;
  signIn: SignIn;
  setUser: (user: User) => void;
  /** Shows what a change earned: a short note for XP, or a dialog for a level or seal. */
  celebrate: (rewards: Rewards) => void;
}

export const GameContext = createContext<Game>(null as unknown as Game);
export const useGame = () => useContext(GameContext);
