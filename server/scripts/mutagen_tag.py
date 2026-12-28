#!/usr/bin/env python3
"""
Fast audio metadata tagger using Python mutagen.
Reads a JSON payload from stdin and writes tags to the target audio file.
Outputs a single JSON line to stdout: {"status": "updated"} or {"status": "unchanged"}.
"""

import base64
import json
import os
import re
import struct
import sys

from mutagen.asf import ASF, ASFByteArrayAttribute, ASFUnicodeAttribute
from mutagen.flac import FLAC, Picture
from mutagen.id3 import (
    APIC,
    COMM,
    ID3,
    ID3NoHeaderError,
    MVIN,
    MVNM,
    TALB,
    TCOM,
    TCON,
    TDRC,
    TDRL,
    TIT1,
    TIT2,
    TIT3,
    TPE1,
    TPE2,
    TPUB,
    TXXX,
)
from mutagen.mp4 import MP4, MP4Cover, MP4FreeForm
from mutagen.oggopus import OggOpus
from mutagen.oggvorbis import OggVorbis


def detect_image_mime(data: bytes) -> str:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    return "image/jpeg"


def read_cover(cover_path: str | None) -> tuple[bytes, str] | None:
    if not cover_path or not os.path.isfile(cover_path):
        return None
    with open(cover_path, "rb") as f:
        data = f.read()
    if not data:
        return None
    return data, detect_image_mime(data)


def set_mp4_tag(tags, key: str, value) -> bool:
    if tags.get(key) == value:
        return False
    tags[key] = value
    return True


def del_mp4_tag(tags, key: str) -> bool:
    if key in tags:
        del tags[key]
        return True
    return False


