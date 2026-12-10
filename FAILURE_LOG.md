# Failure log

What the models got wrong (or could get wrong) and how the interface handles each case. Add a row to "Observed" every time a real failure shows up in testing.

## Designed-for failures

| Failure | Where | How the UI handles it |
|---|---|---|
| No key / rejected key (401) | any call | First visit with no key opens Settings automatically; a rejected or missing key later shows the error with an **Open settings** button |
| Out of credit (402) / rate limited (429) | any call | Plain message; retry button |
| Slow answer | all calls | Staged progress text; 30 s timeout (60 s for synthesis) then Retry |
| Unparseable or schema-breaking JSON | all calls | One automatic stricter retry; then "Couldn't read the AI's answer" with the raw text and Retry |
| One photo fails analysis | stage 1 | Per-photo Failed badge with Retry / Exclude; summary needs ≥2 successes |
| Theme cites a photo that wasn't sent | synthesis | Id dropped; "adjusted or discarded" note |
| Marker outside the image / unknown theme | annotation | Clamped or dropped; "adjusted or discarded" note |
| Vague anchors (sky, pavement) boxed as full-width bands | annotation | Each pin is moved to a seeded random spot along the x-axis inside its anchor box (y unchanged), keeping the first spot that doesn't overlap other pins; positions are stable across reloads |
| Generic or wrong themes | synthesis | Labeled AI-generated; user unchecks themes; one regeneration |
| Wrong settings guess | analysis | Every value tagged "AI estimate" vs "From photo data"; EXIF always wins |
| Profile too big for a QR code | Saved | Copy link + Download .json instead |

## Observed

| Date | Call / model | Input | What went wrong | How the UI handled it |
|---|---|---|---|---|
| 2026-11-29 | annotate / google/gemini-2.5-flash | Real inspo photos on a phone (reproduced with a synthetic test image) | For whole-photo themes the model boxed most of the frame, so every marker landed on the vertical midline | Each theme now names a per-photo anchor and is drawn as a highlighted area with its number at the area's corner, so wide or vague anchors no longer collapse onto a midline pin. (A 'Whole photo' label was tried first and reverted as inconsistent.) Highlighted areas were tried and rejected by the user as visually poor; pins now use seeded horizontal jitter within each anchor's box. |
| 2026-12-01 | all calls / google/gemini-2.5-flash | Any photo | OpenRouter retired the model: every call returned 404 "no provider serves this model anymore", so every photo failed and analysis stopped at "Not enough photos analyzed" | Default switched to google/gemini-3.1-flash-lite; a saved retired model falls back to the default (DECISIONS #70) |
| 2026-12-01 | coach / google/gemini-3.1-flash-lite (also gemini-3-flash-preview) | The style's own reference photos, coached as live shots | Always suggested a move (12/12, mostly "lower") even while marking every theme as showing, so a learner would keep retaking | Prompt rewritten so checks come first and hold is the default when the shot fits (0/6 moves on references after); a hold no longer overrides clearly missing themes (DECISIONS #71–72) |
| 2026-12-09 | crop check (MediaPipe Pose, on the phone) | Shoulders-up shots and a tight headshot | Joints the model could not see were guessed far below the frame and treated as real: "a hand is cut off", "cut in half", and on a headshot "feet cut at the right edge" | Unseen off-frame joints count only beside an edge, hands and feet only with the forearm or shin in the photo, "half" only from shoulders or hips beside the side edge (DECISIONS #105) |
