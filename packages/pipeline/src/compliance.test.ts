import assert from "node:assert/strict";
import test from "node:test";
import { assertScriptCompliant, checkScriptCompliance } from "./compliance.js";

test("blocks guarantees, risk-free claims, and return figures", () => {
  const blocking = (text: string) =>
    checkScriptCompliance(text).filter((f) => f.severity === "block").map((f) => f.rule);
  assert.deepEqual(blocking("Wir garantieren dir Gewinne."), ["guarantee"]);
  assert.deepEqual(blocking("Trading ist risikofrei."), ["risk-free"]);
  assert.deepEqual(blocking("Mit uns machst du 30% Rendite pro Monat."), ["return-figure"]);
  assert.deepEqual(blocking("Werde schnell reich mit unserem System."), ["get-rich"]);
});

test("does not block ordinary training copy", () => {
  const text = "Kein Risikomanagement? Dann lernst du es bei uns. Kein Finfluencer-Hype, echte Methodik.";
  assert.equal(checkScriptCompliance(text).filter((f) => f.severity === "block").length, 0);
});

test("warns on income and certainty wording without blocking", () => {
  const findings = checkScriptCompliance("Sicher handeln und finanziell frei werden.");
  assert.ok(findings.some((f) => f.rule === "certainty" && f.severity === "warn"));
  assert.ok(findings.some((f) => f.rule === "income-claim" && f.severity === "warn"));
  assert.doesNotThrow(() => assertScriptCompliant("Sicher handeln und finanziell frei werden."));
});

test("assertScriptCompliant throws with the offending phrase", () => {
  assert.throws(() => assertScriptCompliant("Das ist garantiert ein Erfolg."), /garantiert/);
});

test("spelled-out numbers count like digits in return, time and money claims", () => {
  const rules = (text: string) => checkScriptCompliance(text).map((f) => `${f.severity}:${f.rule}`);
  assert.ok(rules("Zwanzig Prozent Rendite in dreißig Tagen.").includes("block:return-figure"));
  assert.ok(rules("Zwanzig Prozent Rendite in dreißig Tagen.").includes("warn:time-bound"));
  assert.ok(rules("Mit fünfundzwanzig Prozent Gewinn pro Monat.").includes("block:return-figure"));
  assert.ok(rules("Renditen von zwölf Prozent sind möglich.").includes("block:return-figure"));
  assert.ok(rules("Verdopple dein Geld mit dieser Strategie.").includes("block:return-figure"));
  assert.ok(rules("So kannst du dein Kapital verdreifachen.").includes("block:return-figure"));
  assert.ok(rules("Ich habe in sechs Wochen angefangen.").includes("warn:time-bound"));
  assert.ok(rules("Schon mit fünfhundert Euro starten.").includes("warn:euro-figure"));
  assert.ok(rules("Zweitausend Euro im Monat.").includes("warn:euro-figure"));
  assert.ok(rules("Eintausend Euro Startkapital.").includes("warn:euro-figure"));
  assert.throws(() => assertScriptCompliant("Hol dir dreißig Prozent Rendite."), /dreißig Prozent Rendite/);
});

test("articles and ordinary words are not read as numbers", () => {
  const rules = (text: string) => checkScriptCompliance(text).map((f) => f.rule);
  for (const text of [
    "Ein Prozent der Trader hat einen Plan.", // no return word follows
    "Das ist ein Euro-Thema in Europa.",
    "Lerne in einer Woche die Grundlagen.", // singular: no plural time unit
    "In einigen Tagen startet der Kurs.",
    "Achte auf dein Risiko und handle doppelt so ruhig.",
    "Elf Regeln für deinen Handelstag.",
    "Dreißigjährige lernen in Monaten, nicht Tagen.",
  ]) {
    const hits = rules(text).filter((r) => ["return-figure", "time-bound", "euro-figure"].includes(r));
    assert.deepEqual(hits, [], text);
  }
});