def tag_mp4(payload: dict) -> bool:
    audio = MP4(payload["filePath"])
    if audio.tags is None:
        audio.add_tags()
    tags = audio.tags
    changed = False

    changed |= set_mp4_tag(tags, "\xa9nam", [payload["title"]])
    changed |= set_mp4_tag(tags, "\xa9alb", [payload["album"]])

    if payload.get("subtitle"):
        changed |= set_mp4_tag(
            tags,
            "----:com.apple.iTunes:SUBTITLE",
            [MP4FreeForm(payload["subtitle"].encode("utf-8"))],
        )
    else:
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:SUBTITLE")
    if payload.get("artist"):
        changed |= set_mp4_tag(tags, "\xa9ART", [payload["artist"]])
    else:
        changed |= del_mp4_tag(tags, "\xa9ART")
    if payload.get("albumArtist"):
        changed |= set_mp4_tag(tags, "aART", [payload["albumArtist"]])
    else:
        changed |= del_mp4_tag(tags, "aART")
    if payload.get("narrator"):
        changed |= set_mp4_tag(tags, "\xa9nrt", [payload["narrator"]])
    else:
        changed |= del_mp4_tag(tags, "\xa9nrt")
    if payload.get("composer"):
        changed |= set_mp4_tag(tags, "\xa9wrt", [payload["composer"]])
    else:
        changed |= del_mp4_tag(tags, "\xa9wrt")
    if payload.get("publisher"):
        changed |= set_mp4_tag(tags, "\xa9pub", [payload["publisher"]])
        changed |= set_mp4_tag(
            tags,
            "----:com.apple.iTunes:PUBLISHER",
            [MP4FreeForm(payload["publisher"].encode("utf-8"))],
        )
    else:
        changed |= del_mp4_tag(tags, "\xa9pub")
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:PUBLISHER")
    if payload.get("date"):
        changed |= set_mp4_tag(tags, "\xa9day", [payload["date"]])
    else:
        changed |= del_mp4_tag(tags, "\xa9day")

    genres = payload.get("genres") or []
    if genres:
        changed |= set_mp4_tag(tags, "\xa9gen", ["; ".join(genres)])
    else:
        changed |= del_mp4_tag(tags, "\xa9gen")

    if payload.get("description"):
        changed |= set_mp4_tag(tags, "desc", [payload["description"]])
        changed |= set_mp4_tag(tags, "ldes", [payload["description"]])
        changed |= set_mp4_tag(tags, "\xa9cmt", [payload["description"]])
    else:
        changed |= del_mp4_tag(tags, "desc")
        changed |= del_mp4_tag(tags, "ldes")
        changed |= del_mp4_tag(tags, "\xa9cmt")

    series_list = payload.get("seriesList") or []
    if series_list:
        primary = series_list[0]
        labels = [
            f"{s['name']} #{s['sequence']}" if s.get("sequence") else s["name"]
            for s in series_list
        ]
        changed |= set_mp4_tag(tags, "\xa9grp", ["; ".join(labels)])
        changed |= set_mp4_tag(tags, "\xa9mvn", [primary["name"]])
        changed |= set_mp4_tag(
            tags,
            "----:com.apple.iTunes:SERIES",
            [MP4FreeForm(primary["name"].encode("utf-8"))],
        )
        seq = primary.get("sequence")
        if seq:
            changed |= set_mp4_tag(
                tags,
                "----:com.apple.iTunes:SERIES-PART",
                [MP4FreeForm(str(seq).encode("utf-8"))],
            )
            if re.match(r"^\d+$", str(seq)):
                changed |= set_mp4_tag(tags, "\xa9mvi", [int(seq)])
            else:
                changed |= del_mp4_tag(tags, "\xa9mvi")
        else:
            changed |= del_mp4_tag(tags, "\xa9mvi")
            changed |= del_mp4_tag(tags, "----:com.apple.iTunes:SERIES-PART")
            changed |= del_mp4_tag(tags, "----:com.apple.iTunes:PART")
    else:
        changed |= del_mp4_tag(tags, "\xa9grp")
        changed |= del_mp4_tag(tags, "\xa9mvn")
        changed |= del_mp4_tag(tags, "\xa9mvi")
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:SERIES")
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:SERIES-PART")
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:PART")

    book_tags = payload.get("tags") or []
    if book_tags:
        changed |= set_mp4_tag(
            tags,
            "----:com.apple.iTunes:TAGS",
            [MP4FreeForm("; ".join(book_tags).encode("utf-8"))],
        )
    else:
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:TAGS")
    if payload.get("language"):
        changed |= set_mp4_tag(
            tags,
            "----:com.apple.iTunes:LANGUAGE",
            [MP4FreeForm(payload["language"].encode("utf-8"))],
        )
    else:
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:LANGUAGE")
    if payload.get("asin"):
        changed |= set_mp4_tag(
            tags,
            "----:com.apple.iTunes:ASIN",
            [MP4FreeForm(payload["asin"].encode("utf-8"))],
        )
    else:
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:ASIN")
    if payload.get("isbn"):
        changed |= set_mp4_tag(
            tags,
            "----:com.apple.iTunes:ISBN",
            [MP4FreeForm(payload["isbn"].encode("utf-8"))],
        )
    else:
        changed |= del_mp4_tag(tags, "----:com.apple.iTunes:ISBN")

    changed |= set_mp4_tag(
        tags,
        "----:com.apple.iTunes:EXPLICIT",
        [MP4FreeForm(("true" if payload.get("explicit") else "false").encode("utf-8"))],
    )
    changed |= set_mp4_tag(
        tags,
        "----:com.apple.iTunes:ABRIDGED",
        [MP4FreeForm(("true" if payload.get("abridged") else "false").encode("utf-8"))],
    )

    cover = read_cover(payload.get("coverPath"))
    if cover is not None:
        cover_bytes, mime = cover
        if mime not in ("image/png", "image/jpeg"):
            # MP4 covr atoms only support JPEG/PNG; transcode WebP or other formats to JPEG
            import subprocess
            proc = subprocess.run(
                [
                    "ffmpeg",
                    "-nostdin",
                    "-v",
                    "error",
                    "-i",
                    "pipe:0",
                    "-frames:v",
                    "1",
                    "-f",
                    "image2pipe",
                    "-vcodec",
                    "mjpeg",
                    "-q:v",
                    "2",
                    "pipe:1",
                ],
                input=cover_bytes,
                capture_output=True,
                timeout=30,
            )
            if proc.returncode == 0 and proc.stdout:
                cover_bytes = proc.stdout
                mime = "image/jpeg"
            else:
                cover_bytes = None
        if cover_bytes:
            fmt = MP4Cover.FORMAT_PNG if mime == "image/png" else MP4Cover.FORMAT_JPEG
            new_covr = [MP4Cover(cover_bytes, imageformat=fmt)]
            existing_covr = tags.get("covr")
            if (
                not existing_covr
                or len(existing_covr) != 1
                or bytes(existing_covr[0]) != cover_bytes
                or getattr(existing_covr[0], "imageformat", None) != fmt
            ):
                tags["covr"] = new_covr
                changed = True

    if changed:
        audio.save()
    if payload.get("faststart"):
        relocated = relocate_mp4_moov_to_front(payload["filePath"])
        changed = changed or relocated
    return changed


