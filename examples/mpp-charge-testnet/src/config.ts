import { StrKey } from "@stellar/stellar-sdk";

export function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. See .env.example.`);
    process.exit(1);
  }
  return value;
}

export function needPublicKey(name: string): string {
  const value = need(name);
  if (!StrKey.isValidEd25519PublicKey(value)) {
    console.error(`${name} is not a Stellar public key (G...).`);
    process.exit(1);
  }
  return value;
}

export function serverUrl(port = process.env.PORT ?? "3412"): string {
  return process.env.MPP_SERVER_URL ?? `http://127.0.0.1:${port}`;
}
