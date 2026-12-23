// The market the shell on screen is presenting, for code that sits outside it.
//
// The coach workspace and the client portal each resolve their business's
// market (market-profile.mts) and publish it here. The one reader today is the
// sandbox leak detector, which is mounted above both shells by boot.tsx and so
// cannot read either one's state -- and should not make a request of its own to
// learn what the shell already knows.

import { terminologyFor, type BusinessTerminology } from "../../netlify/functions/_shared/business-terminology.mts";
import type { ResolvedMarket } from "../../netlify/functions/_shared/market-profile.mts";

type Listener = (market: ResolvedMarket) => void;

let current: ResolvedMarket | null = null;
const listeners = new Set<Listener>();

/**
 * Make the market readable now, while the shell is rendering, so the screens
 * drawn under it in the same pass read this business's words and not the last
 * one's. Listeners are told afterwards, by publishActiveMarket.
 */
export function primeActiveMarket(market: ResolvedMarket): void {
  current = market;
}

export function publishActiveMarket(market: ResolvedMarket): void {
  current = market;
  for (const listener of listeners) listener(market);
}

export function getActiveMarket(): ResolvedMarket | null {
  return current;
}

/** The words of the business on screen; the defaults until a shell has published its market. */
export function activeTerminology(): BusinessTerminology {
  return current?.terminology ?? terminologyFor();
}

export function subscribeActiveMarket(listener: Listener): () => void {
  listeners.add(listener);
  if (current) listener(current);
  return () => {
    listeners.delete(listener);
  };
}

/** The same words in lower case, for the middle of a sentence. */
export function lowerTerminology(terms: Readonly<BusinessTerminology> = activeTerminology()): BusinessTerminology {
  const lower = { ...terms };
  for (const key of Object.keys(lower) as Array<keyof BusinessTerminology>) lower[key] = lower[key].toLowerCase();
  return lower;
}
