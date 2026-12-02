# Anweisungen: Turm-Modelle mit Feuer und Rauch in die Webseite einbauen (three.js)

Für die KI, die die Webseite baut. Stand: Dezember 2026.

## 1. Dateien

- `output/mobile/towers/hi/<turm>.glb` (hohe Qualität) oder `.../lo/<turm>.glb` (leicht, für kleine oder weit entfernte
  Türme). Die Namen haben keinen Suffix.
- Einheiten Meter, Y oben, Ursprung in der Mitte am Boden, Grundfläche etwa 2,4 m (eine Kachel), Vorderseite nach +Z.
- JPEG-Texturen; ohne Draco-Kompression (mit `--draco` exportiert bräuchte der Loader den Decoder).

## 2. Wie das Feuer im Modell steckt

- Feuer und Rauch sind Flipbooks aus 20 Bildern, als Morph-Gewichte (`weights`) gespeichert. Jedes Feuer ist ein eigener
  Mesh mit eigener Animation, z. B. `<turm>_camp0_fire_flicker`, `<turm>_torch_fire3_flicker`, `<turm>_camp0_smoke_flicker`.
- Materialien: `flame_fx` (Feuer), `smoke_fx` (Rauch), `arc_fx` bzw. `*_spark` (Funken).
- Takt: Bildwechsel alle 2 Frames bei 24 fps = 12 Bilder pro Sekunde, Schleife 5,04 s (121 Keyframes).
- Die Gewichte stehen in der Datei als LINEAR, obwohl immer genau ein Bild aktiv ist. Ohne Korrektur überblendet der
  Player die Bilder; das wirkt schneller und unruhiger.
- Es gibt keine Lichter im Modell (die Lichter der Vorschaubilder sind nicht exportiert).

## 3. Pflicht-Setup nach dem Laden

```js
const FIRE = /flame_fx|arc_fx|_spark$/;
model.traverse(o => {
  if (!o.isMesh) return;
  const mats = [o.material].flat();
  if (mats.some(m => FIRE.test(m.name))) {            // Feuer/Funken: additiv leuchten
    o.castShadow = o.receiveShadow = false;
    for (const m of mats) { m.depthWrite = false; m.blending = THREE.AdditiveBlending; m.toneMapped = false;
      m.emissiveIntensity = Math.min(m.emissiveIntensity, 1.4); m.color.multiplyScalar(0.5); }
  } else if (mats.some(m => /smoke_fx/.test(m.name))) { // Rauch: normales Alpha, kein Schatten
    o.castShadow = o.receiveShadow = false; for (const m of mats) m.depthWrite = false;
  } else { o.castShadow = o.receiveShadow = true; }
  o.frustumCulled = false;                             // Morph-Meshes werden sonst falsch weggeschnitten
});
// Flipbook-Gewichte hart schalten statt überblenden (wichtig!)
for (const clip of gltf.animations) for (const tr of clip.tracks)
  if (tr.name.endsWith(".morphTargetInfluences") && tr.values.every(v => v === 0 || v === 1))
    tr.setInterpolation(THREE.InterpolateDiscrete);
```

## 4. Animationen abspielen

- Nur die Feuer-Clips (Name endet auf `_flicker`) in Endlosschleife, jeder mit eigenem Zufallsstart
  (`action.time = Math.random() * clip.duration`), damit die Flammen nicht im Gleichtakt laufen.
- Zu schnell? `action.timeScale = 0.5` für Feuer (6 Bilder/s) und `0.35` für Rauch. Das ändert nur die Wiedergabe.
- `<turm>_turret_rotate` nicht abspielen (volle 360°-Drehung in 5 s für Vorschauen). Stattdessen den Knoten
  `<turm>.Turret` selbst um seine Hochachse (im glTF Y) auf den Zielwinkel drehen.
- Waffen-Clips einmalig auslösen, wenn der Turm schießt (`LoopOnce`), z. B. `<turm>_shoot`, `_throw`, `_draw`.
  Banner-Clips (`*_wave`) laufen in Endlosschleife.
- Pro Instanz ein eigener `AnimationMixer` auf dem geklonten Modell (`SkeletonUtils.clone`, Materialien dürfen geteilt
  werden). Jeden Mixer nur einmal pro Frame mit `delta` updaten und nur, wenn der Turm sichtbar ist.

## 5. Performance

- Der Fire Tower hat ca. 27 Morph-Meshes (12 Fackeln, 6 Lagerfeuer, 6 Rauch, Bolzen, Topf). Für weit entfernte Türme `lo`
  laden und optional den Rauch ausblenden.
- Bei vielen Türmen die Feuer nur für Türme im Bild updaten.

## 6. Optionales Licht

Für Stimmung ein oder zwei `PointLight` (`#ff8a2a`) an Lagerfeuer oder Fackeln, ohne Schattenwurf. Sie stecken nicht in
der Datei.
