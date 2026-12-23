#!/usr/bin/env node
/*
 * Positivitijd — productiebestand bouwen voor Netlify
 * ----------------------------------------------------------------------------
 * Kopieert alleen de bestanden die de website nodig heeft naar dist/.
 * De automatiseringsbestanden (scripts, workflows, tests) en README horen
 * niet op de publieke website.
 */

import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");
const FILES = ["index.html", "styles.css", "data.js", "app.js"];

await rm(DIST_DIR, { recursive: true, force: true });
await mkdir(DIST_DIR, { recursive: true });

for (const file of FILES) {
  await cp(path.join(ROOT_DIR, file), path.join(DIST_DIR, file));
}

console.log(`Positivitijd: ${FILES.length} bestanden naar dist/ gekopieerd.`);
