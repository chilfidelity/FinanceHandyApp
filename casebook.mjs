/** @file casebook.mjs
 * @brief Originaldateien anhand ihrer Prüfsumme deduplizieren und Fachakten zuordnen.
 */
import { blankWork } from "./assistant.mjs";
export const scopes = ["Philipp", "Andrea", "Gemeinsam", "Nachlass"];

/** @brief Prüft Fallzuordnung und Steuerjahr vor dem Anlegen eines Beleglinks. */
export function validateLabel(scope, year) {
  if (!scopes.includes(scope) || !/^\d{4}$/.test(year) || Number(year) < 1900)
    throw new Error("Bitte Akte und vierstelliges Steuerjahr prüfen.");
}

/** @brief Berechnet die SHA-256-Identität der vollständigen Originalbytes. */
export async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** @brief Hält Originalbytes und fachliche Verknüpfungen einer Akte zusammen. */
export class Casebook {
  work = blankWork();
  originals = new Map();
  links = [];

  async attach(name, bytes, scope, year) {
    validateLabel(scope, year);
    if (!name || !(bytes instanceof Uint8Array)) throw new Error("Ungültiger Beleg.");
    const id = await digest(bytes);
    if (this.links.some((link) => link.id === id && link.scope === scope && link.year === year)) return false;
    if (!this.originals.has(id)) this.originals.set(id, bytes.slice());
    this.links.push({ id, name, scope, year });
    return true;
  }
}
