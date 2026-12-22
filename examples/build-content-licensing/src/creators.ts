import type { LicenseAsset } from "./license.js";

export interface CreatorListing {
  /** Short label used in logs and in the README. */
  label: string;
  name: string;
  asset: LicenseAsset;
  price: string;
}

/**
 * Two independent creators. Each one runs its own x402Serve app, signs its own
 * licenses with its own key, and is paid at its own address.
 */
export const CREATOR_A: CreatorListing = {
  label: "creator-a",
  name: "Ada Okonkwo",
  asset: { id: "field-notes-vol-3", title: "Field Notes, Vol. 3", kind: "essay collection" },
  price: "$0.02",
};

export const CREATOR_B: CreatorListing = {
  label: "creator-b",
  name: "Bao Tran",
  asset: { id: "night-market-2026", title: "Night Market 2026", kind: "photo series" },
  price: "$0.03",
};

export const CREATORS: CreatorListing[] = [CREATOR_A, CREATOR_B];
