---
name: spielbot-render
description: Phase 7 of a spielbot video. Use to render the final MP4, follow its progress, verify it and deliver it.
---

# Render

1. Estimate first: rendering takes about 1.5 times the video length on a recent laptop. Above 5 minutes of render,
   confirm with the user.
2. `bin/spielbot render <project> <name>` (run it in the background for long videos and poll
   `bin/spielbot progress <project>` every few minutes). It normalizes the mix to -16 LUFS, prints the streams and
   the integrated loudness, and writes `<name>.srt`, `<name>.vtt` and `<name>.chapters.txt` beside the MP4.
   With `"engine": "fframes"` the same command renders `video/` to `build/out/<name>.mp4`, each voice already at
   -16 LUFS; it writes no subtitle or chapter files.
3. **Verify:** h264 1920x1080 at 30/1, an aac stream, duration within 0.1 s of the composition's total, loudness
   within 1 LU of -16 LUFS.
   A `warn  pace` line names a passage of 20 s or more where the picture barely changes. Look at its frames: when the
   viewer already understood the shot, offer the user to split the scene, clear the frame for the next idea or cut the
   phrase (`spielbot-update`). A held screen the voice is explaining is fine. The fframes engine does not run it: use
   `bin/spielbot pace <project> <name>`.
4. **Deliver** the MP4 and its subtitle files to the brief's destination; `<name>.chapters.txt` is the chapter list
   for the description of a video platform. For a remote machine: `rsync -av --progress <file> <host>:<dir>/`, then
   compare `sha256sum` on both sides.
5. Write `<project>/STATE.md`: what was delivered (path, duration, size, checksum), the voice and music used, and
   how to regenerate it.

**Gate:** the file is delivered and verified. A later change to this video starts at `spielbot-update`.
