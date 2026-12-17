/**
 * AMLL's own line breaking, ported from @applemusic-like-lyrics/core 0.7.2 as patched here
 * (`isCJK`, `chunkAndSplitLyricWords`, `calcBalancedBreaks`, `LineBalancer`), none of which it
 * exports. AMLL does not let CSS wrap a lyric: it measures the line and inserts `<br>`s that even
 * out the rows, preferring breaks after punctuation and spaces and avoiding ones inside a word of
 * the page's segmenter (`lyrics/segmenter`). Anything that stands in for an AMLL line has to break
 * where it does. Re-port this when AMLL or its patch changes.
 */

/** A piece AMLL lays out as one unit: a word chunk (or segment), or a space. */
export interface BreakUnit {
  text: string;
  isSpace: boolean;
}

/** A line broken into rows: its main text in units, its sub lines (translation, romanisation). */
export interface LineLayout {
  rows: BreakUnit[][];
  subs: string[];
  /** The units are AMLL's word spans (a timed lyric) rather than runs of plain text. */
  wordSpans: boolean;
}

const isCJK = (text: string) => /^[\p{Unified_Ideograph}ࠀ-鿼]+$/u.test(text);

const OVERFLOW_PENALTY_MULTIPLIER = 1e3;
const CJK_BREAK_PENALTY_RATIO = 0.15;
const NORMAL_BREAK_PENALTY_RATIO = 0.5;
const SPACE_BREAK_REWARD_RATIO = 0.4;
const PUNCTUATION_BREAK_REWARD_RATIO = 0.6;
const PUNCTUATION_REGEX = /[,;:!?，。；：！？、）】》」』’”)[\]}>~…]$/;
// English marks its phrases with a closed class of words: a row does not end on one that leans on
// the word after it, and a phrase starts at one of STARTS (the patch).
const LEANS = new Set(
  "a an the i my your his her its our their to of in on at for with from by into onto upon and but or nor so if as than because".split(
    " ",
  ),
);
const STARTS = new Set(
  "i i'm i'll i've i'd we he she they to of in on at for with from by into onto upon and but or nor so if as than because when where while what who why how that till until 'til 'cause".split(
    " ",
  ),
);
// A straight or curly apostrophe that elides the start of a word rather than opening a quote.
const ELISION = /^['’](cause|cos|cuz|til|till|bout|em|round|n|tis|twas|fore)\b/i;
const CJK_SCRIPT =
  /[\p{Unified_Ideograph}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * The units AMLL builds a line from. A lyric without word timing is plain
 * text cut by the word segmenter; a timed one is AMLL's word chunks: spaces,
 * CJK characters and words with ruby on their own, pieces with no space
 * between them joined.
 */
export function lineUnits(
  words: { word: string; romanWord?: string; ruby?: unknown[] }[],
  plainText: boolean,
  segmenter: Intl.Segmenter,
): BreakUnit[] {
  if (plainText) {
    const text = words.map((w) => w.word).join("");
    return [...segmenter.segment(text)].map(({ segment }) => ({
      text: segment,
      isSpace: segment.trim().length === 0,
    }));
  }
  const units: BreakUnit[] = [];
  let group = "";
  const flush = () => {
    if (group) units.push({ text: group, isSpace: false });
    group = "";
  };
  const atom = (text: string, alone = false) => {
    const isSpace = text.trim().length === 0;
    if (!isSpace && !alone && !isCJK(text)) group += text;
    else {
      flush();
      units.push({ text, isSpace });
    }
  };
  for (const { word, romanWord = "", ruby } of words) {
    const content = word.trim();
    if (ruby?.length && content) {
      const lead = word.match(/^\s+/)?.[0];
      const trail = word.match(/\s+$/)?.[0];
      if (lead) atom(lead);
      atom(content, true);
      if (trail) atom(trail);
      continue;
    }
    for (const part of word.split(/(\s+)/).filter(Boolean)) {
      // A CJK run is laid out per character unless it carries a romanisation.
      if (part.trim() && isCJK(part) && part.length > 1 && !romanWord.trim()) {
        for (const char of part) atom(char);
      } else atom(part);
    }
  }
  flush();
  return units;
}

/** Indices of the units AMLL puts a `<br>` before. */
export function balancedBreaks(
  units: BreakUnit[],
  widths: number[],
  containerWidth: number,
  segmenter: Intl.Segmenter,
): number[] {
  const n = units.length;
  if (n === 0 || containerWidth <= 0) return [];
  const fullText = units.map((u) => u.text).join("");
  const cjkBoundaries = new Set<number>();
  let offset = 0;
  for (const { segment, isWordLike } of segmenter.segment(fullText)) {
    if (offset > 0 && isWordLike && [...segment].some((ch) => isCJK(ch))) {
      cjkBoundaries.add(offset);
    }
    offset += segment.length;
  }
  const charOffsets = new Int32Array(n + 1);
  const prefixWidth = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    charOffsets[i + 1] = charOffsets[i] + units[i].text.length;
    prefixWidth[i + 1] = prefixWidth[i] + widths[i];
  }
  if (prefixWidth[n] <= containerWidth) return [];
  // dp[i]: least cost of laying out units i..n-1.
  const dp = new Float64Array(n + 1);
  const nextBreak = new Int32Array(n + 1);
  const penaltyCJK = (containerWidth * CJK_BREAK_PENALTY_RATIO) ** 2;
  const penaltyNormal = (containerWidth * NORMAL_BREAK_PENALTY_RATIO) ** 2;
  // A CJK line tries its phrase gaps, then any space or punctuation, then anything (the patch).
  const latin = (k: number) => k >= 0 && /\p{Script=Latin}/u.test(units[k].text);
  // An apostrophe glued to the Latin letter after it (’til) is inside the word (the patch).
  const glued = (j: number) =>
    units[j - 1].text.endsWith("’") && /^\p{Script=Latin}/u.test(units[j].text);
  const atSpace = (j: number) =>
    !glued(j) && (units[j - 1].isSpace || PUNCTUATION_REGEX.test(units[j - 1].text));
  const atPhrase = (j: number) => {
    const prev = units[j - 1].text;
    const next = units[j].text;
    if (glued(j)) return false;
    if (PUNCTUATION_REGEX.test(prev)) return true;
    if (units[j - 1].isSpace) return !(latin(j - 2) && latin(j));
    if (isCJK(prev)) return /^\p{Script=Latin}/u.test(next);
    return (
      /\p{Script=Latin}$/u.test(prev) &&
      /^\p{Unified_Ideograph}/u.test(next) &&
      cjkBoundaries.has(charOffsets[j])
    );
  };
  // A Latin line tries the gaps before a word that starts a phrase, then any space not after one
  // that leans on the next, both first without leaving the last word alone in a row unless
  // punctuation sets it apart, then anything. Balance alone gave It's good to know I | won't find
  // you in the city (the patch).
  const latinLine = /\p{Script=Latin}/u.test(fullText) && !CJK_SCRIPT.test(fullText);
  const starts = new Uint8Array(n + 1);
  const leans = new Uint8Array(n + 1);
  let tail = 0;
  const words: { from: number; to: number; text: string }[] = [];
  for (let k = 0, from = 0; latinLine && k <= n; k++) {
    if (k < n && !units[k].isSpace) continue;
    const text = units
      .slice(from, k)
      .map((u) => u.text)
      .join("");
    const word = text
      .toLowerCase()
      .replace(/’/g, "'")
      .replace(/^[^\p{L}']+|[^\p{L}']+$/gu, "");
    if (STARTS.has(word)) starts[from] = 1;
    if (k < n && LEANS.has(word)) leans[k + 1] = 1;
    if (from < k) {
      tail = from;
      words.push({ from, to: k, text });
    }
    from = k + 1;
  }
  // A quoted title stays whole and is a phrase of its own: 'Little Bitty Pretty | One' by Bobby
  // Day read as two names. A straight ' also elides ('cause) and drops a g (lovin'), and a line
  // wholly in quotes is only a line. Where a quote cannot stay whole, the passes run without it.
  const inQuote = new Uint8Array(n + 1);
  let quoted = false;
  const opens: number[] = [];
  for (const [w, { to, text }] of words.entries()) {
    if (/^["“‘'’]\p{L}/u.test(text) && !ELISION.test(text)) opens.push(w);
    if (!opens.length || !/\p{L}["”’'][^\p{L}]*$/u.test(text) || /in['’][^\p{L}]*$/u.test(text)) {
      continue;
    }
    const open = opens.pop()!;
    if (open === w || (open === 0 && w === words.length - 1)) continue;
    inQuote.fill(1, words[open].from + 1, to + 1);
    starts[words[open].from] = 1;
    if (w + 1 < words.length) starts[words[w + 1].from] = 1;
    quoted = true;
  }
  let beforeTail = tail - 1;
  while (beforeTail > 0 && units[beforeTail].isSpace) beforeTail--;
  const tailAlone = tail > 0 && PUNCTUATION_REGEX.test(units[beforeTail].text);
  const atLatinSpace = (j: number) => !leans[j] && atSpace(j);
  const atLatinPhrase = (j: number) =>
    !glued(j) &&
    (PUNCTUATION_REGEX.test(units[j - 1].text) ||
      (units[j - 1].isSpace && !leans[j] && starts[j] === 1));
  type Pass = [gap: ((j: number) => boolean) | null, keepTail: boolean, wholeQuotes: boolean];
  const latinPasses = (wholeQuotes: boolean): Pass[] => [
    [atLatinPhrase, true, wholeQuotes],
    [atLatinSpace, true, wholeQuotes],
    [atLatinSpace, false, wholeQuotes],
  ];
  const passes: Pass[] = latinLine
    ? [...(quoted ? latinPasses(true) : []), ...latinPasses(false), [null, false, false]]
    : cjkBoundaries.size > 0
      ? [
          [atPhrase, false, false],
          [atSpace, false, false],
          [null, false, false],
        ]
      : [[null, false, false]];
  for (const [gap, keepTail, wholeQuotes] of passes) {
    dp.fill(Number.POSITIVE_INFINITY);
    nextBreak.fill(-1);
    dp[n] = 0;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j <= n; j++) {
        const w = prefixWidth[j] - prefixWidth[i];
        if (gap && (w > containerWidth || (j < n && (!gap(j) || (wholeQuotes && inQuote[j]))))) {
          continue;
        }
        if (keepTail && j === n && i >= tail && !tailAlone) continue;
        const prev = units[j - 1];
        let lineCost: number;
        if (w > containerWidth) {
          if (j !== i + 1) continue;
          lineCost = (w - containerWidth) ** 2 * OVERFLOW_PENALTY_MULTIPLIER;
        } else lineCost = (containerWidth - w) ** 2;
        let breakPenalty = 0;
        if (j < n) {
          if (PUNCTUATION_REGEX.test(prev.text) && !glued(j)) {
            breakPenalty = -((containerWidth * PUNCTUATION_BREAK_REWARD_RATIO) ** 2);
          } else if (prev.isSpace) {
            breakPenalty = -((containerWidth * SPACE_BREAK_REWARD_RATIO) ** 2);
          } else if (cjkBoundaries.has(charOffsets[j])) breakPenalty = penaltyCJK;
          else breakPenalty = penaltyNormal;
        }
        const total = lineCost + breakPenalty + dp[j];
        if (total < dp[i]) {
          dp[i] = total;
          nextBreak[i] = j;
        }
      }
    }
    if (Number.isFinite(dp[0])) break;
  }
  const breaks: number[] = [];
  for (let at = nextBreak[0]; at > 0 && at < n; at = nextBreak[at]) breaks.push(at);
  return breaks;
}

/**
 * `units` in the rows AMLL lays them out in, `width` wide. Its balancer (as patched) leaves the
 * fit test a pixel of slack, so a row that only just fits is not wrapped again by its last unit.
 */
export function balancedRows(
  units: BreakUnit[],
  widths: number[],
  width: number,
  segmenter: Intl.Segmenter,
): BreakUnit[][] {
  const breaks = balancedBreaks(units, widths, Math.max(1, width - 1), segmenter);
  return [0, ...breaks].map((start, i) => units.slice(start, breaks[i] ?? units.length));
}
