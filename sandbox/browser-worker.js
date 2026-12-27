import { createRound, observe, step } from '../engine.js'

const HostFunction = Function
const hostNow = performance.now.bind(performance)
const hostEncoder = new TextEncoder()
const hostByteLength = (str) => hostEncoder.encode(str).byteLength
const hostPostMessage = self.postMessage.bind(self)
const hostQueueMicrotask = queueMicrotask.bind(globalThis)
const isFiniteNum = Number.isFinite

const MATH_BASE = {}
for (const k of Object.getOwnPropertyNames(Math)) {
  if (k !== 'random') MATH_BASE[k] = Math[k]
}

const SAFE_INTRINSICS = new Set([
  'Object', 'Array', 'Number', 'String', 'Boolean', 'Symbol', 'BigInt',
  'JSON', 'RegExp', 'Map', 'Set', 'WeakMap', 'WeakSet',
  'Proxy', 'Reflect', 'Iterator',
  'Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'AggregateError',
  'ArrayBuffer', 'DataView',
  'Int8Array', 'Uint8Array', 'Uint8ClampedArray',
  'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array',
  'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
  'Infinity', 'NaN', 'undefined',
  'isFinite', 'isNaN', 'parseFloat', 'parseInt',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape',
  'Intl', 'structuredClone'
])

const RESERVED_WORDS = new Set([
  'arguments', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function',
  'if', 'import', 'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this',
  'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static',
  'implements', 'interface', 'package', 'private', 'protected', 'public', 'await'
])

const EXTRA_SHADOWS = [
  'globalThis', 'self', 'window', 'document', 'fetch', 'WebSocket', 'XMLHttpRequest',
  'importScripts', 'eval', 'Function', 'Date', 'setTimeout', 'setInterval',
  'clearTimeout', 'clearInterval', 'queueMicrotask', 'postMessage', 'onmessage',
  'onmessageerror', 'onerror', 'close', 'Worker', 'SharedWorker',
  'SharedArrayBuffer', 'Atomics', 'indexedDB', 'caches', 'crypto', 'performance',
  'console', 'navigator', 'location', 'URL', 'URLSearchParams', 'Request', 'Response',
  'Headers', 'BroadcastChannel', 'EventSource', 'FileReader', 'FileReaderSync',
  'Blob', 'File', 'FormData', 'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder',
  'atob', 'btoa', 'WebAssembly', 'OffscreenCanvas', 'createImageBitmap', 'reportError',
  'origin', 'isSecureContext', 'crossOriginIsolated', 'addEventListener', 'removeEventListener',
  'dispatchEvent', 'require', 'module', 'exports', '__dirname', '__filename'
]

const shadowSet = new Set()
const addShadow = (name) => {
  if (name === 'Math' || name === 'Promise' || SAFE_INTRINSICS.has(name) || RESERVED_WORDS.has(name)) return
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) shadowSet.add(name)
}
for (let cur = globalThis; cur && cur !== Object.prototype; cur = Object.getPrototypeOf(cur)) {
  for (const name of Object.getOwnPropertyNames(cur)) addShadow(name)
}
for (const name of EXTRA_SHADOWS) addShadow(name)
const SHADOW_PARAMS = ['Math', 'Promise', ...shadowSet]

class Forfeit extends Error {}

// Non-scheduling Promise stub: returning Promise.resolve({}) still forfeits cleanly
// via thenable check, while .then()/.catch()/.finally() or new Promise() throw
// synchronously without enqueuing any microtasks into the shared Worker.
const throwAsyncForfeit = () => {
  throw new Forfeit('策略必须为同步函数，禁止使用 Promise 或异步微任务')
}
const BLOCKED_THENABLE = Object.freeze({
  then: throwAsyncForfeit,
  catch: throwAsyncForfeit,
  finally: throwAsyncForfeit
})
function BlockedPromise() {
  throwAsyncForfeit()
}
BlockedPromise.resolve = () => BLOCKED_THENABLE
BlockedPromise.reject = () => BLOCKED_THENABLE
BlockedPromise.all = throwAsyncForfeit
BlockedPromise.race = throwAsyncForfeit
BlockedPromise.allSettled = throwAsyncForfeit
BlockedPromise.any = throwAsyncForfeit
BlockedPromise.withResolvers = throwAsyncForfeit
BlockedPromise.try = throwAsyncForfeit
Object.freeze(BlockedPromise)
Object.freeze(BlockedPromise.prototype)
Object.freeze(throwAsyncForfeit)

