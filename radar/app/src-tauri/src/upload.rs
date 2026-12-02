//! What of the recordings still has to go to the server, piece by piece. The first screen sends the pieces (it has
//! the network); this module says which piece is next, reads it, and remembers what went.
//!
//! A recording is sent when `radar_<name>.up` exists beside it. The file holds how many bytes of the .bin have
//! gone, then `done` once the recording has ended and its .json went too. A resting measurement (`rest_<stamp>.json`)
//! is sent once; `rest_<stamp>.up` says it went.
//!
//! Pieces, by the key they are stored under:
//!   `<name>/<offset, 12 digits>.bin`  a minute of frames from that byte on (the last piece is shorter)
//!   `<name>/meta.json`                the recording's .json
//!   `rest/<stamp>.json`               a resting measurement
//! Put end to end in the order of their offsets, the .bin pieces are the recording.
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// A minute of frames: 2400 records of 1036 bytes (64 range bins).
pub const CHUNK: u64 = 2_486_400;

fn safe(name: &str) -> bool {
    (1..=160).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// From now on this recording is sent.
pub fn mark(dir: &Path, name: &str) -> std::io::Result<()> {
    let up = dir.join(format!("radar_{name}.up"));
    if up.exists() { Ok(()) } else { std::fs::write(up, "0") }
}

/// Names (the part between the prefix and the extension) of the files `<prefix><name>.<ext>` in `dir`, sorted.
fn names(dir: &Path, prefix: &str, ext: &str) -> Vec<String> {
    let mut found: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|f| f.strip_prefix(prefix)?.strip_suffix(ext).map(str::to_string))
        .filter(|n| safe(n))
        .collect();
    found.sort();
    found
}

/// (bytes of the .bin sent, bytes it holds now) of each recording that is not through yet.
fn open(dir: &Path) -> Vec<(String, u64, u64)> {
    names(dir, "radar_", ".up")
        .into_iter()
        .filter_map(|name| {
            let state = std::fs::read_to_string(dir.join(format!("radar_{name}.up"))).ok()?;
            let sent: u64 = state.trim().parse().ok()?; // "done" does not parse: that recording is through
            let size = std::fs::metadata(dir.join(format!("radar_{name}.bin"))).map_or(0, |m| m.len());
            Some((name, sent, size))
        })
        .collect()
}

/// The key of the next piece to send. `live` is the recording being made right now: of it only whole minutes go.
pub fn next(dir: &Path, live: Option<&str>) -> Option<String> {
    for (name, sent, size) in open(dir) {
        let ended = live != Some(name.as_str());
        if size >= sent + CHUNK || (ended && size > sent) {
            return Some(format!("{name}/{sent:012}.bin"));
        }
        if ended && size == sent {
            return Some(format!("{name}/meta.json"));
        }
    }
    names(dir, "rest_", ".json").into_iter().find(|stamp| !dir.join(format!("rest_{stamp}.up")).exists()).map(|stamp| format!("rest/{stamp}.json"))
}

/// Bytes of frames not sent yet, for the screen.
pub fn left(dir: &Path) -> u64 {
    open(dir).iter().map(|(_, sent, size)| size.saturating_sub(*sent)).sum()
}

enum Piece {
    Frames(PathBuf, u64, String),
    Meta(String),
    Rest(String),
}

fn piece(dir: &Path, key: &str) -> Option<Piece> {
    let (folder, file) = key.split_once('/')?;
    if !safe(folder) {
        return None;
    }
    match (folder, file) {
        ("rest", f) => f.strip_suffix(".json").filter(|s| safe(s)).map(|s| Piece::Rest(s.to_string())),
        (name, "meta.json") => Some(Piece::Meta(name.to_string())),
        (name, f) => Some(Piece::Frames(dir.join(format!("radar_{name}.bin")), f.strip_suffix(".bin")?.parse().ok()?, name.to_string())),
    }
}

pub fn read(dir: &Path, key: &str) -> std::io::Result<Vec<u8>> {
    match piece(dir, key).ok_or(std::io::ErrorKind::InvalidInput)? {
        Piece::Rest(stamp) => std::fs::read(dir.join(format!("rest_{stamp}.json"))),
        Piece::Meta(name) => std::fs::read(dir.join(format!("radar_{name}.json"))),
        Piece::Frames(path, offset, _) => {
            let mut file = std::fs::File::open(path)?;
            file.seek(SeekFrom::Start(offset))?;
            let mut bytes = Vec::new();
            file.take(CHUNK).read_to_end(&mut bytes)?;
            Ok(bytes)
        }
    }
}

/// The piece went.
pub fn done(dir: &Path, key: &str) -> std::io::Result<()> {
    match piece(dir, key).ok_or(std::io::ErrorKind::InvalidInput)? {
        Piece::Rest(stamp) => std::fs::write(dir.join(format!("rest_{stamp}.up")), ""),
        Piece::Meta(name) => std::fs::write(dir.join(format!("radar_{name}.up")), "done"),
        Piece::Frames(path, offset, name) => {
            let size = std::fs::metadata(path)?.len();
            std::fs::write(dir.join(format!("radar_{name}.up")), (offset + CHUNK.min(size.saturating_sub(offset))).to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_recording_goes_minute_by_minute_then_its_meta_then_the_rest() {
        let dir = std::env::temp_dir().join(format!("shinkokyu-upload-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let frames: Vec<u8> = (0..CHUNK + 1000).map(|i| (i % 251) as u8).collect();
        std::fs::write(dir.join("radar_a.bin"), &frames).unwrap();
        std::fs::write(dir.join("radar_a.json"), "{}").unwrap();
        std::fs::write(dir.join("radar_b.bin"), [1, 2, 3]).unwrap(); // not marked: stays on this PC
        std::fs::write(dir.join("rest_20261124-000000.json"), "{\"t0\":1}").unwrap();
        assert_eq!(next(&dir, None), Some("rest/20261124-000000.json".into())); // nothing marked yet: only the rest
        mark(&dir, "a").unwrap();
        assert_eq!(left(&dir), CHUNK + 1000);

        // while it is being made, only the whole minute goes
        let first = next(&dir, Some("a")).unwrap();
        assert_eq!(first, "a/000000000000.bin");
        let mut sent = read(&dir, &first).unwrap();
        assert_eq!(sent.len() as u64, CHUNK);
        done(&dir, &first).unwrap();
        assert_eq!(next(&dir, Some("a")), Some("rest/20261124-000000.json".into())); // the last 1000 bytes wait for the end

        // once it has ended: the remainder, then the meta
        let last = next(&dir, None).unwrap();
        assert_eq!(last, format!("a/{CHUNK:012}.bin"));
        sent.extend(read(&dir, &last).unwrap());
        assert_eq!(sent, frames); // end to end, the pieces are the recording
        done(&dir, &last).unwrap();
        assert_eq!(next(&dir, None), Some("a/meta.json".into()));
        done(&dir, "a/meta.json").unwrap();
        assert_eq!(left(&dir), 0);

        assert_eq!(next(&dir, None), Some("rest/20261124-000000.json".into()));
        assert_eq!(read(&dir, "rest/20261124-000000.json").unwrap(), b"{\"t0\":1}");
        done(&dir, "rest/20261124-000000.json").unwrap();
        assert_eq!(next(&dir, None), None);
        assert!(read(&dir, "../x/meta.json").is_err() && read(&dir, "a/../../x.bin").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
