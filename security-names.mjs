/** @file security-names.mjs
 * @brief Anzeigenamen für Wertpapiere (Philipp, 11.12.2026: „die ganzen kryptischen Kürzel rausnehmen … nur schöne
 * Anzeige-Bezeichnungen, die trotzdem eindeutig aussagen, welches Wertpapier es ist“). Ohne DOM.
 *
 * Aus dem Börsennamen der Bank („… U.ETF Reg. Shs USD Acc. oN“) werden ein lesbarer Name, die Anlageform (Aktie, ETF,
 * Fonds, Anleihe, Rohstoff, Zertifikat, Krypto) und die Währung als eigene Angaben; die Ertragsverwendung
 * (thesaurierend, ausschüttend) bleibt als Merkmal, damit zwei Anteilsklassen unterscheidbar bleiben. Gespeichert wird
 * nichts davon, die Akte behält den Originalnamen. Was sich nicht sicher erkennen lässt, bleibt leer statt geraten.
 */

/** Anlageformen in fester Reihenfolge (auch die Farbe in der Oberfläche hängt daran). */
export const KINDS = ["Aktie", "ETF", "Fonds", "Anleihe", "Rohstoff", "Zertifikat", "Krypto", "Bargeld"];

/** Währungskürzel aus Börsennamen: Nennwert „EO 1“, „DL-,01“ usw. */
const NOMINAL = { EO: "EUR", DL: "USD", SF: "CHF", LS: "GBP", YN: "JPY", DK: "DKK", SK: "SEK", NK: "NOK", CD: "CAD" };
const CODES = ["EUR", "USD", "GBP", "CHF", "JPY", "CAD", "AUD", "DKK", "SEK", "NOK", "HKD", "CNY"];
/** Land der ISIN → Währung, nur wo das eindeutig ist (nicht IE/LU: dort liegen Fonds in vielen Währungen). */
const ISIN_CURRENCY = {
  US: "USD",
  CA: "CAD",
  GB: "GBP",
  CH: "CHF",
  JP: "JPY",
  DK: "DKK",
  SE: "SEK",
  NO: "NOK",
  ...Object.fromEntries(["DE", "FR", "NL", "AT", "BE", "ES", "IT", "FI", "PT"].map((c) => [c, "EUR"]))
};

const CRYPTO = /bitcoin|ethereum|\bsolana\b|\bcrypto|\bkrypto|\bbtc\b|\beth\b/i;
const METAL =
  /\b(?:etc|etn|etp)\b|commodit|xetra-gold|\bgold\b|\bsilver\b|\bsilber\b|platin|palladium|\bcrude\b|\bbrent\b/i;
const ETF = /\bu?\.?etf\b|\bucits\b/i;
const FUND = /\bfonds\b|\bfund\b|\bfds\b|\bsicav\b|\bogaw\b/i;
const BOND = /\banl(?:eihe|\.)|\bbonds?\b|\bnotes?\b|\bbund\b|\bobl\.|\bschatzanw|\bmtn\b|\d+[,.]\d+\s?%/i;
const CERT =
  /zertifikat|\bzert\b|\bturbo\b|knock|optionssch|\bfaktor\b|discount|\bbonus\b|\bmini\b.*\b(?:long|short)\b/i;
/** Fondsanbieter mit Indexbegriff: auch ohne „ETF“ im Namen ein ETF. */
const ISSUER_INDEX =
  /^(?=.*\b(?:ishs|ishares|xtr\.?|xtrackers|vanguard|amundi|spdr|lyxor|invesco|vaneck|franklin|ubs|hsbc)\b)(?=.*\b(?:msci|ftse|s&p|sup\s?\d|stoxx|dax|index|nasdaq|world|core)\b)/i;
const SHARE =
  /\b(?:aktien?|akt\.|shs|shares|reg\.|registered|inh\.|inhaber|namens|vz\.|adrs?|ads|ag|se|n\.?v\.|plc|inc\.?|corp\.?|ltd\.?|s\.?a\.?|spa|asa|ab|oyj|kgaa)(?=\W|$)/i;

/** @brief Anlageform aus Name (und Depot); null, wenn sie nicht sicher erkennbar ist. */
export function securityKind(name, portfolio = "") {
  const text = String(name ?? "");
  if (portfolio === "Krypto") return "Krypto";
  if (/^\s*(?:barbestand|cash|verrechnungskonto)\b/i.test(text)) return "Bargeld";
  if (CRYPTO.test(text)) return "Krypto";
  if (METAL.test(text)) return "Rohstoff";
  if (ETF.test(text)) return "ETF";
  if (FUND.test(text)) return "Fonds";
  if (CERT.test(text)) return "Zertifikat";
  if (BOND.test(text)) return "Anleihe";
  if (ISSUER_INDEX.test(text)) return "ETF";
  if (SHARE.test(text)) return "Aktie";
  return null;
}

/** @brief Währung laut Name (Klasse oder Nennwert), sonst laut ISIN-Land; null, wenn unbekannt. */
export function securityCurrency(name, isin = "") {
  const text = String(name ?? "");
  const code = text.match(new RegExp(`(?<![A-Za-z])(${CODES.join("|")})(?![A-Za-z])`));
  if (code) return code[1];
  const nominal = text.match(/(?<![A-Za-z])(EO|DL|SF|LS|YN|DK|SK|NK|CD)(?=\s?-?[,.\d])/);
  if (nominal) return NOMINAL[nominal[1]];
  const id = String(isin ?? "").toUpperCase();
  return (/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(id) && ISIN_CURRENCY[id.slice(0, 2)]) || null;
}