// Harden shared Worker realm once at startup: block constructor-chain escapes,
// neutralize Error.prepareStackTrace/captureStackTrace, and freeze all reachable
// JS primordials & prototypes so no guest can pollute prototypes across warm games.
;(function lockdownPrimordials() {
  const opt = (fn) => { try { return fn() } catch { return null } }
  const denyCtor = Object.freeze(() => {
    throw new TypeError('sandbox: blocked constructor access')
  })
  const fnProtos = [
    Function.prototype,
    opt(() => Object.getPrototypeOf(async function () {})),
    opt(() => Object.getPrototypeOf(function* () {})),
    opt(() => Object.getPrototypeOf(async function* () {}))
  ].filter(Boolean)

  for (const proto of fnProtos) {
    try {
      Object.defineProperty(proto, 'constructor', {
        value: denyCtor,
        writable: false,
        configurable: false
      })
    } catch {}
  }
  try { Error.stackTraceLimit = 0 } catch {}
  try {
    Object.defineProperty(Error, 'prepareStackTrace', { value: undefined, writable: false, configurable: false })
  } catch {}
  try {
    Object.defineProperty(Error, 'captureStackTrace', { value: undefined, writable: false, configurable: false })
  } catch {}

  const TypedArrayProto = opt(() => Object.getPrototypeOf(Uint8Array.prototype))
  const TypedArrayCtor = opt(() => Object.getPrototypeOf(Uint8Array))
  const roots = [
    Object, Object.prototype,
    Function.prototype,
    Array, Array.prototype,
    Number, Number.prototype,
    String, String.prototype,
    Boolean, Boolean.prototype,
    Symbol, Symbol.prototype,
    opt(() => BigInt), opt(() => BigInt.prototype),
    RegExp, RegExp.prototype,
    Map, Map.prototype,
    Set, Set.prototype,
    WeakMap, WeakMap.prototype,
    WeakSet, WeakSet.prototype,
    Promise, Promise.prototype,
    ArrayBuffer, ArrayBuffer.prototype,
    DataView, DataView.prototype,
    TypedArrayCtor, TypedArrayProto,
    Int8Array, Int8Array.prototype,
    Uint8Array, Uint8Array.prototype,
    Uint8ClampedArray, Uint8ClampedArray.prototype,
    Int16Array, Int16Array.prototype,
    Uint16Array, Uint16Array.prototype,
    Int32Array, Int32Array.prototype,
    Uint32Array, Uint32Array.prototype,
    opt(() => Float16Array), opt(() => Float16Array.prototype),
    Float32Array, Float32Array.prototype,
    Float64Array, Float64Array.prototype,
    opt(() => BigInt64Array), opt(() => BigInt64Array.prototype),
    opt(() => BigUint64Array), opt(() => BigUint64Array.prototype),
    Error, Error.prototype,
    EvalError, EvalError.prototype,
    RangeError, RangeError.prototype,
    ReferenceError, ReferenceError.prototype,
    SyntaxError, SyntaxError.prototype,
    TypeError, TypeError.prototype,
    URIError, URIError.prototype,
    opt(() => AggregateError), opt(() => AggregateError.prototype),
    Forfeit, Forfeit.prototype,
    JSON, Math, Reflect, Proxy,
    opt(() => Iterator), opt(() => Iterator.prototype),
    opt(() => Object.getPrototypeOf([][Symbol.iterator]())),
    opt(() => Object.getPrototypeOf(new Map()[Symbol.iterator]())),
    opt(() => Object.getPrototypeOf(new Set()[Symbol.iterator]())),
    opt(() => Object.getPrototypeOf(''[Symbol.iterator]())),
    opt(() => Object.getPrototypeOf((function* () {})())),
    ...fnProtos
  ]
  if (typeof Intl !== 'undefined') {
    roots.push(Intl)
    for (const k of Object.getOwnPropertyNames(Intl)) {
      const v = Intl[k]
      if (v && (typeof v === 'object' || typeof v === 'function')) {
        roots.push(v)
        if (v.prototype) roots.push(v.prototype)
      }
    }
  }
  const seen = new Set()
  const freezeObj = (obj) => {
    if (!obj || (typeof obj !== 'object' && typeof obj !== 'function') || seen.has(obj)) return
    if (obj === HostFunction) return
    seen.add(obj)
    for (const k of Reflect.ownKeys(obj)) {
      const desc = Object.getOwnPropertyDescriptor(obj, k)
      if (!desc) continue
      if (desc.value && (typeof desc.value === 'object' || typeof desc.value === 'function') && desc.value !== HostFunction) {
        try { Object.freeze(desc.value) } catch {}
      }
      if (desc.get && desc.get !== HostFunction) { try { Object.freeze(desc.get) } catch {} }
      if (desc.set && desc.set !== HostFunction) { try { Object.freeze(desc.set) } catch {} }
    }
    try { Object.freeze(obj) } catch {}
  }
  for (const r of roots) freezeObj(r)
})()