MP4_CONTAINER_ATOMS = {b"moov", b"trak", b"mdia", b"minf", b"stbl", b"dinf", b"edts"}
FASTSTART_COPY_CHUNK = 8 * 1024 * 1024


def _patch_moov_chunk_offsets(moov_buf: bytearray, delta: int, start: int, end: int) -> bool:
    pos = start
    while pos + 8 <= end:
        size, atom_type = struct.unpack_from(">I4s", moov_buf, pos)
        header_len = 8
        if size == 1:
            if pos + 16 > end:
                return False
            size = struct.unpack_from(">Q", moov_buf, pos + 8)[0]
            header_len = 16
        elif size == 0:
            size = end - pos
        if size < header_len or pos + size > end:
            return False

        body_start = pos + header_len
        body_end = pos + size

        if atom_type in MP4_CONTAINER_ATOMS:
            if not _patch_moov_chunk_offsets(moov_buf, delta, body_start, body_end):
                return False
        elif atom_type == b"stco":
            if body_start + 8 > body_end:
                return False
            count = struct.unpack_from(">I", moov_buf, body_start + 4)[0]
            if body_start + 8 + count * 4 > body_end:
                return False
            offset_pos = body_start + 8
            for _ in range(count):
                val = struct.unpack_from(">I", moov_buf, offset_pos)[0]
                new_val = val + delta
                if new_val > 0xFFFFFFFF:
                    return False
                struct.pack_into(">I", moov_buf, offset_pos, new_val)
                offset_pos += 4
        elif atom_type == b"co64":
            if body_start + 8 > body_end:
                return False
            count = struct.unpack_from(">I", moov_buf, body_start + 4)[0]
            if body_start + 8 + count * 8 > body_end:
                return False
            offset_pos = body_start + 8
            for _ in range(count):
                val = struct.unpack_from(">Q", moov_buf, offset_pos)[0]
                struct.pack_into(">Q", moov_buf, offset_pos, val + delta)
                offset_pos += 8

        pos = body_end
    return True


