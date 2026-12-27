#!/usr/bin/env node
/**
 * Generates D:/RelicsnRockets/promo/DREHBUCH.md (German) from the edit lists, the shot docs and the voice lines.
 *   node promo/tools/shot_docs.mjs && node promo/tools/make_drehbuch.mjs
 * The generated file is the screenplay the video is built from: change a shot parameter or an edit entry, re-run
 * the commands listed next to it, done.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { PROMO_ROOT } from '../lib/session.mjs';
import { timeline, at } from '../audio_mix.mjs';

const read = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const edit = { '16x9': read(new URL('../edit/edit_16x9.json', import.meta.url)), '9x16': read(new URL('../edit/edit_9x16.json', import.meta.url)) };
const shots = read(new URL('../edit/shots.json', import.meta.url));
const lines = read(`${PROMO_ROOT}/audio/vo/lines.json`);
const beats = existsSync(`${PROMO_ROOT}/audio/beats.json`) ? read(`${PROMO_ROOT}/audio/beats.json`) : {};

const mm = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const code = (s) => `\`${s}\``;
const out = [];
const P = (s = '') => out.push(s);

P('# Relics\'n\'Rockets — Promo-Video: Drehbuch und Bauanleitung');
P();
P('> Erzeugt von `relicsnrockets/web/promo/tools/make_drehbuch.mjs`. Diese Datei ändert man nicht von Hand: Parameter und Schnittlisten stehen in den Quelldateien (siehe Abschnitt 4), danach das Drehbuch neu erzeugen.');
P();
P('## 1. Konzept');
P();
P('Alles wird in der echten 3D-Welt des Spiels gerendert (Three.js, echte Modelle, Effekte, Kampflogik der Kampf-Layer). Eine eigene Kamera-Regie fährt Bild für Bild (virtuelle Uhr), so ist die Aufnahme ruckelfrei und wiederholbar. Der Aufbau folgt dem alten Promo (`web/assets/media/RnR.mp4`): **Logo/klein anfangen → Build your Empire → Research an extensive Tech Tree → Plan your first Defense → Evolve through the Eras → And in the End / Prevail… → „Maybe.“**. Dazu kommen Drohnenflug, Ruler-Verfolgerkamera, Zeitlupe, Ären-Morph mit Dolly-Zoom, senkrechte Vogelperspektive.');
P();
P('**Fassung 2** zeigt die neuen Karten des Spiels: Berge, Terrassen, Seen, Flüsse mit Brücken, Felder und Wald. Zwei Welten tragen den Film: das **Seetal** (`promo-valley`), in dem das Reich vom Lager bis zur Festung am selben Ufer wächst, und die **Bergfeste** (`promo-fortress`) für das Kapitel „Plan your Defense“. Neu im Bild sind der Landschaftsflug (S21), das Stadttor (S22) und der Hafen (S23). Der Hafen wechselt im Ären-Morph (S10) mit, und der Drohnenflug (S11) beginnt über dem See am Container Port. Musik, Sprecher und Titel haben dieselben Zeiten wie in Fassung 1 (`DREHBUCH_v1.md`).');
P();
P('Die **Karten** baut `promo/tools/build_maps.mjs` mit dem Geländegenerator des Spiels, die Berge sind leicht überhöht. Die Labyrinthe folgen dem Gelände: weite Bögen, Kehren und ein Aufstieg zum Burghügel statt paralleler Bahnen, Türme in Gruppen an den Kurven, Gebäude in Vierteln. `promo/tools/check_maps.mjs` prüft, dass jede Karte die Regeln des Spiels einhält (Bauplätze, kürzester Weg wie auf dem Server, ein Tor je Stufe, Hafen am Wasser).');
P();
P('Der **Anmarsch vor dem Stadttor** (S05, S13, S22) ist inszeniert: Im Spiel erscheinen die Critter erst am Tor. Für die Kamera läuft eine zweite Critter-Ebene des Spiels durch die Felder und über die Brücke bis in das Tor (`cinema/approach.js`).');
P();
P('Die Pointe „Prevail… Maybe.“ bleibt. Die Musik wechselt je Ära (Stone → Medieval → Renaissance → Techno → Future), der Drop des Future-Tracks trifft den Kampf, vor „Maybe.“ liegt die einzige Pause (Stilmittel).');
P();
P('Der Kampf im Schlussakt ist **inszeniert**: eine kleine deterministische Simulation (`cinema/battle_sim.js`) schickt dieselben Nachrichten an die Kampf-Layer des Spiels, die der Server schickt. Türme zielen und schießen, Geschosse fliegen, Critter sterben, Leben fällt — nur der Ausgang ist geplant. Das Tempo lässt sich je Shot einstellen (siehe Parameter).');
P();

for (const key of ['16x9', '9x16']) {
  const e = edit[key];
  const tl = timeline(e);
  P(`## ${key === '16x9' ? '2' : '3'}. Ablauf ${key === '16x9' ? '16:9 (Hauptfassung)' : '9:16 (Social-Cut)'} — ${tl.total.toFixed(1)} s`);
  P();
  P(`Schnittliste: ${code(`web/promo/edit/edit_${key}.json`)}. Zeiten am Clip verankert (Clip + Versatz): ändert man die Länge eines Clips, wandern Titel, Sprecher und Musik mit.`);
  P();
  P('| Clip | Zeit | Dauer | Akt | Shot | Inhalt | Sprecher (Zeit) | Titel |');
  P('|---|---|---|---|---|---|---|---|');
  for (const c of e.clips) {
    const t0 = tl.start[c.id];
    const dur = c.black ?? (c.to - c.from) / (c.speed ?? 1);
    const vo = e.vo.filter((v) => v.clip === c.id).map((v) => `${mm(at(tl, v))} „${lines[v.file].text}“`).join('<br>');
    const ti = (e.titles || []).filter((t) => t.clip === c.id).map((t) => `${mm(at(tl, t))} ${t.id}`).join('<br>');
    const range = c.shot ? `${c.shot} (${c.from}–${c.to} s${c.speed ? `, ${c.speed}×` : ''})` : 'Schwarz';
    P(`| ${c.id} | ${mm(t0)} | ${dur.toFixed(1)} s | ${c.act} | ${range} | ${c.note} | ${vo || '–'} | ${ti || '–'} |`);
  }
  P();
  P('Musik:');
  P();
  P('| Zeit | Länge | Track | Stelle im Track | Übergang | Lautstärke (Zeit s: dB) | Bemerkung |');
  P('|---|---|---|---|---|---|---|');
  for (const m of e.music) {
    const t0 = at(tl, m);
    P(`| ${mm(t0)} | ${m.dur.toFixed(1)} s | ${m.track} | ab ${m.trackStart.toFixed(2)} s | ein ${m.fadeIn ?? 0} s / aus ${m.fadeOut ?? 0} s | ${m.gain.map(([t, d]) => `${t}: ${d}`).join(', ')} | ${m.note || ''} |`);
  }
  P();
}

P('## 4. Einzelne Stellen nachjustieren');
P();
P('Ablauf: **Shot neu aufnehmen** (nur der betroffene) → **zusammenschneiden**. Alle Befehle im Ordner `relicsnrockets/web`; der lokale Vite-Server muss laufen (`npx vite --config promo/promo.vite.config.js`, Port 5180).');
P();
P('```bash');
P('# 1) Vorschau eines Shots (960×540, 30 fps, ~15 s) — Parameter beliebig überschreiben:');
P('node promo/capture.mjs s13_gate_view --preview --param camBack=3 --param fov=40');
P('node promo/tools/contact_sheet.mjs s13_gate_view          # Kontaktbogen zum schnellen Ansehen');
P('# 2) fertige Aufnahme (1920×1080 @ DPR 2 = 3840×2160, 60 fps, PNG):');
P('node promo/capture.mjs s13_gate_view --param camBack=3 --param fov=40');
P('# 3) Hochformat (9:16):');
P('node promo/capture.mjs s13_gate_view --format tall');
P('# 4) jedes Bild prüfen (Lücken, Sprünge, Kamera in einem Modell):');
P('node promo/tools/check_frames.mjs 16x9 --quality final');
P('# 5) zusammenschneiden:');
P('node promo/assemble.mjs 16x9 --quality preview            # schneller Animatic mit Ton');
P('node promo/assemble.mjs 16x9 --quality final --res 1080   # 1080p60');
P('node promo/assemble.mjs 16x9 --quality final --res 2160   # 4K-Master');
P('node promo/assemble.mjs 9x16 --quality final --res 1080   # Hochformat 1080×1920');
P('```');
P();
P('Die dauerhaften Änderungen schreibt man in die Quelldatei des Shots (`promo/shots/<id>.js`, Block `params`) oder in die Schnittliste. `--param` gilt nur für den einen Aufruf. Wichtig: Beim Zusammenschneiden werden die zuletzt aufgenommenen Frames verwendet; ein neu aufgenommener Shot ersetzt die alten Frames automatisch.');
P();
P('Was man typischerweise ändert:');
P();
P('| Wunsch | Wo | Was tun |');
P('|---|---|---|');
P('| Shot länger/kürzer im Video | Schnittliste `from`/`to` des Clips | nur neu zusammenschneiden (Frames reichen) |');
P('| Shot selbst länger | `duration` im Shot-Modul | neu aufnehmen, dann zusammenschneiden |');
P('| Kamera anders | `camera()` bzw. `params` im Shot-Modul | neu aufnehmen |');
P('| Lichtstimmung (Tag, Dämmerung, Sturm …) | `mood` (Parameter) | neu aufnehmen |');
P('| Kampf wilder/ruhiger | `speedBoost`, `damageBoost`, `waves` im Setup des Kampf-Shots | neu aufnehmen |');
P('| Clips umstellen oder weglassen | Reihenfolge in der Schnittliste | zusammenschneiden |');
P('| Titeltext | `TITLES` in `promo/titles/titles.mjs` | `node promo/titles/titles.mjs`, zusammenschneiden |');
P('| Sprecher an anderer Stelle | `vo` (Clip + `offset`) | zusammenschneiden |');
P('| Neue Sprecher-Datei | `D:/RelicsnRockets/promo/audio/vo/VOnn.wav` (Text in `lines.json`) | zusammenschneiden |');
P('| Musik lauter/leiser, Übergänge | `music` (`gain`, `fadeIn`, `fadeOut`, `trackStart`) | zusammenschneiden (nur Ton, ~5 s) |');
P('| Karte ändern (Gelände, Weg, Viertel, Häfen) | `promo/tools/worlds.mjs`, danach `node promo/tools/build_maps.mjs` und `node promo/tools/check_maps.mjs` | betroffene Shots neu aufnehmen |');
P();

P('## 5. Shots im Detail (Kamera und Parameter)');
P();
const used = new Set([...edit['16x9'].clips, ...edit['9x16'].clips].filter((c) => c.shot).map((c) => c.shot));
for (const id of Object.keys(shots).sort()) {
  const s = shots[id];
  if (!used.has(id)) continue;
  P(`### ${id} — ${s.doc?.title || id}`);
  P();
  P(`- Karte: ${code(s.fixture)} · Länge ${s.duration} s · ${s.fps} fps · Datei ${code(`web/promo/shots/${id}.js`)}`);
  if (s.doc?.chapter) P(`- Kapitel: ${s.doc.chapter}`);
  if (s.doc?.camera) P(`- Kamera: ${s.doc.camera}`);
  const used16 = edit['16x9'].clips.filter((c) => c.shot === id).map((c) => `${c.id} (${c.from}–${c.to} s)`);
  const used9 = edit['9x16'].clips.filter((c) => c.shot === id).map((c) => `${c.id} (${c.from}–${c.to} s)`);
  P(`- Verwendet in: 16:9 ${used16.join(', ') || '–'}; 9:16 ${used9.join(', ') || '–'}`);
  P();
  P('| Parameter | Standard | Bedeutung |');
  P('|---|---|---|');
  for (const [k, v] of Object.entries(s.params)) P(`| ${code(k)} | ${code(JSON.stringify(v))} | ${s.doc?.params?.[k] || ''} |`);
  P();
  P(`Aufnahme: ${code(`node promo/capture.mjs ${id} --preview --param <name>=<wert>`)}`);
  P();
}

P('## 6. Sprechertext');
P();
P('Quelle: eine Datei (`rnr_artwork/input/h253rfm7c9rmw0d2hcfbqtba3c.wav`), automatisch in 13 Zeilen geteilt (`promo/audio/transcribe_vo.py`, `split_vo.py`; Ergebnis in `D:/RelicsnRockets/promo/audio/vo/`). Die Zeilen sind kürzer geworden als geplant; die Zeitpunkte stehen in der Schnittliste.');
P();
P('| Datei | Länge | Text |');
P('|---|---|---|');
for (const [k, v] of Object.entries(lines)) P(`| ${k} | ${v.length.toFixed(2)} s | ${v.text} |`);
P();
P('## 7. Musik');
P();
P('Gefunden in `rnr_artwork/input`; Raster aus `promo/audio/beats.py` (`D:/RelicsnRockets/promo/audio/beats.json`). Die Lizenzen der Tracks (Dateinamen sehen nach Pixabay aus) bitte vor der Veröffentlichung selbst prüfen.');
P();
P('| Ära | Datei | Länge | BPM | erster Schlag | laute Teile (s) |');
P('|---|---|---|---|---|---|');
for (const [k, v] of Object.entries(beats)) P(`| ${k} | ${k} | ${v.duration} s | ${v.bpm} | ${v.offset} s | ${v.loud.slice(0, 4).map((l) => l.join('–')).join(', ')} |`);
P();
P('## 8. Technik in Kürze');
P();
P('- Werkzeuge: `relicsnrockets/web/promo/` (**nicht** Teil des App-Bundles). Rohframes, Ton und Videos liegen in `D:/RelicsnRockets/promo/` (außerhalb der Repos), die Frames dieser Fassung in `frames/v2/`; die Frames der ersten Fassung liegen unverändert daneben.');
P('- Lokaler Vite-Server mit `promo/promo.vite.config.js` leitet `/api` und `/ws` an **dev** weiter. Prod wird nie angesprochen (alle Skripte verweigern Prod-URLs).');
P('- Dev-Konto `promo_director` (Zugang in `D:/RelicsnRockets/promo/.credentials.json`, nicht im Repo). Die dev-Karte des Spielers uid 4 bleibt unberührt.');
P('- Tech Tree: das echte Panel des Spiels; der Forschungsstand wird nur im Browser der Aufnahme überschrieben (nichts wird zum Server geschickt).');
P('- Qualität: Aufnahme 1920×1080 mit Pixel-Ratio 2 (3840×2160), 4096er Schattenkarte, Bloom, Schärfentiefe, Himmelskuppel; alle Effekt-Flipbooks (Feuer, Rauch, Fahnen) immer an.');
P('- Ton: Musik-Segmente mit Gleichleistungs-Überblendung, Crescendo über `gain`-Kurven, Sprecher mit Ducking der Musik, Lautheit ≈ −14 LUFS.');
P();

P('## 9. Abweichungen vom Plan und offene Punkte');
P();
P('- **Kampf inszeniert statt Replay auf dev.** Geplant war ein echter KI-Angriff auf dev als Replay. Das ging nicht sauber: `saved-maps/activate` ist fest an das Empire von uid 4 gebunden, macht aus Gebäude-Kacheln einfache Strings (Gebäude gingen verloren), und aufgezeichnete Replays tragen weder Schuss-Katalog noch die Promo-Karte. Deshalb läuft der Kampf als deterministische Simulation durch die echten Kampf-Layer. Wer lieber einen echten Replay will: Replay-Modus des Spiels (`#replay=<key>`) mit `rulerCam` — das lässt sich als weiterer Shot ergänzen.');
P('- **Ruler-Mode:** S16 nutzt eine eigene Verfolgerkamera mit den Regeln des Spiels (hinter dem Ziel, Blick voraus, Glättung), weil die Kampf-Simulation keinen echten Ruler-Critter des Spielers kennt. Die Kamera folgt einem Mech Warrior.');
P('- **Lebensleiste** in S18 fällt sichtbar von 31 auf 7 von 48 (in Fassung 1 stand sie fest). Sie ist ein eigenes Overlay im Stil des alten Promos; die Burgleiste des Spiels hängt an einer „castle“-Kachel, die modulare Bases nicht haben.');
P('- **Gesundheitsbalken** der Critter sind in den meisten Shots ausgeblendet (sie zeichnen immer über der Szene); in S18-Variationen lassen sie sich über `look.bars(true)` im Setup einschalten.');
P('- **Tech Tree (S06):** echtes Panel; der Forschungsstand ist nur im Browser der Aufnahme gesetzt.');
P('- **Dev-Konto:** `promo_director` (uid 211, Empire „Promo Studio“) wurde auf dev angelegt; es kann dort gelöscht werden.');
P('- **Musik-Lizenzen** prüfen (Dateinamen sehen nach Pixabay aus).');
P('- **Finale Aufnahmen** (3840×2160, 60 fps) laufen erst nach Abnahme des Animatics. Drei Shots parallel (`xargs -P 3`) brauchen für 16:9 rund 40 Minuten.');
P();
writeFileSync(`${PROMO_ROOT}/DREHBUCH.md`, out.join('\n') + '\n');
console.log('wrote', `${PROMO_ROOT}/DREHBUCH.md`);