const REGEX_PREV_WORDS = new Set([
  'return', 'throw', 'case', 'in', 'instanceof', 'typeof', 'void',
  'delete', 'new', 'of', 'yield', 'await', 'else', 'do', 'export', 'default'
])
const CTRL_WORDS = new Set(['if', 'while', 'for', 'with'])
const EXPORT_DECL_WORDS = new Set(['const', 'let', 'var', 'function', 'async', 'class'])

function isIdentStart(c) {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c >= 128
}
function isIdentPart(c) {
  return isIdentStart(c) || (c >= 48 && c <= 57)
}

function decodeUnicodeEscape(src, i, n) {
  if (i + 1 >= n || src.charCodeAt(i) !== 92 || src.charCodeAt(i + 1) !== 117) return null
  if (i + 2 < n && src.charCodeAt(i + 2) === 123) {
    let j = i + 3
    while (j < n && src.charCodeAt(j) !== 125) j++
    if (j >= n || j === i + 3) return null
    const hex = src.slice(i + 3, j)
    if (!/^[0-9a-fA-F]+$/.test(hex)) return null
    const cp = parseInt(hex, 16)
    if (cp > 0x10ffff) return null
    return { ch: String.fromCodePoint(cp), end: j + 1 }
  }
  if (i + 6 <= n) {
    const hex = src.slice(i + 2, i + 6)
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null
    return { ch: String.fromCharCode(parseInt(hex, 16)), end: i + 6 }
  }
  return null
}

function readWordAt(src, i, n) {
  if (i >= n) return null
  const c0 = src.charCodeAt(i)
  if (c0 !== 92 && !isIdentStart(c0)) return null
  let j = i
  let hasEsc = false
  while (j < n) {
    const c = src.charCodeAt(j)
    if (c === 92) {
      const esc = decodeUnicodeEscape(src, j, n)
      if (!esc) break
      hasEsc = true
      j = esc.end
      continue
    }
    if (j === i ? isIdentStart(c) : isIdentPart(c)) {
      j++
      continue
    }
    break
  }
  if (j === i) return null
  if (!hasEsc) return { word: src.slice(i, j), start: i, end: j }
  let word = ''
  let k = i
  while (k < j) {
    if (src.charCodeAt(k) === 92) {
      const esc = decodeUnicodeEscape(src, k, j)
      word += esc.ch
      k = esc.end
    } else {
      word += src[k++]
    }
  }
  return { word, start: i, end: j }
}

function skipWsAndComments(src, i, n) {
  while (i < n) {
    const c = src.charCodeAt(i)
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11 || c === 0xfeff) {
      i++
      continue
    }
    if (c === 47 && i + 1 < n) {
      const c2 = src.charCodeAt(i + 1)
      if (c2 === 47) {
        i += 2
        while (i < n && src.charCodeAt(i) !== 10 && src.charCodeAt(i) !== 13) i++
        continue
      }
      if (c2 === 42) {
        i += 2
        while (i + 1 < n && !(src.charCodeAt(i) === 42 && src.charCodeAt(i + 1) === 47)) i++
        i = Math.min(n, i + 2)
        continue
      }
    }
    break
  }
  return i
}

function skipWsNoNewline(src, i, n) {
  while (i < n) {
    const c = src.charCodeAt(i)
    if (c === 32 || c === 9 || c === 12 || c === 11 || c === 0xfeff) {
      i++
      continue
    }
    if (c === 47 && i + 1 < n && src.charCodeAt(i + 1) === 42) {
      let j = i + 2
      let hasNl = false
      while (j + 1 < n && !(src.charCodeAt(j) === 42 && src.charCodeAt(j + 1) === 47)) {
        const ch = src.charCodeAt(j)
        if (ch === 10 || ch === 13 || ch === 0x2028 || ch === 0x2029) hasNl = true
        j++
      }
      if (hasNl) return -1
      i = Math.min(n, j + 2)
      continue
    }
    if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) return -1
    break
  }
  return i
}