def relocate_mp4_moov_to_front(file_path: str) -> bool:
    """Move top-level `moov` atom before `mdat` in a single buffered streaming pass."""
    file_size = os.path.getsize(file_path)
    atoms: list[tuple[bytes, int, int]] = []
    with open(file_path, "rb") as src:
        pos = 0
        while pos + 8 <= file_size:
            src.seek(pos)
            header = src.read(8)
            if len(header) < 8:
                break
            size, atom_type = struct.unpack(">I4s", header)
            header_len = 8
            if size == 1:
                ext_hdr = src.read(8)
                if len(ext_hdr) < 8:
                    return False
                size = struct.unpack(">Q", ext_hdr)[0]
                header_len = 16
            elif size == 0:
                size = file_size - pos
            if size < header_len or pos + size > file_size:
                return False
            atoms.append((atom_type, pos, size))
            pos += size

    moov_idx = next((i for i, a in enumerate(atoms) if a[0] == b"moov"), None)
    mdat_idx = next((i for i, a in enumerate(atoms) if a[0] == b"mdat"), None)
    if moov_idx is None or mdat_idx is None or moov_idx < mdat_idx:
        return False

    _, moov_pos, moov_size = atoms[moov_idx]
    with open(file_path, "rb") as src:
        src.seek(moov_pos)
        moov_buf = bytearray(src.read(moov_size))
    if len(moov_buf) != moov_size:
        return False

    # Patch chunk offsets inside moov; header is 8 bytes (or 16 for largesize)
    moov_header_len = 16 if struct.unpack_from(">I", moov_buf, 0)[0] == 1 else 8
    if not _patch_moov_chunk_offsets(moov_buf, moov_size, moov_header_len, moov_size):
        return False

    tmp_path = f"{file_path}.faststart.tmp"
    try:
        with open(file_path, "rb") as src, open(tmp_path, "wb") as dst:
            def copy_range(start_offset: int, length: int) -> None:
                src.seek(start_offset)
                remaining = length
                while remaining > 0:
                    chunk = src.read(min(FASTSTART_COPY_CHUNK, remaining))
                    if not chunk:
                        break
                    dst.write(chunk)
                    remaining -= len(chunk)

            # 1. All atoms before mdat (ftyp, etc.)
            for i in range(mdat_idx):
                _, a_pos, a_size = atoms[i]
                copy_range(a_pos, a_size)
            # 2. Patched moov atom
            dst.write(moov_buf)
            # 3. Remaining atoms from mdat onward, skipping original moov
            for i in range(mdat_idx, len(atoms)):
                if i == moov_idx:
                    continue
                _, a_pos, a_size = atoms[i]
                copy_range(a_pos, a_size)
        os.replace(tmp_path, file_path)
        return True
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except OSError:
            pass
        raise


def set_id3_text(tags: ID3, frame_id: str, frame_cls, values: list[str]) -> bool:
    existing = tags.get(frame_id)
    if existing is not None and list(getattr(existing, "text", [])) == values:
        return False
    tags.delall(frame_id)
    tags.add(frame_cls(encoding=3, text=values))
    return True


def find_id3_txxx_keys_ci(tags: ID3, desc: str) -> list[str]:
    target = desc.lower()
    return [
        k
        for k, frame in tags.items()
        if k.startswith("TXXX:") and getattr(frame, "desc", "").lower() == target
    ]


def set_id3_txxx(tags: ID3, desc: str, values: list[str]) -> bool:
    key = f"TXXX:{desc}"
    matching_keys = find_id3_txxx_keys_ci(tags, desc)
    if matching_keys == [key]:
        existing = tags.get(key)
        if existing is not None and list(getattr(existing, "text", [])) == values:
            return False
    for k in matching_keys:
        tags.delall(k)
    tags.delall(key)
    tags.add(TXXX(encoding=3, desc=desc, text=values))
    return True


def del_id3_txxx_ci(tags: ID3, desc: str) -> bool:
    matching_keys = find_id3_txxx_keys_ci(tags, desc)
    if not matching_keys:
        return False
    for k in matching_keys:
        tags.delall(k)
    return True


def del_id3_frame(tags: ID3, key: str) -> bool:
    if tags.getall(key):
        tags.delall(key)
        return True
    return False