// Schritt für Schritt: erst Begriffe ausschreiben, dann Kürzel und Rechtsformen entfernen.
const SPELL = [
  [/\bSuP\s?(\d+)/g, "S&P $1"],
  [/\bS&P(\d)/g, "S&P $1"],
  [/\biShs(?:[IV]+)?-?/g, "iShares "],
  [/\bInvescoM[IV]*\b/g, "Invesco"],
  [/\bXtr\.?(?:\s?\((?:IE|LU)\))?(?=\s|-|$)/g, "Xtrackers"],
  [/\bXTR\b/g, "Xtrackers"],
  [/\bBoerse\b/g, "Börse"],
  [/\bEq\.?\s?Weight/gi, "Equal Weight"],
  [/\bPhy\.?(?=\s)/g, "Physical"],
  [/\bDiv\.\s?Aristocr\.?/gi, "Dividend Aristocrats "],
  [/\bBundesrep\.?\s?Deutschland\b/g, "Bund"],
  [/\bAnl\.\s?v\.\s?/g, "Anleihe "],
  [/\b(?:MTN|Med\.-T\.\s?Nts)\s?v\.\s?(?=\d)/g, ""],
  [/\bHldgs?\.?(?=\s|$)/g, "Holdings"],
  [/\bGrp\.?(?=\s|$)/g, "Group"],
  [/\bIntl\.?(?=\s|$)/g, "International"],
  [/\bDt\.\s?/g, "Deutsche "]
];
const DROP = [
  /\bDB ETC PLC\b/gi,
  /\bComm(?:odity)?\.?\s?Securit(?:ies|\.)?/gi,
  /\bCommodities\b/gi,
  /\b(?:U\.?|UCITS\s)ETF\b/gi,
  /\b(?:UCITS|ETF|ETC|ETN|ETP|IHS)\b/gi,
  /\bZ?T?\d{2}\.\d{2}\.\d{2,4}\b/g, // Laufzeitkürzel wie Z15.06.60
  /\b(?:Z|ZT)?\d{2,4}\s?\(\d{2}\/Und\.?\)/gi, // 2012(13/Und)
  /\b(?:Z|ZT)?\d{2}\/Und\.?/gi,
  /\b(?:vink\.\s?)?(?:Reg(?:istered|\.)?|Bearer|Inh(?:aber)?\.?|Namens)[\s-]?(?:Shs|Shares|Akt(?:ien|\.)?|Aktie)\b\.?/gi,
  /\bAct\.\s?Nom\.?/gi,
  /\b(?:Inhaber|Namens|Vorzugs|Stamm)-?aktien\b/gi,
  /\b\d?[CD]\b(?=\s(?:EUR|USD|GBP|CHF|Acc|Dis))/g, // Klassenkürzel 1C, 1D
  /\(?\b(?:Acc|Dis|Dist|Thes|Aussch)\.?\)?/gi,
  /\bo\.?\s?N\.?(?=\s|$)/g,
  /\b(?:EO|DL|SF|LS|YN|DK|SK|NK|CD)\s?-?[,.\d]+/g,
  new RegExp(`(?<![A-Za-z])(?:${CODES.join("|")})(?:-?Hedged|-?Hdg\\.?)?(?![A-Za-z])`, "g"),
  /\b(?:AG|SE|Inc|Corp|Ltd|plc|PLC|N\.V|S\.A|SpA|ASA|Oyj|KGaA|Co)\.?(?=\s|$|,)/g,
  /\s[A-Z](?=\s*$)/ // einzelner Buchstabe am Ende (Klassen- oder Währungsrest)
];

/** @brief Ertragsverwendung, wenn der Name sie nennt. */
export function securityIncome(name) {
  const text = String(name ?? "");
  if (/\b(?:Acc|Thes)\b|\(Acc\)|\b\dC\b/i.test(text)) return "thesaurierend";
  if (/\b(?:Dis|Dist|Aussch)\b|\(Dist?\)|\b\dD\b/i.test(text)) return "ausschüttend";
  return null;
}

/**
 * @brief Lesbarer Name, Anlageform, Währung und Ertragsverwendung einer Position.
 * @param portfolio Depotname; „Krypto“ heißt: der Name ist schon ein Coin
 * @return {title, kind, currency, income, original}
 */
export function securityLabel(name, { isin = "", portfolio = "" } = {}) {
  const original = String(name ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const kind = securityKind(original, portfolio),
    currency = portfolio === "Krypto" || kind === "Bargeld" ? null : securityCurrency(original, isin),
    income = securityIncome(original);
  if (portfolio === "Krypto" || kind === "Bargeld") return { title: original, kind, currency, income, original };
  let title = original;
  for (const [find, put] of SPELL) title = title.replace(find, put);
  for (const find of DROP) title = title.replace(find, " ");
  // „Amundi Index Solutions - Amundi MSCI …“: der Teil nach dem Strich nennt den Anbieter schon.
  const dash = title.match(/^((\S+)[^-–]*?)\s+[-–]\s+(.+)$/);
  if (dash && dash[3].split(/\s/)[0] === dash[2]) title = dash[3];
  else if (dash && dash[1] === dash[2]) title = dash[2] + " " + dash[3];
  title = title
    .replace(/\s*[-–]\s*(?=[-–]|$)/g, " ")
    .replace(/^\s*[-–,.]\s*/, "")
    .replace(/\s+/g, " ")
    .replace(/[\s,.\-–/(]+$/, "")
    .trim();
  return { title: title.length >= 3 ? title : original, kind, currency, income, original };
}