function isAsyncSyntax(src, afterAsyncIdx, n) {
  const p = skipWsNoNewline(src, afterAsyncIdx, n)
  if (p < 0 || p >= n) return false
  const c = src.charCodeAt(p)
  // Reject async (...), async [...], async *gen(), async #priv(), async 'm'(), async 0(), async function, async x =>, async m()
  if (c === 40 || c === 91 || c === 42 || c === 35) return true
  if (c === 34 || c === 39) {
    let j = p + 1
    while (j < n) {
      const sc = src.charCodeAt(j)
      if (sc === 92) { j += 2; continue }
      if (sc === c) { j++; break }
      j++
    }
    const pParen = skipWsAndComments(src, j, n)
    return pParen < n && src.charCodeAt(pParen) === 40
  }
  if (c >= 48 && c <= 57) {
    let j = p + 1
    while (j < n && (isIdentPart(src.charCodeAt(j)) || src.charCodeAt(j) === 46)) j++
    const pParen = skipWsAndComments(src, j, n)
    return pParen < n && src.charCodeAt(pParen) === 40
  }
  const w = readWordAt(src, p, n)
  if (!w) return false
  if (w.word === 'function') return true
  const pAfter = skipWsAndComments(src, w.end, n)
  if (pAfter >= n) return false
  const chAfter = src.charCodeAt(pAfter)
  return chAfter === 40 || (chAfter === 61 && pAfter + 1 < n && src.charCodeAt(pAfter + 1) === 62)
}

