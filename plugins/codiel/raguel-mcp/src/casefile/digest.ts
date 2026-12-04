/**
 * submission-digest.json の中身: 本文の正規化 sha256 と 5-gram の MinHash 署名(設計書 §6.9.3)。
 * 正規化・ハッシュ・定数のどれかを変えたら DIGEST_SCHEMA_VERSION を上げ、古い版とは比べない。
 */

import { createHash } from "node:crypto"

export const DIGEST_SCHEMA_VERSION = 2

const NUM_HASHES = 128
const GRAM = 5
const MASK32 = 0xffffffff
/** 定数 s_i を作る固定の種 */
const SEED = 0x52414755

export interface Digest {
  schemaVersion: number
  /** 正規化した本文の sha256(hex) */
  sha256: string
  /** 128 個の 32 bit の整数 */
  signature: number[]
}

/** 決定論の疑似乱数(mulberry32)。定数を種から作るためだけに使う。 */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
}

// s_i は 32 bit の整数。この種からは 128 個がすべて異なる値になる。
const S: number[] = []
{
  const rand = mulberry32(SEED)
  for (let i = 0; i < NUM_HASHES; i++) S.push(rand())
}

/** Unicode の NFC、空白の連続を半角空白 1 つへ、前後の空白の除去、小文字化の順 */
export function normalizeText(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase()
}

/** FNV-1a 32 bit(UTF-8 のバイト列) */
function fnv1a32(s: string): number {
  let h = 0x811c9dc5
  for (const byte of Buffer.from(s, "utf-8"))
    h = Math.imul(h ^ byte, 0x01000193) >>> 0
  return h
}

/**
 * x xor s_i を MurmurHash3 の fmix32 で混ぜる。32 bit の整数演算だけで済み、
 * 旧版の (a × x + b) mod p より 30 倍ほど速い。fmix32 は全単射なので、i ごとに 32 bit の置換になる。
 */
function hashAt(i: number, x: number): number {
  let h = (x ^ S[i]) >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/** コードポイント単位の 5-gram。5 コードポイント未満なら全体を 1 つとみなす。空なら空の列。 */
function grams(normalized: string): string[] {
  const cps = Array.from(normalized)
  if (cps.length === 0) return []
  if (cps.length < GRAM) return [normalized]
  const out: string[] = []
  for (let i = 0; i + GRAM <= cps.length; i++)
    out.push(cps.slice(i, i + GRAM).join(""))
  return out
}

/**
 * 最近の入力と結果。1 回の評価は comparisonContent の同じ本文で 4 回呼ぶ(ルール層・再提出の判定 2 回・
 * submission-digest.json)。間の await で別の評価が割り込んでも追い出されないよう、数件を持つ。
 */
const cache = new Map<string, Digest>()
const CACHE_SIZE = 4

/** 返す Digest は呼び出し間で共有するので凍結する */
export function computeDigest(text: string): Digest {
  const hit = cache.get(text)
  if (hit) return hit
  const digest = computeDigestUncached(text)
  Object.freeze(digest.signature)
  Object.freeze(digest)
  if (cache.size >= CACHE_SIZE)
    cache.delete(cache.keys().next().value as string)
  cache.set(text, digest)
  return digest
}

function computeDigestUncached(text: string): Digest {
  const normalized = normalizeText(text)
  const signature: number[] = new Array(NUM_HASHES).fill(MASK32)
  // 署名は最小値なので、同じハッシュ値の 5-gram は 1 度だけ計算する
  for (const x of new Set(grams(normalized).map(fnv1a32))) {
    for (let i = 0; i < NUM_HASHES; i++) {
      const h = hashAt(i, x)
      if (h < signature[i]) signature[i] = h
    }
  }
  return {
    schemaVersion: DIGEST_SCHEMA_VERSION,
    sha256: createHash("sha256").update(normalized, "utf-8").digest("hex"),
    signature
  }
}

/**
 * 署名の値が一致した位置の数 ÷ 128。
 * schemaVersion が違うダイジェスト同士は比べず null を返す。
 */
export function digestSimilarity(a: Digest, b: Digest): number | null {
  if (a.schemaVersion !== b.schemaVersion) return null
  if (a.signature.length !== NUM_HASHES || b.signature.length !== NUM_HASHES)
    return null
  let same = 0
  for (let i = 0; i < NUM_HASHES; i++)
    if (a.signature[i] === b.signature[i]) same++
  return same / NUM_HASHES
}