def tag_mp3(payload: dict) -> bool:
    file_path = payload["filePath"]
    try:
        tags = ID3(file_path)
    except ID3NoHeaderError:
        tags = ID3()
    changed = False

    changed |= set_id3_text(tags, "TIT2", TIT2, [payload["title"]])
    changed |= set_id3_text(tags, "TALB", TALB, [payload["album"]])

    if payload.get("subtitle"):
        changed |= set_id3_text(tags, "TIT3", TIT3, [payload["subtitle"]])
    else:
        changed |= del_id3_frame(tags, "TIT3")
    if payload.get("artist"):
        changed |= set_id3_text(tags, "TPE1", TPE1, [payload["artist"]])
    else:
        changed |= del_id3_frame(tags, "TPE1")
    if payload.get("albumArtist"):
        changed |= set_id3_text(tags, "TPE2", TPE2, [payload["albumArtist"]])
    else:
        changed |= del_id3_frame(tags, "TPE2")
    if payload.get("narrator"):
        changed |= set_id3_txxx(tags, "NARRATOR", [payload["narrator"]])
    else:
        changed |= del_id3_txxx_ci(tags, "narrator")
    if payload.get("composer"):
        changed |= set_id3_text(tags, "TCOM", TCOM, [payload["composer"]])
    else:
        changed |= del_id3_frame(tags, "TCOM")
    if payload.get("publisher"):
        changed |= set_id3_text(tags, "TPUB", TPUB, [payload["publisher"]])
    else:
        changed |= del_id3_frame(tags, "TPUB")
    if payload.get("date"):
        # TDRC/TDRL store ID3TimeStamp objects; compare via str()
        date_str = payload["date"]
        for fid, cls in (("TDRC", TDRC), ("TDRL", TDRL)):
            existing = tags.get(fid)
            existing_strs = [str(v) for v in getattr(existing, "text", [])] if existing else []
            if existing_strs != [date_str]:
                tags.delall(fid)
                tags.add(cls(encoding=3, text=[date_str]))
                changed = True
    else:
        changed |= del_id3_frame(tags, "TDRC")
        changed |= del_id3_frame(tags, "TDRL")

    genres = payload.get("genres") or []
    if genres:
        changed |= set_id3_text(tags, "TCON", TCON, list(genres))
    else:
        changed |= del_id3_frame(tags, "TCON")

    if payload.get("description"):
        desc = payload["description"]
        existing_comms = tags.getall("COMM")
        existing_comm = tags.get("COMM::eng")
        if (
            len(existing_comms) != 1
            or existing_comm is None
            or list(existing_comm.text) != [desc]
        ):
            tags.delall("COMM")
            tags.add(COMM(encoding=3, lang="eng", desc="", text=[desc]))
            changed = True
        changed |= set_id3_txxx(tags, "DESCRIPTION", [desc])
        changed |= del_id3_txxx_ci(tags, "synopsis")
        changed |= del_id3_txxx_ci(tags, "comment")
    else:
        changed |= del_id3_frame(tags, "COMM")
        changed |= del_id3_txxx_ci(tags, "description")
        changed |= del_id3_txxx_ci(tags, "synopsis")
        changed |= del_id3_txxx_ci(tags, "comment")

    series_list = payload.get("seriesList") or []
    if series_list:
        primary = series_list[0]
        labels = [
            f"{s['name']} #{s['sequence']}" if s.get("sequence") else s["name"]
            for s in series_list
        ]
        changed |= set_id3_text(tags, "TIT1", TIT1, labels)
        changed |= set_id3_text(tags, "MVNM", MVNM, [primary["name"]])
        changed |= set_id3_txxx(tags, "SERIES", [primary["name"]])
        seq = primary.get("sequence")
        if seq:
            changed |= set_id3_txxx(tags, "SERIES-PART", [str(seq)])
            if re.match(r"^\d+$", str(seq)):
                changed |= set_id3_text(tags, "MVIN", MVIN, [str(seq)])
            else:
                changed |= del_id3_frame(tags, "MVIN")
        else:
            changed |= del_id3_frame(tags, "MVIN")
            changed |= del_id3_txxx_ci(tags, "SERIES-PART")
            changed |= del_id3_txxx_ci(tags, "PART")
    else:
        changed |= del_id3_frame(tags, "TIT1")
        changed |= del_id3_frame(tags, "MVNM")
        changed |= del_id3_frame(tags, "MVIN")
        changed |= del_id3_txxx_ci(tags, "SERIES")
        changed |= del_id3_txxx_ci(tags, "SERIES-PART")
        changed |= del_id3_txxx_ci(tags, "PART")

    book_tags = payload.get("tags") or []
    if book_tags:
        changed |= set_id3_txxx(tags, "TAGS", list(book_tags))
    else:
        changed |= del_id3_txxx_ci(tags, "tags")
    if payload.get("language"):
        changed |= set_id3_txxx(tags, "LANGUAGE", [payload["language"]])
    else:
        changed |= del_id3_txxx_ci(tags, "language")
    if payload.get("asin"):
        changed |= set_id3_txxx(tags, "ASIN", [payload["asin"]])
    else:
        changed |= del_id3_txxx_ci(tags, "asin")
    if payload.get("isbn"):
        changed |= set_id3_txxx(tags, "ISBN", [payload["isbn"]])
    else:
        changed |= del_id3_txxx_ci(tags, "isbn")

    changed |= set_id3_txxx(tags, "EXPLICIT", ["true" if payload.get("explicit") else "false"])
    changed |= set_id3_txxx(tags, "ABRIDGED", ["true" if payload.get("abridged") else "false"])

    cover = read_cover(payload.get("coverPath"))
    if cover is not None:
        cover_bytes, mime = cover
        existing_apics = tags.getall("APIC")
        if (
            len(existing_apics) != 1
            or existing_apics[0].data != cover_bytes
            or existing_apics[0].mime != mime
        ):
            tags.delall("APIC")
            tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=cover_bytes))
            changed = True

    if changed:
        tags.save(file_path, v2_version=4)
    return changed