// Single-pass lexical scan: blocks static/dynamic/import.meta `import`, `async`/`await`
// (including unicode-escaped keywords) outside comments/strings/templates/regexes,
// and cleanly rewrites top-level ES exports.
function transformGuestSource(rawSource) {
  const src = rawSource.charCodeAt(0) === 0xfeff ? rawSource.slice(1) : rawSource
  const n = src.length
  const edits = []
  let defaultName = null
  let needsDefaultLet = false
  let braceDepth = 0
  const tplBraceStack = []
  const parenCtrlStack = []
  let prevKind = 'punct' // 'punct' | 'word' | 'value' | 'closeParenCtrl'
  let prevWord = ''
  let afterDot = false
  let i = 0

  function scanTemplateChunk() {
    while (i < n) {
      const c = src.charCodeAt(i)
      if (c === 92) { i += 2; continue }
      if (c === 96) { i++; prevKind = 'value'; prevWord = ''; afterDot = false; return }
      if (c === 36 && i + 1 < n && src.charCodeAt(i + 1) === 123) {
        i += 2
        tplBraceStack.push(braceDepth)
        braceDepth++
        prevKind = 'punct'
        prevWord = ''
        afterDot = false
        return
      }
      i++
    }
  }

  while (i < n) {
    const c = src.charCodeAt(i)
    // Whitespace
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11) {
      i++
      continue
    }
    // Comments or regex or division
    if (c === 47) {
      const c2 = i + 1 < n ? src.charCodeAt(i + 1) : 0
      if (c2 === 47) {
        i += 2
        while (i < n && src.charCodeAt(i) !== 10 && src.charCodeAt(i) !== 13) i++
        continue
      }
      if (c2 === 42) {
        i += 2
        while (i + 1 < n && !(src.charCodeAt(i) === 42 && src.charCodeAt(i + 1) === 47)) i++
        i = Math.min(n, i + 2)
        continue
      }
      const canRegex = prevKind === 'punct' || prevKind === 'closeParenCtrl' ||
        (prevKind === 'word' && REGEX_PREV_WORDS.has(prevWord))
      if (canRegex) {
        i++
        let inClass = false
        while (i < n) {
          const rc = src.charCodeAt(i)
          if (rc === 92) { i += 2; continue }
          if (rc === 91) inClass = true
          else if (rc === 93) inClass = false
          else if (rc === 47 && !inClass) { i++; break }
          else if (rc === 10 || rc === 13) break
          i++
        }
        while (i < n && isIdentPart(src.charCodeAt(i))) i++
        prevKind = 'value'
        prevWord = ''
        afterDot = false
        continue
      }
      i += (c2 === 61 ? 2 : 1)
      prevKind = 'punct'
      prevWord = ''
      afterDot = false
      continue
    }
    // String literals
    if (c === 34 || c === 39) {
      const quote = c
      i++
      while (i < n) {
        const sc = src.charCodeAt(i)
        if (sc === 92) { i += 2; continue }
        if (sc === quote) { i++; break }
        i++
      }
      prevKind = 'value'
      prevWord = ''
      afterDot = false
      continue
    }
    // Template literal start
    if (c === 96) {
      i++
      scanTemplateChunk()
      continue
    }
    // Numbers
    if ((c >= 48 && c <= 57) || (c === 46 && i + 1 < n && src.charCodeAt(i + 1) >= 48 && src.charCodeAt(i + 1) <= 57)) {
      i++
      while (i < n) {
        const nc = src.charCodeAt(i)
        if ((nc >= 48 && nc <= 57) || (nc >= 65 && nc <= 90) || (nc >= 97 && nc <= 122) || nc === 46 || nc === 95) {
          if ((nc === 101 || nc === 69) && i + 1 < n && (src.charCodeAt(i + 1) === 43 || src.charCodeAt(i + 1) === 45)) i++
          i++
        } else break
      }
      prevKind = 'value'
      prevWord = ''
      afterDot = false
      continue
    }
    // Identifiers / keywords (including unicode escapes)
    if (isIdentStart(c) || (c === 92 && i + 1 < n && src.charCodeAt(i + 1) === 117)) {
      const tok = readWordAt(src, i, n)
      if (!tok) {
        i++
        prevKind = 'punct'
        prevWord = ''
        afterDot = false
        continue
      }
      const { word, start, end } = tok
      i = end
      if (!afterDot) {
        if (word === 'import') {
          throw new Forfeit('脚本包含不允许的模块导入语法')
        }
        if (word === 'async' && isAsyncSyntax(src, i, n)) {
          throw new Forfeit('策略必须为同步函数，禁止使用 async / 异步微任务')
        }
        if (word === 'await') {
          const pAfter = skipWsAndComments(src, i, n)
          if (pAfter >= n || src.charCodeAt(pAfter) !== 58) {
            throw new Forfeit('策略必须为同步函数，禁止使用 async / 异步微任务')
          }
        }
        if (word === 'export' && braceDepth === 0) {
          const p1 = skipWsAndComments(src, i, n)
          const w1 = readWordAt(src, p1, n)
          if (!w1) throw new Forfeit('脚本解析或初始化失败')
          if (w1.word === 'default') {
            if (defaultName !== null) throw new Forfeit('脚本解析或初始化失败')
            const p2 = skipWsAndComments(src, w1.end, n)
            const w2 = readWordAt(src, p2, n)
            if (w2 && (w2.word === 'function' || w2.word === 'async' || w2.word === 'class')) {
              let kwEnd = w2.end
              let isFunc = w2.word === 'function'
              let isClass = w2.word === 'class'
              if (w2.word === 'async') {
                const pNext = skipWsAndComments(src, w2.end, n)
                const wNext = readWordAt(src, pNext, n)
                if (wNext && wNext.word === 'function') {
                  isFunc = true
                  kwEnd = wNext.end
                }
              }
              if (isFunc || isClass) {
                let pAfterKw = skipWsAndComments(src, kwEnd, n)
                if (isFunc && pAfterKw < n && src.charCodeAt(pAfterKw) === 42) {
                  pAfterKw = skipWsAndComments(src, pAfterKw + 1, n)
                }
                const nameTok = readWordAt(src, pAfterKw, n)
                if (nameTok) {
                  edits.push({ start, end: w1.end, text: '' })
                  defaultName = nameTok.word
                } else {
                  edits.push({ start, end: w1.end, text: '' })
                  edits.push({ start: pAfterKw, end: pAfterKw, text: ' ___tanke_default___ ' })
                  defaultName = '___tanke_default___'
                }
              } else {
                edits.push({ start, end: w1.end, text: '___tanke_default___ = ' })
                defaultName = '___tanke_default___'
                needsDefaultLet = true
              }
            } else {
              edits.push({ start, end: w1.end, text: '___tanke_default___ = ' })
              defaultName = '___tanke_default___'
              needsDefaultLet = true
            }
            i = w1.end
            prevKind = 'word'
            prevWord = 'default'
            afterDot = false
            continue
          } else if (EXPORT_DECL_WORDS.has(w1.word)) {
            edits.push({ start, end: i, text: '' })
            prevKind = 'punct'
            prevWord = ''
            afterDot = false
            continue
          } else {
            throw new Forfeit('脚本解析或初始化失败')
          }
        }
      }
      prevKind = 'word'
      prevWord = word
      afterDot = false
      continue
    }
    // Punctuation & delimiters
    if (c === 123) {
      braceDepth++
      i++
      prevKind = 'punct'
      prevWord = ''
      afterDot = false
      continue
    }
    if (c === 125) {
      braceDepth = Math.max(0, braceDepth - 1)
      i++
      if (tplBraceStack.length && braceDepth === tplBraceStack[tplBraceStack.length - 1]) {
        tplBraceStack.pop()
        scanTemplateChunk()
        continue
      }
      prevKind = 'punct'
      prevWord = ''
      afterDot = false
      continue
    }
    if (c === 40) {
      parenCtrlStack.push(prevKind === 'word' && CTRL_WORDS.has(prevWord))
      i++
      prevKind = 'punct'
      prevWord = ''
      afterDot = false
      continue
    }
    if (c === 41) {
      const wasCtrl = parenCtrlStack.pop()
      i++
      prevKind = wasCtrl ? 'closeParenCtrl' : 'value'
      prevWord = ''
      afterDot = false
      continue
    }
    if (c === 93) {
      i++
      prevKind = 'value'
      prevWord = ''
      afterDot = false
      continue
    }
    if (c === 46) {
      i++
      afterDot = true
      prevKind = 'punct'
      prevWord = ''
      continue
    }
    if (c === 63 && i + 1 < n && src.charCodeAt(i + 1) === 46 &&
        !(i + 2 < n && src.charCodeAt(i + 2) >= 48 && src.charCodeAt(i + 2) <= 57)) {
      i += 2
      afterDot = true
      prevKind = 'punct'
      prevWord = ''
      continue
    }
    if ((c === 43 && i + 1 < n && src.charCodeAt(i + 1) === 43) ||
        (c === 45 && i + 1 < n && src.charCodeAt(i + 1) === 45)) {
      i += 2
      prevKind = 'value'
      prevWord = ''
      afterDot = false
      continue
    }
    i++
    prevKind = 'punct'
    prevWord = ''
    afterDot = false
  }

  if (defaultName === null) throw new Forfeit('需要默认导出同步函数 decide')

  let out = ''
  let pos = 0
  for (const e of edits) {
    out += src.slice(pos, e.start) + e.text
    pos = e.end
  }
  out += src.slice(pos)
  const prefix = needsDefaultLet ? 'let ___tanke_default___;\n' : ''
  return `return (function(){\n'use strict';\n${prefix}${out}\n;return ${defaultName};\n})();`
}

