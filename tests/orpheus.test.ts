import assert from "node:assert/strict";
import test from "node:test";
import { handleOrpheusUrl, parseOrpheus } from "@/utils/app/orpheus";

interface OrpheusHarness {
  detailRequests: string[];
  played: unknown[][];
  opened: unknown[];
  getMusicDetail: (id: string) => Promise<{ songs: { id: number; name: string }[] }>;
  playAllSong: (songs: unknown[]) => void;
  openPage: (to: unknown) => Promise<void>;
}

declare global {
  var __orpheusTest: OrpheusHarness | undefined;
}

const encodePayload = (payload: unknown) =>
  Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");

const createHarness = (): OrpheusHarness => {
  const harness: OrpheusHarness = {
    detailRequests: [],
    played: [],
    opened: [],
    async getMusicDetail(id) {
      this.detailRequests.push(id);
      return { songs: [{ id: Number(id), name: "Song" }] };
    },
    playAllSong(songs) {
      this.played.push(songs);
    },
    async openPage(to) {
      this.opened.push(to);
    },
  };
  globalThis.__orpheusTest = harness;
  return harness;
};

test("parseOrpheus decodes URL-safe Base64 and UTF-8 JSON", () => {
  const encoded = encodePayload({ type: "song", id: 123, cmd: "play", name: "雨" });

  assert.deepEqual(parseOrpheus(`orpheus://${encoded}`), {
    type: "song",
    id: "123",
    cmd: "play",
  });
});

test("parseOrpheus accepts percent-encoded padding and a trailing slash", () => {
  const encoded = Buffer.from(JSON.stringify({ type: "playlist", id: "42" }), "utf8").toString(
    "base64",
  );

  assert.deepEqual(parseOrpheus(`orpheus://${encodeURIComponent(encoded)}/`), {
    type: "playlist",
    id: "42",
    cmd: "",
  });
});

test("parseOrpheus rejects malformed links and payloads without type or id", () => {
  assert.equal(parseOrpheus("https://example.com/"), null);
  assert.equal(parseOrpheus("orpheus://not-base64-json"), null);
  assert.equal(parseOrpheus(`orpheus://${encodePayload({ type: "song" })}`), null);
});

test("handleOrpheusUrl plays only a song command with cmd=play", async () => {
  const harness = createHarness();

  await handleOrpheusUrl(`orpheus://${encodePayload({ type: "song", id: "123", cmd: "play" })}`);

  assert.deepEqual(harness.detailRequests, ["123"]);
  assert.deepEqual(harness.played, [[{ id: 123, name: "Song" }]]);

  await handleOrpheusUrl(`orpheus://${encodePayload({ type: "song", id: "456", cmd: "share" })}`);
  assert.deepEqual(harness.detailRequests, ["123"]);
});

test("handleOrpheusUrl opens album and playlist detail routes", async () => {
  const harness = createHarness();

  await handleOrpheusUrl(`orpheus://${encodePayload({ type: "album", id: "21" })}`);
  await handleOrpheusUrl(`orpheus://${encodePayload({ type: "playlist", id: "34" })}`);

  assert.deepEqual(harness.opened, [
    { path: "/album", query: { id: "21" } },
    { path: "/playlist", query: { id: "34", page: "1" } },
  ]);
});
