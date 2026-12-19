/** Paths of external tools (ffmpeg from winget, Blender for audio analysis). Override with env vars. */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

function findFfmpeg() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  const pkgs = join(process.env.LOCALAPPDATA || '', 'Microsoft/WinGet/Packages');
  if (existsSync(pkgs)) {
    for (const d of readdirSync(pkgs)) {
      if (!d.startsWith('Gyan.FFmpeg')) continue;
      for (const sub of readdirSync(join(pkgs, d))) {
        const p = join(pkgs, d, sub, 'bin', 'ffmpeg.exe');
        if (existsSync(p)) return p;
      }
    }
  }
  return 'ffmpeg';
}

export const FFMPEG = findFfmpeg();
export const FFPROBE = FFMPEG.replace(/ffmpeg(\.exe)?$/, (m) => m.replace('ffmpeg', 'ffprobe'));
export const BLENDER = process.env.BLENDER || 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe';