function hashSource(str) {
  let h1 = 0x811c9dc5
  let h2 = 5381
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 = ((h2 << 5) + h2) ^ c
  }
  return `${h1 >>> 0}:${h2 >>> 0}:${str.length}`
}

const factoryCache = new Map()
const FACTORY_CACHE_MAX = 64

function compileGuestFactory(source) {
  if (typeof source !== 'string' || hostByteLength(source) > 128 * 1024) {
    throw new Forfeit('策略必须为不超过 128 KiB 的 JavaScript 源码')
  }
  const key = hashSource(source)
  const cached = factoryCache.get(key)
  if (cached && cached.source === source) {
    factoryCache.delete(key)
    factoryCache.set(key, cached)
    return cached.factory
  }
  const body = transformGuestSource(source)
  let factory
  try {
    factory = new HostFunction(...SHADOW_PARAMS, body)
  } catch {
    throw new Forfeit('脚本解析或初始化失败')
  }
  if (factoryCache.size >= FACTORY_CACHE_MAX) {
    factoryCache.delete(factoryCache.keys().next().value)
  }
  factoryCache.set(key, { source, factory })
  return factory
}

function makePlayerMath(seed) {
  let s = seed
  return {
    ...MATH_BASE,
    random() {
      s = (1664525 * s + 1013904223) >>> 0
      return s / 4294967296
    }
  }
}

function cloneTank(t) {
  return t.team !== undefined
    ? { id: t.id, team: t.team, x: t.x, y: t.y, angle: t.angle, ammo: t.ammo, cooldown: t.cooldown, alive: t.alive }
    : { id: t.id, x: t.x, y: t.y, angle: t.angle, ammo: t.ammo, cooldown: t.cooldown, alive: t.alive }
}

