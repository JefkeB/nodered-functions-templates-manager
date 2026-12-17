# Changes

## version 1.0.11

### New options

**--src-dir** `<folder>`
Extract the source files into a folder of your choice instead of a `src` folder next to `flows.json`. Useful when `flows.json` lives on a network share (e.g. the Node-RED server): you edit the files locally and only `flows.json` is written back.

```
node functions-templates-watch --flows-file y:\data\flows.json --src-dir Z:\BAAK\_json_work --server-at http://192.168.2.10:1880 --poll
```

With `--src-dir`, a reference copy of `flows.json` is kept in that folder and refreshed after every extract and collect. The copy is read-only in practice: editing it has no effect.

**Note:** `--clean` deletes the `--src-dir` folder on startup, so point it at a dedicated folder.

**--poll** `[ms]`
Detect changes by polling instead of native file system events, every 1000ms by default (`--poll 500` for another interval). Recommended when `flows.json` or the sources are on a network drive (SMB/NFS), where native change notifications are often missed.

### Watcher reliability

- Changes that arrive while an extract or collect is running are now queued instead of dropped.
- Extract and collect never run at the same time. When both are pending, collect runs first, so local edits are pushed to `flows.json` before it is extracted over them.
- The watcher recognises its own writes to `flows.json` by content (hash) instead of by fixed time delays. A save no longer causes an unnecessary re-extract, and real changes (a deploy in Node-RED) are no longer ignored.
- Extract only rewrites files whose content has changed. Unchanged files keep their timestamp, so they don't trigger a collect or a "file changed on disk" prompt in the editor.

### Bug fixes

- **Windows: every saved file gave `ERROR-C04 ... not in manifest.json`.** Collect split paths on `/` only, so on Windows the file name still contained the folder (`Folder\name`) and was never found in the manifest. It now uses `path.basename`.
- **Unnamed nodes were extracted as a file called `.js`.** Collect could not match that file back, which gave `ERROR-C04 <folder> not in manifest.json`. Unnamed nodes now get the file name `<type>_<node id>`, e.g. `function_dc762c5b.cdac.js`. Give the node a name in Node-RED to get a readable file name.
- **Node names with characters Windows does not allow in file names** (`: * ? " < > |`) now get `-` in their place, like `/` and `\` already did.

### Clearer error messages

| Code | When |
|---|---|
| `ERROR-W01` | The source folder cannot be created, e.g. no write access to the folder of `flows.json` on a network share. Includes the system error (`EPERM`, `EACCES`, ...). The watcher now stops before starting the file watchers. |
| `ERROR-C07` | `flows.json` cannot be written after collecting changes (read-only file or share). Previously a crash with a stack trace. |
| `ERROR-E02` / `ERROR-C08` | The reference copy of `flows.json` cannot be written to `--src-dir`. Non-fatal. |

### Changed files

- `functions-templates-watch.js`: `--src-dir`, `--poll`, queued and hash-based change handling, `ERROR-W01`
- `functions-templates-extract.js`: `--src-dir`, names for unnamed nodes, only write changed files, reference copy of `flows.json`
- `functions-templates-collect.js`: `--src-dir`, Windows path fix, `ERROR-C07`, reference copy of `flows.json`
- `readme.md`: documents `--src-dir` and `--poll`

## Troubleshooting: flows.json on a Samba share

If `ERROR-W01` reports `EPERM` for a folder on a network drive, the share is read-only for your login. This happens, for example, when Node-RED runs as Linux user 1000 and the folder is shared as a desktop "user share". Replace the user share with a share in `/etc/samba/smb.conf` that writes as the Node-RED user:

```
[BaakWorkHome]
   path = /path/to/share
   read only = no
   force user = <user with uid 1000>
   force group = <group with gid 1000>
   create mask = 0664
   directory mask = 0775
```

Then run `net usershare delete BaakWorkHome` and `sudo systemctl restart smbd`, and reconnect the drive on Windows.
