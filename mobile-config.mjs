/** @file mobile-config.mjs
 * @brief Einstellungen der Handy-App, die beim Bereitstellen eingetragen werden (siehe docs/HANDY.md).
 *
 * Nichts davon ist geheim: Die Client-ID einer Web-App steht ohnehin in jeder Anmeldeadresse.
 */

/** OAuth-Client-ID (Typ „Webanwendung“) aus dem Google-Cloud-Projekt. Leer = Anmeldung noch nicht eingerichtet. */
export const GOOGLE_CLIENT_ID = "78147347435-rebdr1lp2i2stmhdpbljkdjfkj6217si.apps.googleusercontent.com";

/**
 * Drive-Berechtigung. OFFENE ENTSCHEIDUNG (docs/HANDY.md, „Drive-Zugriff“):
 * - "https://www.googleapis.com/auth/drive" sieht alle Dateien, auch die vom PC über Drive für Desktop
 *   geschriebenen und den von Philipp für Andrea freigegebenen Ordner. Eingeschränkter Bereich, im Testmodus
 *   des Projekts für eingetragene Testnutzer erlaubt.
 * - "https://www.googleapis.com/auth/drive.file" sieht nur Dateien, die diese App angelegt oder per Auswahl
 *   geöffnet hat. Dann muss auch der PC über die API schreiben oder der Ordner einmal ausgewählt werden.
 */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