function cloneBullets(raw) {
  const len = raw.length
  const out = new Array(len)
  for (let i = 0; i < len; i++) {
    const b = raw[i]
    out[i] = b.team !== undefined
      ? { x: b.x, y: b.y, vx: b.vx, vy: b.vy, owner: b.owner, team: b.team, life: b.life, armed: b.armed }
      : { x: b.x, y: b.y, vx: b.vx, vy: b.vy, owner: b.owner, life: b.life, armed: b.armed }
  }
  return out
}

function createPilot(source, game, side, isBrawl) {
  const firstStepMs = isBrawl ? 1200 : 800
  const stepMs = isBrawl ? 800 : 500
  const totalMs = isBrawl ? 5000 : 2500
  const t0 = hostNow()
  const factory = compileGuestFactory(source)
  const rawSeed = game.seed ?? (game.round * 31 + game.map)
  const seed = isBrawl ? ((rawSeed + side * 2654435761) >>> 0) : rawSeed
  const playerMath = makePlayerMath(seed)
  let decide
  try {
    decide = factory.call(undefined, playerMath, BlockedPromise)
  } catch (err) {
    if (err instanceof Forfeit) throw err
    throw new Forfeit('脚本解析或初始化失败')
  }
  if (typeof decide !== 'function') throw new Forfeit('需要默认导出同步函数 decide')
  const initElapsed = hostNow() - t0
  if (initElapsed > firstStepMs) throw new Forfeit('单步计算超限')

  const memory = {}
  let totalUsed = initElapsed
  let firstCall = true

  function act() {
    const raw = observe(game, side)
    let state
    if (raw.allies) {
      const enemies = raw.enemies.map(cloneTank)
      const allies = raw.allies.map(cloneTank)
      state = {
        map: raw.map, round: raw.round, seed: raw.seed, complexity: raw.complexity, tick: raw.tick,
        rules: raw.rules, me: cloneTank(raw.me), enemy: enemies[0], enemies, allies,
        walls: raw.walls, polygons: raw.polygons, bullets: cloneBullets(raw.bullets)
      }
    } else if (raw.enemies) {
      const enemies = raw.enemies.map(cloneTank)
      state = {
        map: raw.map, round: raw.round, seed: raw.seed, complexity: raw.complexity, tick: raw.tick,
        rules: raw.rules, me: cloneTank(raw.me), enemy: enemies[0], enemies,
        walls: raw.walls, polygons: raw.polygons, bullets: cloneBullets(raw.bullets)
      }
    } else {
      state = {
        map: raw.map, round: raw.round, seed: raw.seed, complexity: raw.complexity, tick: raw.tick,
        rules: raw.rules, me: cloneTank(raw.me), enemy: cloneTank(raw.enemy),
        walls: raw.walls, polygons: raw.polygons, bullets: cloneBullets(raw.bullets)
      }
    }

    const limit = firstCall ? firstStepMs : stepMs
    firstCall = false
    const start = hostNow()
    let action
    try {
      action = decide(state, memory)
    } catch (err) {
      if (err instanceof Forfeit) throw err
      throw new Forfeit('决策抛错或内存、栈超限')
    }
    const elapsed = hostNow() - start
    if (elapsed > limit) throw new Forfeit('单步计算超限')
    totalUsed += elapsed
    if (totalUsed > totalMs) throw new Forfeit('本局计算总量超限')

    let move, turn, fire
    try {
      if (!action || typeof action !== 'object' || typeof action.then === 'function') {
        throw new Forfeit('需要同步返回动作对象，move、turn 为有限数，fire 为布尔值')
      }
      ;({ move = 0, turn = 0, fire = false } = action)
    } catch (err) {
      if (err instanceof Forfeit) throw err
      throw new Forfeit('决策抛错或内存、栈超限')
    }
    if (!isFiniteNum(move) || !isFiniteNum(turn) || typeof fire !== 'boolean') {
      throw new Forfeit('需要同步返回动作对象，move、turn 为有限数，fire 为布尔值')
    }
    return { move, turn, fire }
  }

  return act
}