def set_vorbis(audio, key: str, values: list[str]) -> bool:
    if list(audio.get(key, [])) == values:
        return False
    audio[key] = values
    return True


def del_vorbis(audio, key: str) -> bool:
    if key in audio:
        del audio[key]
        return True
    return False


def tag_vorbis(payload: dict, ext: str) -> bool:
    file_path = payload["filePath"]
    if ext == ".flac":
        audio = FLAC(file_path)
    elif ext == ".opus":
        audio = OggOpus(file_path)
    else:
        audio = OggVorbis(file_path)

    changed = False
    changed |= set_vorbis(audio, "TITLE", [payload["title"]])
    changed |= set_vorbis(audio, "ALBUM", [payload["album"]])

    if payload.get("subtitle"):
        changed |= set_vorbis(audio, "SUBTITLE", [payload["subtitle"]])
    else:
        changed |= del_vorbis(audio, "SUBTITLE")
    if payload.get("artist"):
        changed |= set_vorbis(audio, "ARTIST", [payload["artist"]])
    else:
        changed |= del_vorbis(audio, "ARTIST")
    if payload.get("albumArtist"):
        changed |= set_vorbis(audio, "ALBUMARTIST", [payload["albumArtist"]])
    else:
        changed |= del_vorbis(audio, "ALBUMARTIST")
    if payload.get("narrator"):
        changed |= set_vorbis(audio, "NARRATOR", [payload["narrator"]])
    else:
        changed |= del_vorbis(audio, "NARRATOR")
    if payload.get("composer"):
        changed |= set_vorbis(audio, "COMPOSER", [payload["composer"]])
    else:
        changed |= del_vorbis(audio, "COMPOSER")
    if payload.get("publisher"):
        changed |= set_vorbis(audio, "PUBLISHER", [payload["publisher"]])
    else:
        changed |= del_vorbis(audio, "PUBLISHER")
    if payload.get("date"):
        changed |= set_vorbis(audio, "DATE", [payload["date"]])
    else:
        changed |= del_vorbis(audio, "DATE")

    genres = payload.get("genres") or []
    if genres:
        changed |= set_vorbis(audio, "GENRE", list(genres))
    else:
        changed |= del_vorbis(audio, "GENRE")

    if payload.get("description"):
        changed |= set_vorbis(audio, "DESCRIPTION", [payload["description"]])
        changed |= set_vorbis(audio, "COMMENT", [payload["description"]])
        changed |= del_vorbis(audio, "SYNOPSIS")
    else:
        changed |= del_vorbis(audio, "DESCRIPTION")
        changed |= del_vorbis(audio, "COMMENT")
        changed |= del_vorbis(audio, "SYNOPSIS")

    series_list = payload.get("seriesList") or []
    if series_list:
        primary = series_list[0]
        labels = [
            f"{s['name']} #{s['sequence']}" if s.get("sequence") else s["name"]
            for s in series_list
        ]
        changed |= set_vorbis(audio, "GROUPING", labels)
        changed |= set_vorbis(audio, "MOVEMENTNAME", [primary["name"]])
        changed |= set_vorbis(audio, "SERIES", [primary["name"]])
        seq = primary.get("sequence")
        if seq:
            changed |= set_vorbis(audio, "SERIES-PART", [str(seq)])
            if re.match(r"^\d+$", str(seq)):
                changed |= set_vorbis(audio, "MOVEMENT", [str(seq)])
            else:
                changed |= del_vorbis(audio, "MOVEMENT")
        else:
            changed |= del_vorbis(audio, "MOVEMENT")
            changed |= del_vorbis(audio, "SERIES-PART")
            changed |= del_vorbis(audio, "PART")
    else:
        changed |= del_vorbis(audio, "GROUPING")
        changed |= del_vorbis(audio, "MOVEMENTNAME")
        changed |= del_vorbis(audio, "MOVEMENT")
        changed |= del_vorbis(audio, "SERIES")
        changed |= del_vorbis(audio, "SERIES-PART")
        changed |= del_vorbis(audio, "PART")

    book_tags = payload.get("tags") or []
    if book_tags:
        changed |= set_vorbis(audio, "TAGS", list(book_tags))
    else:
        changed |= del_vorbis(audio, "TAGS")
    if payload.get("language"):
        changed |= set_vorbis(audio, "LANGUAGE", [payload["language"]])
    else:
        changed |= del_vorbis(audio, "LANGUAGE")
    if payload.get("asin"):
        changed |= set_vorbis(audio, "ASIN", [payload["asin"]])
    else:
        changed |= del_vorbis(audio, "ASIN")
    if payload.get("isbn"):
        changed |= set_vorbis(audio, "ISBN", [payload["isbn"]])
    else:
        changed |= del_vorbis(audio, "ISBN")

    changed |= set_vorbis(audio, "EXPLICIT", ["true" if payload.get("explicit") else "false"])
    changed |= set_vorbis(audio, "ABRIDGED", ["true" if payload.get("abridged") else "false"])

    cover = read_cover(payload.get("coverPath"))
    if cover is not None:
        cover_bytes, mime = cover
        pic = Picture()
        pic.type = 3
        pic.mime = mime
        pic.desc = "Cover"
        pic.data = cover_bytes
        if ext == ".flac":
            existing_pics = audio.pictures
            if (
                len(existing_pics) != 1
                or existing_pics[0].data != cover_bytes
                or existing_pics[0].mime != mime
            ):
                audio.clear_pictures()
                audio.add_picture(pic)
                changed = True
        else:
            encoded = base64.b64encode(pic.write()).decode("ascii")
            changed |= set_vorbis(audio, "METADATA_BLOCK_PICTURE", [encoded])

    if changed:
        audio.save()
    return changed


