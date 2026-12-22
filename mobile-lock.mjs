/** @file mobile-lock.mjs
 * @brief Handy-App: Sperrbildschirm, PIN festlegen und ändern, Fingerabdruck (WebAuthn) einrichten und nutzen.
 *
 * Die Regeln (PIN-Hash, Wartezeit, Prüfung der WebAuthn-Antwort) stehen in handy-lock.mjs. Der Fingerabdruck läuft
 * über den Plattform-Authentifikator des Handys mit userVerification "required"; es gibt keinen Server, der die
 * Signatur prüft. Geprüft wird lokal, dass das Gerät den Nutzer bestätigt hat (Flag UV) und die Kennung passt.
 * Das ist eine lokale Sperre, keine Verschlüsselung (docs/HANDY.md). Meldungen stehen immer als Text da.
 */
import { assertionOk } from "./handy-lock.mjs";

const random = (n) => crypto.getRandomValues(new Uint8Array(n));

/** @brief Gibt es einen Fingerabdruck- oder Gesichtssensor, den die App nutzen darf? */
export async function fingerprintAvailable() {
  try {
    return Boolean(await globalThis.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.());
  } catch {
    return false;
  }
}

/**
 * @brief Verdrahtet Sperrbildschirm, PIN-Einrichtung und die Einstellungen der App-Sperre.
 * @param lock lockEngine aus handy-lock.mjs
 * @param unlocked() nach erfolgreichem Entsperren oder Festlegen der PIN
 * @param forget() „PIN vergessen“: entkoppelt das Handy (nach Rückfrage)
 * @return refresh(): zeigt die Knöpfe für den Fingerabdruck passend an
 */
export function mountLock(el, { lock, unlocked, forget }) {
  const say = (id, text, ok = false) => {
    el(id).textContent = text;
    el(id).className = ok ? "ok" : "error";
  };
  async function enter(run, errorId) {
    try {
      await run();
      say(errorId, "");
      await unlocked();
    } catch (error) {
      say(errorId, error.message);
    }
  }
  el("unlock-form").onsubmit = (event) => {
    event.preventDefault();
    const pin = el("unlock-pin").value;
    el("unlock-pin").value = "";
    enter(() => lock.unlock(pin), "unlock-error");
  };
  el("unlock-finger").onclick = () =>
    enter(async () => {
      const id = await lock.fingerprint();
      if (!id) throw new Error("Kein Fingerabdruck eingerichtet. Bitte die PIN eingeben.");
      let answer;
      try {
        answer = await navigator.credentials.get({
          publicKey: {
            challenge: random(32),
            rpId: location.hostname,
            allowCredentials: [{ type: "public-key", id }],
            userVerification: "required",
            timeout: 60_000
          }
        });
      } catch {
        throw new Error("Fingerabdruck nicht erkannt oder abgebrochen. Bitte die PIN eingeben.");
      }
      if (!answer || !assertionOk(answer.rawId, answer.response?.authenticatorData, id))
        throw new Error("Fingerabdruck nicht bestätigt. Bitte die PIN eingeben.");
    }, "unlock-error");
  el("unlock-forgot").onclick = forget;
  el("pin-setup-form").onsubmit = (event) => {
    event.preventDefault();
    const [pin, repeat] = [el("pin-new").value, el("pin-repeat").value];
    el("pin-new").value = el("pin-repeat").value = "";
    enter(() => lock.setPin(pin, repeat), "pin-setup-error");
  };
  el("pin-change-form").onsubmit = async (event) => {
    event.preventDefault();
    const [old, pin, repeat] = [el("pin-old").value, el("pin-change").value, el("pin-change-repeat").value];
    el("pin-old").value = el("pin-change").value = el("pin-change-repeat").value = "";
    try {
      await lock.changePin(old, pin, repeat);
      say("pin-change-note", "Neue PIN gespeichert.", true);
    } catch (error) {
      say("pin-change-note", error.message);
    }
  };
  el("finger-enroll").onclick = async () => {
    const old = el("pin-old").value;
    el("pin-old").value = "";
    if (!old) {
      say("pin-change-note", "Bitte zuerst oben deine bisherige PIN eingeben, dann noch einmal tippen.");
      el("pin-old").focus();
      return;
    }
    try {
      await lock.unlock(old);
    } catch (error) {
      say("pin-change-note", error.message);
      return;
    }
    try {
      const made = await navigator.credentials.create({
        publicKey: {
          rp: { name: "Phinance", id: location.hostname },
          user: { id: random(16), name: "finanz-handy", displayName: "Phinance" },
          challenge: random(32),
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 }
          ],
          authenticatorSelection: {
            authenticatorAttachment: "platform",
            userVerification: "required",
            residentKey: "discouraged"
          },
          attestation: "none",
          timeout: 60_000
        }
      });
      await lock.saveFingerprint(made.rawId);
      say("pin-change-note", "Fingerabdruck eingerichtet. Die PIN gilt weiter.", true);
    } catch {
      say("pin-change-note", "Der Fingerabdruck ließ sich nicht einrichten.");
    }
    await refresh();
  };
  el("finger-forget").onclick = async () => {
    await lock.forgetFingerprint();
    say("pin-change-note", "Fingerabdruck entfernt. Entsperren nur noch mit PIN.", true);
    await refresh();
  };
  async function refresh() {
    const [stored, possible] = [await lock.fingerprint(), await fingerprintAvailable()];
    el("unlock-finger").hidden = !stored;
    el("finger-enroll").hidden = Boolean(stored) || !possible;
    el("finger-forget").hidden = !stored;
  }
  return refresh;
}
