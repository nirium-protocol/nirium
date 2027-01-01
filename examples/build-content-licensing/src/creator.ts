import express, { type Express } from "express";
import { inspectAuthEntry, Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { x402Serve } from "nirium";

import {
  issueLicense,
  LICENSE_TERMS,
  type LicenseAsset,
  type LicenseToken,
  type StellarNetwork,
} from "./license.js";

/** The paid route for one creator's single asset. */
export function licensePath(assetId: string): string {
  return `/assets/${assetId}/license`;
}

export interface CreatorConfig {
  /** Short name used in logs and in the app name advertised by x402Serve. */
  name: string;
  /** The creator's own Stellar key: it signs the license and receives the payment. */
  signer: Keypair;
  asset: LicenseAsset;
  price: string;
  facilitatorApiKey: string;
  network?: StellarNetwork;
  facilitatorUrl?: string;
  now?: () => Date;
}

const NETWORK_PASSPHRASE: Record<StellarNetwork, string> = {
  "stellar:testnet": Networks.TESTNET,
  "stellar:pubnet": Networks.PUBLIC,
};

/** The placeholder source an x402 client uses when the facilitator pays the fee. */
const FEE_PLACEHOLDER_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/**
 * The payer is the account that signed the Soroban authorisation inside the
 * payment the buyer sent. The x402 client builds the transaction with a
 * placeholder source (the facilitator sponsors the fee), so the transaction
 * source says nothing about who paid: the auth entry does. The middleware has
 * already verified that payment before this runs.
 */
export function payerFromPaymentHeader(
  header: string | undefined,
  network: StellarNetwork = "stellar:testnet",
): string | undefined {
  if (!header) return undefined;
  try {
    const decoded = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as {
      payload?: { transaction?: unknown };
    };
    const xdr = decoded?.payload?.transaction;
    if (typeof xdr !== "string") return undefined;
    const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE[network]);
    const inner = "innerTransaction" in tx ? tx.innerTransaction : tx;
    for (const operation of inner.operations) {
      if (operation.type !== "invokeHostFunction") continue;
      for (const entry of operation.auth ?? []) {
        const info = inspectAuthEntry(entry);
        if (info.credentialType !== "sourceAccount" && info.address) return info.address;
      }
    }
    if (inner.source && inner.source !== FEE_PLACEHOLDER_SOURCE) return inner.source;
    return undefined;
  } catch {
    return undefined;
  }
}

export function createCreatorApp(config: CreatorConfig): Express {
  const network = config.network ?? "stellar:testnet";
  const payTo = config.signer.publicKey();
  const route = licensePath(config.asset.id);
  const app = express();

  app.get("/health", (_req, res) => {
    res.json({ ok: true, creator: config.name, payTo, asset: config.asset.id });
  });

  // Free catalogue: what is for sale, at what price, and who gets paid.
  app.get("/catalog", (_req, res) => {
    res.json({
      creator: config.name,
      payTo,
      network,
      asset: config.asset,
      license: { price: config.price, terms: LICENSE_TERMS, path: route },
    });
  });

  app.use(
    x402Serve({
      payTo,
      network,
      facilitatorApiKey: config.facilitatorApiKey,
      appName: `${config.name} content licensing`,
      routes: {
        [`GET ${route}`]: {
          price: config.price,
          description: `License to use "${config.asset.title}"`,
        },
      },
      ...(config.facilitatorUrl ? { facilitatorUrl: config.facilitatorUrl } : {}),
    }),
  );

  // Reached only after x402Serve verified and settled the payment.
  app.get(route, (req, res) => {
    const token = issueLicenseForRequest(config, req.get("PAYMENT-SIGNATURE") ?? req.get("X-PAYMENT"));
    if (!token) {
      res.status(400).json({ ok: false, error: "could not read the payer from the payment header" });
      return;
    }
    res.json({ ok: true, token });
  });

  return app;
}

/** The paid answer: one signed license, bound to the account that paid. */
export function issueLicenseForRequest(
  config: Pick<CreatorConfig, "asset" | "signer" | "price" | "network" | "now">,
  paymentHeader: string | undefined,
): LicenseToken | undefined {
  const network = config.network ?? "stellar:testnet";
  const licensee = payerFromPaymentHeader(paymentHeader, network);
  if (!licensee) return undefined;
  return issueLicense({
    asset: config.asset,
    issuer: config.signer,
    licensee,
    price: config.price,
    network,
    issuedAt: config.now?.(),
  });
}
