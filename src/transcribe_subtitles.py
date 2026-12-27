import json
import os
import re
import sys


def parse_dialogue_lines(dialogue_text: str):
    """
    Splits 'Bima: "..." | Ibu: "..."' into structured speaker + clean utterance items.
    """
    if not dialogue_text or "tanpa dialog" in dialogue_text.lower():
        return []

    parts = [p.strip() for p in dialogue_text.split("|") if p.strip()]
    items = []
    for p in parts:
        m = re.match(r'^([A-Za-zÀ-ÿ0-9_\s]{1,24}?):\s*"?(.*?)"?$', p)
        if m:
            speaker = m.group(1).strip()
            text = m.group(2).strip().strip('"').strip()
        else:
            speaker = ""
            text = p.strip().strip('"').strip()
        if text and not (text.startswith("(") and text.endswith(")")):
            items.append({"speaker": speaker, "text": text})
    return items


def clean_words(text: str):
    return [w for w in re.split(r"\s+", text.strip()) if w]


def split_utterance_into_kid_chunks(words_raw, max_words=8):
    """
    Splits an utterance's word list into readable chunks of <= max_words,
    preferring punctuation breaks (, . ! ? ;) near the middle.
    """
    n = len(words_raw)
    if n <= max_words:
        return [words_raw]

    chunks = []
    idx = 0
    while idx < n:
        rem = n - idx
        if rem <= max_words:
            chunks.append(words_raw[idx:])
            break

        # Target balanced chunk size
        ideal = min(max_words, max(4, round(rem / ((rem + max_words - 1) // max_words))))
        best_cut = idx + ideal
        lo = max(idx + 3, idx + ideal - 2)
        hi = min(idx + max_words, idx + ideal + 2)
        for cand in range(lo, hi + 1):
            if re.search(r"[,.;:!?]$", words_raw[cand - 1]):
                best_cut = cand
                break
        chunks.append(words_raw[idx:best_cut])
        idx = best_cut

    return [c for c in chunks if c]


def map_active_time_to_wall_time(active_offset: float, islands):
    """
    Maps an offset along concatenated active-voice islands back to clip wall-clock seconds.
    """
    rem = max(0.0, active_offset)
    for idx, isl in enumerate(islands):
        span = max(0.01, isl["end"] - isl["start"])
        if rem <= span or idx == len(islands) - 1:
            return min(isl["end"], isl["start"] + rem)
        rem -= span
    return islands[-1]["end"]


def build_speech_island_cues(items, duration_sec: float, speech_islands=None):
    """
    Aligns dialogue utterances and kid-friendly subtitle chunks tightly to active voice
    islands detected via FFmpeg silencedetect (or proportional window fallback).
    """
    if not items or duration_sec <= 0.6:
        return []

    valid_islands = []
    for isl in (speech_islands or []):
        s = max(0.08, float(isl.get("start", 0.0)))
        e = min(duration_sec - 0.08, float(isl.get("end", duration_sec)))
        if e - s >= 0.22:
            valid_islands.append({"start": s, "end": e})

    total_active = sum(isl["end"] - isl["start"] for isl in valid_islands)
    if not valid_islands or total_active < 0.9:
        s0 = min(0.25, duration_sec * 0.1)
        e0 = max(s0 + 0.5, duration_sec - 0.28)
        valid_islands = [{"start": s0, "end": e0}]
        total_active = e0 - s0

    cues = []

    # Direct 1-to-1 island mapping when utterance count matches detected voice islands (e.g. 2 speakers with a pause)
    if len(items) > 1 and len(items) == len(valid_islands):
        utterance_spans = [(it, [valid_islands[i]]) for i, it in enumerate(items)]
    else:
        utterance_spans = None

    if utterance_spans is not None:
        for it, sub_islands in utterance_spans:
            words_raw = clean_words(it["text"])
            if not words_raw:
                continue
            chunks = split_utterance_into_kid_chunks(words_raw, max_words=8)
            u_start = sub_islands[0]["start"]
            u_end = sub_islands[-1]["end"]
            u_span = max(0.6, u_end - u_start)
            total_chars = sum(max(1, sum(len(w) for w in c)) for c in chunks)
            cur = u_start
            for ci, c_words in enumerate(chunks):
                c_chars = max(1, sum(len(w) for w in c_words))
                c_dur = u_span * (c_chars / total_chars)
                cs = cur
                ce = cur + c_dur - (0.06 if ci < len(chunks) - 1 else 0.0)
                w_step = max(0.05, (ce - cs) / len(c_words))
                word_objs = [
                    {
                        "word": w,
                        "start": round(cs + wi * w_step, 3),
                        "end": round(cs + (wi + 1) * w_step, 3),
                    }
                    for wi, w in enumerate(c_words)
                ]
                cues.append(
                    {
                        "speaker": it["speaker"],
                        "text": " ".join(c_words),
                        "start": round(cs, 3),
                        "end": round(max(cs + 0.75, ce), 3),
                        "words": word_objs,
                    }
                )
                cur += c_dur
    else:
        # Flatten all chunks across items and map along active speech time
        flat_chunks = []
        for it in items:
            words_raw = clean_words(it["text"])
            if not words_raw:
                continue
            for c_words in split_utterance_into_kid_chunks(words_raw, max_words=8):
                weight = max(2, sum(len(w) for w in c_words) + len(c_words))
                flat_chunks.append({"speaker": it["speaker"], "words": c_words, "weight": weight})

        total_weight = sum(fc["weight"] for fc in flat_chunks) or 1
        active_cursor = 0.0
        for idx, fc in enumerate(flat_chunks):
            active_span = total_active * (fc["weight"] / total_weight)
            cs = map_active_time_to_wall_time(active_cursor + 0.01, valid_islands)
            ce = map_active_time_to_wall_time(
                max(active_cursor + 0.15, active_cursor + active_span - (0.04 if idx < len(flat_chunks) - 1 else 0.0)),
                valid_islands,
            )
            if ce < cs + 0.75:
                ce = min(duration_sec - 0.06, cs + 0.75)
            c_words = fc["words"]
            w_step = max(0.05, (ce - cs) / len(c_words))
            word_objs = [
                {
                    "word": w,
                    "start": round(cs + wi * w_step, 3),
                    "end": round(cs + (wi + 1) * w_step, 3),
                }
                for wi, w in enumerate(c_words)
            ]
            cues.append(
                {
                    "speaker": fc["speaker"],
                    "text": " ".join(c_words),
                    "start": round(cs, 3),
                    "end": round(ce, 3),
                    "words": word_objs,
                }
            )
            active_cursor += active_span

    # Strictly enforce monotonic non-overlapping cues within clip bounds
    for i in range(len(cues)):
        cues[i]["start"] = round(max(0.06, min(duration_sec - 0.45, cues[i]["start"])), 3)
        cues[i]["end"] = round(max(cues[i]["start"] + 0.55, min(duration_sec - 0.06, cues[i]["end"])), 3)
        if i > 0 and cues[i]["start"] < cues[i - 1]["end"] + 0.04:
            mid = round(max(cues[i - 1]["start"] + 0.45, cues[i]["start"] - 0.04), 3)
            cues[i - 1]["end"] = mid
            if cues[i]["start"] < mid + 0.03:
                cues[i]["start"] = round(min(duration_sec - 0.4, mid + 0.03), 3)
                cues[i]["end"] = round(max(cues[i]["start"] + 0.5, cues[i]["end"]), 3)

    return cues


def align_whisper_with_script(whisper_segments, items, duration_sec: float, speech_islands=None):
    if not items:
        return []

    speech_words = []
    for seg in whisper_segments:
        for w in getattr(seg, "words", None) or []:
            speech_words.append((float(w.start), float(w.end), str(w.word).strip()))

    if not speech_words and whisper_segments:
        islands = [
            {"start": max(0.08, float(s.start)), "end": min(duration_sec - 0.08, float(s.end))}
            for s in whisper_segments
            if float(s.end) - float(s.start) >= 0.2
        ]
        return build_speech_island_cues(items, duration_sec, islands or speech_islands)

    if len(speech_words) < 2:
        return build_speech_island_cues(items, duration_sec, speech_islands)

    all_script_tokens = []
    for it in items:
        for w in clean_words(it["text"]):
            all_script_tokens.append((it["speaker"], w))

    n_script = len(all_script_tokens)
    n_whisper = len(speech_words)
    timed_tokens = []
    for i, (spk, word) in enumerate(all_script_tokens):
        pos = (i / max(1, n_script - 1)) * (n_whisper - 1) if n_script > 1 else 0
        lo = int(pos)
        hi = min(n_whisper - 1, lo + 1)
        frac = pos - lo
        ws = speech_words[lo][0] * (1 - frac) + speech_words[hi][0] * frac
        we = speech_words[lo][1] * (1 - frac) + speech_words[hi][1] * frac
        timed_tokens.append(
            {"speaker": spk, "word": word, "start": round(ws, 3), "end": round(max(ws + 0.12, we), 3)}
        )

    cues = []
    buf = []
    for tok in timed_tokens:
        speaker_changed = buf and buf[0]["speaker"] != tok["speaker"]
        sentence_end = buf and re.search(r"[.!?]$", buf[-1]["word"]) and len(buf) >= 4
        if speaker_changed or sentence_end or len(buf) >= 8:
            cues.append(
                {
                    "speaker": buf[0]["speaker"],
                    "text": " ".join(t["word"] for t in buf),
                    "start": buf[0]["start"],
                    "end": max(buf[-1]["end"], buf[0]["start"] + 0.65),
                    "words": buf,
                }
            )
            buf = []
        buf.append(tok)

    if buf:
        cues.append(
            {
                "speaker": buf[0]["speaker"],
                "text": " ".join(t["word"] for t in buf),
                "start": buf[0]["start"],
                "end": min(duration_sec - 0.06, max(buf[-1]["end"], buf[0]["start"] + 0.65)),
                "words": buf,
            }
        )

    for i in range(1, len(cues)):
        if cues[i]["start"] < cues[i - 1]["end"] + 0.04:
            cues[i - 1]["end"] = round(max(cues[i - 1]["start"] + 0.35, cues[i]["start"] - 0.04), 3)

    return cues


def main():
    if len(sys.argv) < 3:
        print("Usage: python transcribe_subtitles.py <manifest.json> <output_subtitles.json>", file=sys.stderr)
        sys.exit(1)

    manifest_path = sys.argv[1]
    out_path = sys.argv[2]

    with open(manifest_path, "r", encoding="utf-8") as f:
        clips = json.load(f)

    model = None
    try:
        from faster_whisper import WhisperModel

        model = WhisperModel("base", device="cpu", compute_type="int8")
        print("[Subtitle] faster-whisper (base/int8) aktif untuk sinkronisasi suara.", flush=True)
    except Exception:
        print("[Subtitle] Sinkronisasi presisi aktif memakai deteksi gelombang suara FFmpeg + naskah.", flush=True)

    result = {}
    synced_count = 0
    for clip in clips:
        cid = clip["id"]
        audio_path = clip.get("audioPath")
        dur = float(clip.get("trimmedDurationSec") or clip.get("durationSec") or 0)
        speech_islands = clip.get("speechIslands") or []
        items = parse_dialogue_lines(clip.get("dialogue", ""))

        if not items:
            result[cid] = []
            continue

        if model and audio_path and os.path.exists(audio_path):
            try:
                initial_prompt = " ".join(it["text"] for it in items)
                segs, _ = model.transcribe(
                    audio_path,
                    language="id",
                    word_timestamps=True,
                    vad_filter=True,
                    initial_prompt=initial_prompt[:220],
                )
                result[cid] = align_whisper_with_script(list(segs), items, dur, speech_islands)
                synced_count += len(result[cid])
                continue
            except Exception:
                pass

        result[cid] = build_speech_island_cues(items, dur, speech_islands)
        synced_count += len(result[cid])

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    print(f"[Subtitle] Selesai menyusun {synced_count} baris subtitle Bahasa Indonesia di {len(clips)} klip.", flush=True)


if __name__ == "__main__":
    main()
