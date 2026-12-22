/** @file handy-lock.mjs
 * @brief App-Sperre des Handys: eigene PIN (nur als PBKDF2-Hash), wachsende Wartezeit nach Fehlversuchen,
 * optional Fingerabdruck (WebAuthn, nur die Kennung) und wann wieder gesperrt wird. Ohne DOM.
 *
 * Die Sperre ist lokal: Sie hält Blicke und jemanden fern, der ein entsperrtes Handy findet oder die App öffnet.
 * Sie verschlüsselt nichts zusätzlich; der Handy-Schlüssel liegt weiterhin als nicht exportierbarer CryptoKey im
 * Gerät (siehe docs/HANDY.md). Ablage (kv) wird übergeben: im Browser IndexedDB, in Tests eine Attrappe.
 */

/** Durchläufe von PBKDF2-SHA-256 für die PIN (Vorgabe von Philipp: mindestens 200 000). */
export const PIN_ITERATIONS = 250_000;
/** Nach so vielen Millisekunden im Hintergrund fragt die App wieder nach PIN oder Fingerabdruck. */
export const LOCK_AFTER = 2 * 60 * 1000;
const PIN = "sperre:pin",
  FAILS = "sperre:fehlversuche",
  FINGER = "sperre:fingerabdruck",
  FREE_TRIES = 3,
  MAX_WAIT = 15 * 60 * 1000;

/** @brief Prüft eine neue PIN: 4 bis 8 Ziffern, zweimal gleich eingegeben. Wirft mit lesbarer Meldung. */
export function checkNewPin(pin, repeat) {
  const value = String(pin ?? "");
  if (!/^\d{4,8}$/.test(value)) throw new Error("Die PIN hat 4 bis 8 Ziffern.");
  const steps = [...value].slice(1).map((digit, i) => Number(digit) - Number(value[i]));
  if ([0, 1, -1].some((step) => steps.every((s) => s === step)))
    throw new Error("Diese PIN ist zu leicht zu erraten. Bitte keine gleichen oder fortlaufenden Ziffern.");
  if (value !== String(repeat ?? "")) throw new Error("Die beiden PINs sind verschieden. Bitte noch einmal.");
  return value;
}

/** @brief Wartezeit in Millisekunden nach count Fehlversuchen: drei frei, dann 30 s, 60 s, 120 s … höchstens 15 min. */
export function waitAfter(count) {
  return count < FREE_TRIES ? 0 : Math.min(MAX_WAIT, 30_000 * 2 ** (count - FREE_TRIES));
}

/** @brief Muss nach der Zeit im Hintergrund wieder entsperrt werden? hiddenAt: Zeitpunkt in ms oder null. */
export const lockDue = (hiddenAt, now) => Number.isFinite(hiddenAt) && now - hiddenAt >= LOCK_AFTER;

/** @brief Hat eine WebAuthn-Antwort den Nutzer am Gerät geprüft (Flag UV im authenticatorData) und passt die Kennung? */
export function assertionOk(rawId, authenticatorData, storedId) {
  const id = new Uint8Array(rawId || []),
    data = new Uint8Array(authenticatorData || []),
    stored = new Uint8Array(storedId || []);
  return (
    data.length >= 37 &&
    (data[32] & 0x04) !== 0 &&
    id.length > 0 &&
    id.length === stored.length &&
    id.every((b, i) => b === stored[i])
  );
}

async function derive(pin, salt, iterations) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, 256)
  );
}
/** Vergleich ohne frühen Abbruch. */
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * @brief Sperre mit Ablage kv ({get, set, del}, asynchron) und Uhr now (ms).
 * @return {hasPin, setPin, unlock, waitLeft, fingerprint, saveFingerprint, forgetFingerprint, reset}
 */
export function lockEngine({ kv, now = () => Date.now() }) {
  async function fails() {
    const saved = await kv.get(FAILS);
    return saved && Number.isInteger(saved.count) ? saved : { count: 0, until: 0 };
  }
  const engine = {
    /** Ist eine PIN gesetzt? Ohne PIN zeigt die App nichts, bis eine gesetzt ist. */
    async hasPin() {
      const saved = await kv.get(PIN);
      return Boolean(saved?.hash && saved?.salt);
    },
    /** Setzt oder ändert die PIN (nach checkNewPin). Gespeichert werden nur Salz, Durchläufe und Hash. */
    async setPin(pin, repeat) {
      const value = checkNewPin(pin, repeat),
        salt = crypto.getRandomValues(new Uint8Array(16));
      await kv.set(PIN, { salt, iterations: PIN_ITERATIONS, hash: await derive(value, salt, PIN_ITERATIONS) });
      await kv.del(FAILS);
    },
    /** Ändert die PIN. Ohne die bisherige geht es nicht: Wer das offene Handy kurz in der Hand hat, sperrt es sonst um. */
    async changePin(old, pin, repeat) {
      checkNewPin(pin, repeat);
      await engine.unlock(old);
      await engine.setPin(pin, repeat);
    },
    /** Noch zu wartende Millisekunden nach Fehlversuchen (0 = sofort möglich). */
    async waitLeft() {
      return Math.max(0, (await fails()).until - now());
    },
    /**
     * Entsperrt mit der PIN. Wirft mit lesbarer Meldung bei falscher PIN oder solange gewartet werden muss; jeder
     * Fehlversuch verlängert die Wartezeit (waitAfter), auch über einen Neustart der App hinweg.
     */
    async unlock(pin) {
      const saved = await kv.get(PIN);
      if (!saved?.hash) throw new Error("Es ist noch keine PIN gesetzt.");
      const state = await fails(),
        left = state.until - now();
      if (left > 0) throw new Error(`Bitte noch ${Math.ceil(left / 1000)} Sekunden warten.`);
      const value = String(pin ?? "");
      const ok =
        /^\d{4,8}$/.test(value) &&
        same(await derive(value, new Uint8Array(saved.salt), saved.iterations), new Uint8Array(saved.hash));
      if (ok) {
        await kv.del(FAILS);
        return true;
      }
      const count = state.count + 1,
        wait = waitAfter(count);
      await kv.set(FAILS, { count, until: now() + wait });
      throw new Error(
        wait
          ? `Falsche PIN. Nächster Versuch in ${Math.ceil(wait / 1000)} Sekunden.`
          : `Falsche PIN. Noch ${FREE_TRIES - count} ${FREE_TRIES - count === 1 ? "Versuch" : "Versuche"} ohne Wartezeit.`
      );
    },
    /** Kennung des eingerichteten Fingerabdrucks (WebAuthn) oder null. */
    async fingerprint() {
      const saved = await kv.get(FINGER);
      return saved?.id ? new Uint8Array(saved.id) : null;
    },
    /** Merkt die Kennung eines neu eingerichteten Fingerabdrucks. */
    async saveFingerprint(rawId) {
      const id = new Uint8Array(rawId || []);
      if (!id.length) throw new Error("Der Fingerabdruck ließ sich nicht einrichten.");
      await kv.set(FINGER, { id });
    },
    /** Entfernt den Fingerabdruck; die PIN bleibt. */
    async forgetFingerprint() {
      await kv.del(FINGER);
    },
    /** Alles zur Sperre weg (beim Entkoppeln und bei „PIN vergessen“, das immer auch entkoppelt). */
    async reset() {
      for (const key of [PIN, FAILS, FINGER]) await kv.del(key);
    }
  };
  return engine;
}