function playWatch(sources, opening, record = true) {
  const { map, round, seed, complexity, swap } = opening
  const game = createRound(map, round, seed, complexity)
  const pilots = new Array(sources.length)
  const actions = record ? [] : undefined
  const errors = []

  while (game.winner === null) {
    const orders = new Array(sources.length)
    for (let i = 0; i < sources.length; i++) {
      try {
        const side = swap ? 1 - i : i
        if (!pilots[i]) pilots[i] = createPilot(sources[i], game, side, false)
        orders[i] = pilots[i]()
      } catch (err) {
        if (!(err instanceof Forfeit)) throw err
        errors.push({ i, reason: err.message })
      }
    }
    if (errors.length) {
      return {
        opening,
        winner: errors.length === 2 ? -1 : 1 - errors[0].i,
        ticks: game.tick,
        actions,
        error: errors.map(e => (e.i ? 'B' : 'A') + ' 方' + e.reason).join('，')
      }
    }
    if (sources.length === 1) {
      return { opening, winner: -1, ticks: 0, actions, error: null }
    }
    if (swap) {
      const tmp = orders[0]
      orders[0] = orders[1]
      orders[1] = tmp
    }
    if (actions) actions.push(orders)
    step(game, orders)
  }
  const winner = swap && game.winner >= 0 ? 1 - game.winner : game.winner
  return { opening, winner, ticks: game.tick, actions, error: null }
}

function playBrawl(sources, opening, preFaults) {
  const { map, round, seed, complexity } = opening
  const count = sources.length
  const teamSize = Number.isInteger(opening.teamSize) && opening.teamSize > 1 ? opening.teamSize : 1
  const tankCount = count * teamSize
  const game = createRound(map, round, seed, complexity, {
    brawl: true,
    players: count,
    ...(teamSize > 1 ? { teamSize } : {})
  })
  const pilots = new Array(tankCount).fill(null)
  const actions = []
  const faults = []

  let faultMap = null
  if (preFaults && preFaults.length) {
    faultMap = new Map()
    for (const f of preFaults) {
      let arr = faultMap.get(f.tick)
      if (!arr) { arr = []; faultMap.set(f.tick, arr) }
      arr.push(f)
    }
  }

  while (game.winner === null) {
    const orders = new Array(tankCount)
    const tickFaults = []
    const scheduled = faultMap ? faultMap.get(game.tick) : null
    for (let side = 0; side < tankCount; side++) {
      if (!game.tanks[side].alive) {
        orders[side] = { move: 0, turn: 0, fire: false }
        continue
      }
      if (scheduled) {
        const pre = scheduled.find(f => f.side === side)
        if (pre) {
          tickFaults.push(pre)
          orders[side] = { move: 0, turn: 0, fire: false }
          pilots[side] = null
          continue
        }
      }
      try {
        if (!pilots[side]) pilots[side] = createPilot(sources[Math.floor(side / teamSize)], game, side, true)
        orders[side] = pilots[side]()
      } catch (err) {
        if (!(err instanceof Forfeit)) throw err
        tickFaults.push({ tick: game.tick, side, error: err.message })
        orders[side] = { move: 0, turn: 0, fire: false }
        pilots[side] = null
      }
    }
    if (tickFaults.length) {
      for (const f of tickFaults) {
        faults.push(f)
        game.tanks[f.side].alive = false
      }
      let survivor = -1, aliveTeams = 0
      for (const t of game.tanks) {
        if (!t.alive) continue
        const key = t.team ?? t.id
        if (aliveTeams === 0) { survivor = key; aliveTeams = 1 }
        else if (key !== survivor) { aliveTeams = 2; break }
      }
      if (aliveTeams <= 1) {
        game.winner = aliveTeams === 1 ? survivor : -1
        break
      }
    }
    actions.push(orders)
    step(game, orders)
    for (let side = 0; side < tankCount; side++) {
      if (!game.tanks[side].alive && pilots[side]) pilots[side] = null
    }
  }
  return { opening, winner: game.winner, ticks: game.tick, actions, faults, error: null }
}

self.onmessage = ({ data }) => {
  const { jobId } = data ?? {}
  const wrap = (payload) => (jobId !== undefined ? { jobId, ...payload } : payload)
  try {
    if (data.type === 'brawl') {
      const result = playBrawl(data.sources, data.opening, data.preFaults)
      hostQueueMicrotask(() => hostPostMessage(wrap(result)))
    } else {
      const result = playWatch(data.sources, data.opening, data.record !== false)
      hostQueueMicrotask(() => hostPostMessage(wrap(result)))
    }
  } catch (err) {
    hostQueueMicrotask(() => hostPostMessage(wrap({ fatal: String(err?.message ?? err) })))
  }
}