def pack_wm_picture(mime: str, data: bytes) -> bytes:
    mime_utf16 = mime.encode("utf-16-le") + b"\x00\x00"
    desc_utf16 = b"\x00\x00"
    return struct.pack("<BI", 3, len(data)) + mime_utf16 + desc_utf16 + data


def set_asf(tags, key: str, value: str) -> bool:
    existing = [str(v) for v in tags.get(key, [])]
    if existing == [value]:
        return False
    tags[key] = [ASFUnicodeAttribute(value)]
    return True


def del_asf(tags, key: str) -> bool:
    if key in tags:
        del tags[key]
        return True
    return False


def tag_asf(payload: dict) -> bool:
    audio = ASF(payload["filePath"])
    tags = audio.tags
    changed = False

    changed |= set_asf(tags, "Title", payload["title"])
    changed |= set_asf(tags, "WM/AlbumTitle", payload["album"])

    if payload.get("subtitle"):
        changed |= set_asf(tags, "WM/SubTitle", payload["subtitle"])
    else:
        changed |= del_asf(tags, "WM/SubTitle")
    if payload.get("artist"):
        changed |= set_asf(tags, "Author", payload["artist"])
    else:
        changed |= del_asf(tags, "Author")
    if payload.get("albumArtist"):
        changed |= set_asf(tags, "WM/AlbumArtist", payload["albumArtist"])
    else:
        changed |= del_asf(tags, "WM/AlbumArtist")
    if payload.get("composer"):
        changed |= set_asf(tags, "WM/Composer", payload["composer"])
    else:
        changed |= del_asf(tags, "WM/Composer")
    if payload.get("narrator"):
        changed |= set_asf(tags, "NARRATOR", payload["narrator"])
    else:
        changed |= del_asf(tags, "NARRATOR")
    if payload.get("publisher"):
        changed |= set_asf(tags, "WM/Publisher", payload["publisher"])
    else:
        changed |= del_asf(tags, "WM/Publisher")
    if payload.get("date"):
        changed |= set_asf(tags, "WM/Year", payload["date"])
    else:
        changed |= del_asf(tags, "WM/Year")

    genres = payload.get("genres") or []
    if genres:
        changed |= set_asf(tags, "WM/Genre", "; ".join(genres))
    else:
        changed |= del_asf(tags, "WM/Genre")

    if payload.get("description"):
        changed |= set_asf(tags, "Description", payload["description"])
    else:
        changed |= del_asf(tags, "Description")

    series_list = payload.get("seriesList") or []
    if series_list:
        primary = series_list[0]
        labels = [
            f"{s['name']} #{s['sequence']}" if s.get("sequence") else s["name"]
            for s in series_list
        ]
        changed |= set_asf(tags, "WM/ContentGroupDescription", "; ".join(labels))
        changed |= set_asf(tags, "SERIES", primary["name"])
        seq = primary.get("sequence")
        if seq:
            changed |= set_asf(tags, "SERIES-PART", str(seq))
        else:
            changed |= del_asf(tags, "SERIES-PART")
    else:
        changed |= del_asf(tags, "WM/ContentGroupDescription")
        changed |= del_asf(tags, "SERIES")
        changed |= del_asf(tags, "SERIES-PART")

    book_tags = payload.get("tags") or []
    if book_tags:
        changed |= set_asf(tags, "TAGS", "; ".join(book_tags))
    else:
        changed |= del_asf(tags, "TAGS")
    if payload.get("language"):
        changed |= set_asf(tags, "LANGUAGE", payload["language"])
    else:
        changed |= del_asf(tags, "LANGUAGE")
    if payload.get("asin"):
        changed |= set_asf(tags, "ASIN", payload["asin"])
    else:
        changed |= del_asf(tags, "ASIN")
    if payload.get("isbn"):
        changed |= set_asf(tags, "ISBN", payload["isbn"])
    else:
        changed |= del_asf(tags, "ISBN")

    changed |= set_asf(tags, "EXPLICIT", "true" if payload.get("explicit") else "false")
    changed |= set_asf(tags, "ABRIDGED", "true" if payload.get("abridged") else "false")

    cover = read_cover(payload.get("coverPath"))
    if cover is not None:
        cover_bytes, mime = cover
        packed = pack_wm_picture(mime, cover_bytes)
        existing = tags.get("WM/Picture")
        if not existing or bytes(existing[0].value) != packed:
            tags["WM/Picture"] = [ASFByteArrayAttribute(packed)]
            changed = True

    if changed:
        audio.save()
    return changed


def main() -> int:
    raw = sys.stdin.read()
    payload = json.loads(raw)
    ext = (payload.get("ext") or os.path.splitext(payload["filePath"])[1]).lower()

    if ext in (".m4b", ".m4a", ".mp4"):
        changed = tag_mp4(payload)
    elif ext == ".mp3":
        changed = tag_mp3(payload)
    elif ext in (".flac", ".ogg", ".opus"):
        changed = tag_vorbis(payload, ext)
    elif ext == ".wma":
        changed = tag_asf(payload)
    else:
        print(f"Unsupported extension: {ext}", file=sys.stderr)
        return 2

    print(json.dumps({"status": "updated" if changed else "unchanged"}))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
