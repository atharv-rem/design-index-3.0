// Where the copy of the tools is kept: a file in Google Cloud Storage ("gs://bucket/name"), or a local file when
// running on your own computer.
import { readFile, stat, writeFile } from "node:fs/promises";

const TIMEOUT_MS = 15_000;

export type Stored = { version: string; bytes: Uint8Array };

const parse = (location: string) => {
  const match = /^gs:\/\/([^/]+)\/(.+)$/.exec(location);
  return match && { bucket: encodeURIComponent(match[1]), name: encodeURIComponent(match[2]) };
};

// Cloud Run hands its service account's token to code running on it, so there is no key to keep.
export async function googleToken(): Promise<string> {
  const response = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
    headers: { "Metadata-Flavor": "Google" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Google's sign-in service answered ${response.status}.`);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** The file, "unchanged" when it is still `known`, or null when it does not exist. */
export async function readStored(location: string, known?: string): Promise<Stored | "unchanged" | null> {
  const cloud = parse(location);
  if (!cloud) {
    const info = await stat(location).catch(() => null);
    if (!info) return null;
    const version = String(info.mtimeMs);
    return version === known ? "unchanged" : { version, bytes: await readFile(location) };
  }

  const url = `https://storage.googleapis.com/storage/v1/b/${cloud.bucket}/o/${cloud.name}?alt=media${known ? `&ifGenerationNotMatch=${known}` : ""}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${await googleToken()}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 304) return "unchanged";
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Cloud Storage answered ${response.status}.`);
  return { version: response.headers.get("x-goog-generation") ?? "", bytes: new Uint8Array(await response.arrayBuffer()) };
}

/** Replaces the whole file at once: readers get the old one or the new one, never a mix. */
export async function writeStored(location: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
  const cloud = parse(location);
  if (!cloud) return writeFile(location, bytes);

  const response = await fetch(`https://storage.googleapis.com/upload/storage/v1/b/${cloud.bucket}/o?uploadType=media&name=${cloud.name}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await googleToken()}`, "Content-Type": "application/gzip" },
    body: bytes,
    signal: AbortSignal.timeout(TIMEOUT_MS * 4),
  });
  if (!response.ok) throw new Error(`Cloud Storage answered ${response.status} when saving.`);
}
