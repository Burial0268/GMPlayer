// AutoMix on the web names how a song ends from its last minute; each kind needs its own mix.
import assert from "node:assert/strict";
import test from "node:test";
import { analyzePcm } from "@gmplayer/automix/analysis/analyze";
import { matchOutro } from "@gmplayer/automix/analysis/outroDetectors";
import { outroRegion } from "@gmplayer/automix/analysis/outroTiming";
import { analyzePhrases } from "@gmplayer/automix/analysis/phrases";

const WINDOWS = 240;
let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const shaky = (value: number, by: number) => value * (1 + by * (random() - 0.5));

type Series = (i: number) => number;
const detect = (low: Series, mid: Series, high: Series, flux: Series) => {
  const series = (f: Series) => Array.from({ length: WINDOWS }, (_, i) => f(i));
  const bands = { low: series(low), mid: series(mid), high: series(high) };
  return matchOutro(outroRegion(bands, series(flux), 200, 0, WINDOWS / 4)).type;
};
const loud = () => shaky(0.4, 0.5);
const calm = () => 0.02 + random() * 0.01;

test("each ending is told from its bands and flux", () => {
  const applause = (i: number) => i > WINDOWS * 0.78;
  const closing = (i: number) => i >= WINDOWS - 60;
  const beat: Series = (i) => 0.6 + 0.4 * Math.sin((i * Math.PI) / 4);
  const fading: Series = (i) => beat(i) * Math.max(0.05, 1 - i / WINDOWS);
  const ritardando = new Set<number>();
  for (let at = WINDOWS - 60, step = 3; at < WINDOWS; at += step, step += 0.8) {
    ritardando.add(Math.round(at));
  }

  assert.equal(
    detect(
      () => 0,
      () => 0,
      () => 0,
      () => 0,
    ),
    "silence",
  );
  assert.equal(
    detect(
      (i) => shaky(applause(i) ? 0.01 : 0.4, 0.2),
      (i) => shaky(applause(i) ? 0.03 : 0.4, 0.2),
      (i) => shaky(applause(i) ? 0.06 : 0.1, 0.2),
      (i) => (applause(i) ? 0.2 : 0.02),
    ),
    "noiseEnd",
  );
  assert.equal(detect(fading, fading, fading, calm), "loopFade");
  assert.equal(
    detect(loud, loud, loud, (i) => (ritardando.has(i) ? 0.2 : 0.01 + random() * 0.002)),
    "slowDown",
  );
  assert.equal(
    detect(
      (i) => 0.4 - 0.0001 * i,
      (i) => 0.3 - 0.00005 * i,
      () => 0.1,
      (i) => (i > WINDOWS - 60 ? 0.0001 : 0.05),
    ),
    "sustained",
  );
  assert.equal(
    detect(
      (i) => shaky(closing(i) ? 0.05 : 0.6, 0.3),
      () => shaky(0.05, 0.3),
      (i) => shaky(closing(i) ? 0.5 - 0.003 * (i - WINDOWS + 60) : 0.05, 0.3),
      calm,
    ),
    "musicalOutro",
  );
  assert.equal(
    detect(loud, loud, loud, () => random() * 0.05),
    "hard",
  );
});

test("a cut-off song mixes out just before the cut", () => {
  const rate = 8000;
  const samples = Float32Array.from({ length: rate * 40 }, (_, i) =>
    i < rate * 38.5 ? 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate) * (0.7 + 0.3 * random()) : 0,
  );
  const { outro, energy } = analyzePcm(samples, rate, 40, false);
  assert.equal(energy.trailingSilence, 1.5);
  assert.ok(outro!.suggestedCrossfadeStart > 33 && outro!.suggestedCrossfadeStart < 38.5);
});

test("phrases are in track time, and the mix leaves at the one where the energy drops", () => {
  const beatGrid = Array.from({ length: 80 }, (_, i) => i * 0.375);
  const bpm = { bpm: 160, confidence: 1, beatGrid, analysisOffset: 5 };
  // Phrases of 6 s begin at 5, 11, 17 and 23 s.
  const energy = Array.from({ length: 40 }, (_, second) => (second < 17 ? 1 : 0.5));
  const { phrases, mixOutPhrase } = analyzePhrases(bpm, energy, 2)!;
  assert.deepEqual(
    phrases.map(({ start }) => start),
    [5, 11, 17, 23],
  );
  assert.equal(mixOutPhrase!.start, 17);
});
